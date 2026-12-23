import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { blobSink, blobSource } from './bytes';
import { createZipWriter, crc32, openZip } from './zip';

const at = new Date('2026-06-15T12:34:56.000Z');
const text = (s: string) => new TextEncoder().encode(s);
const accept = (name: string) => /^(libro\.json|fotos\/[a-z0-9]+\.jpg)$/.test(name);
const LIMITS = { accept, maxEntries: 100 };

async function pack(files: Array<[string, Uint8Array]>): Promise<Uint8Array> {
  const out = blobSink();
  const zip = createZipWriter(out.write, at);
  for (const [name, bytes] of files) await zip.add(name, [bytes]);
  await zip.finish();
  return new Uint8Array(await out.blob('application/zip').arrayBuffer());
}
const open = (bytes: Uint8Array, limits = LIMITS) => openZip(blobSource(new Blob([bytes as Uint8Array<ArrayBuffer>])), limits);
const reasonOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    const err = e as { code?: string; details?: { reason?: string } };
    return `${err.code}:${err.details?.reason}`;
  }
  return 'ok';
};
/** Cambia bytes sueltos de una copia. */
const patch = (bytes: Uint8Array, edits: Array<[number, number[]]>) => {
  const copy = bytes.slice();
  for (const [offset, values] of edits) copy.set(values, offset);
  return copy;
};
const find = (bytes: Uint8Array, sig: number[], from = 0): number => {
  for (let i = from; i <= bytes.length - sig.length; i++) if (sig.every((b, k) => bytes[i + k] === b)) return i;
  return -1;
};
const CENTRAL = [0x50, 0x4b, 1, 2];
const END = [0x50, 0x4b, 5, 6];

const files: Array<[string, Uint8Array]> = [
  ['libro.json', text('{"hola":"mundo"}')],
  ['fotos/aa.jpg', new Uint8Array(5000).map((_, i) => i * 7)],
  ['fotos/bb.jpg', new Uint8Array(0)],
];

describe('ZIP sin comprimir', () => {
  let dir: string;
  beforeAll(() => { dir = mkdtempSync(join(tmpdir(), 'cuadra-zip-')); });
  afterAll(() => rmSync(dir, { recursive: true, force: true }));

  it('crc32 da lo que dice la norma', () => {
    expect(crc32([text('123456789')])).toBe(0xcbf43926);
    expect(crc32([text('1234'), text('56789')])).toBe(0xcbf43926);
    expect(crc32([])).toBe(0);
  });

  it('lo que escribe lo abren unzip y python sin quejarse, con el mismo contenido', async () => {
    const path = join(dir, 'a.zip');
    await writeFile(path, await pack(files));
    expect(execFileSync('unzip', ['-t', path], { encoding: 'utf8' })).toContain('No errors detected');
    expect(execFileSync('python3', ['-m', 'zipfile', '-t', path], { encoding: 'utf8' })).toContain('Done testing');
    expect(execFileSync('unzip', ['-p', path, 'libro.json'], { encoding: 'utf8' })).toBe('{"hola":"mundo"}');
  });

  it('se lee por entradas, en cualquier orden', async () => {
    const zip = await open(await pack(files));
    expect([...zip.entries.keys()]).toEqual(files.map(([name]) => name));
    for (const [name, bytes] of [...files].reverse()) expect(await zip.read(name)).toEqual(bytes);
    expect(await reasonOf(zip.read('fotos/cc.jpg'))).toBe('backup_invalid:zip_missing');
  });

  it('con más de 65 535 archivos usa Zip64, y también se abre fuera', async () => {
    const out = blobSink();
    const zip = createZipWriter(out.write, at);
    for (let i = 0; i < 65_600; i++) await zip.add(`fotos/${i}.jpg`, [new Uint8Array([i & 255])]);
    await zip.finish();
    const blob = out.blob('application/zip');
    const path = join(dir, 'muchos.zip');
    await writeFile(path, new Uint8Array(await blob.arrayBuffer()));
    expect(execFileSync('python3', ['-c', 'import sys,zipfile; z=zipfile.ZipFile(sys.argv[1]); print(len(z.namelist()), z.testzip())', path], { encoding: 'utf8' }).trim()).toBe('65600 None');
    const back = await openZip(blobSource(blob), { accept, maxEntries: 70_000 });
    expect(back.entries.size).toBe(65_600);
    expect(await back.read('fotos/65599.jpg')).toEqual(new Uint8Array([65_599 & 255]));
    expect(await reasonOf(openZip(blobSource(blob), { accept, maxEntries: 65_000 }))).toBe('backup_invalid:zip_entries');
  });

  it('no escribe dos veces el mismo nombre', async () => {
    const zip = createZipWriter(() => undefined, at);
    await zip.add('libro.json', [text('a')]);
    await expect(zip.add('libro.json', [text('b')])).rejects.toThrow();
  });
});

describe('ZIP hostil', () => {
  let good: Uint8Array;
  let central: number;
  let end: number;
  beforeAll(async () => {
    good = await pack(files);
    central = find(good, CENTRAL);
    end = find(good, END);
  });

  it('nombres con rutas, desconocidos o repetidos', async () => {
    for (const name of ['../../etc/passwd', '/etc/passwd', 'fotos/../libro.json', 'fotos\\aa.jpg', 'C:x', 'otro.txt', 'fotos/']) {
      const evil = await pack([['libro.json', text('{}')], [name, text('x')]]);
      expect(await reasonOf(open(evil)), name).toBe('backup_invalid:zip_name');
    }
    const twice = await pack([['fotos/aa.jpg', text('1')], ['fotos/ab.jpg', text('2')]]);
    const second = find(twice, CENTRAL, find(twice, CENTRAL) + 4);
    expect(await reasonOf(open(patch(twice, [[second + 46 + 7, [0x61]]])))).toBe('backup_invalid:zip_duplicate');
  });

  it('comprimido, cifrado o con tamaños que no cuadran: ni bombas ni lecturas fuera', async () => {
    expect(await reasonOf(open(patch(good, [[central + 10, [8]]])))).toBe('backup_invalid:zip_method');
    expect(await reasonOf(open(patch(good, [[central + 8, [1]]])))).toBe('backup_invalid:zip_method');
    expect(await reasonOf(open(patch(good, [[central + 8, [8]]])))).toBe('backup_invalid:zip_method');
    expect(await reasonOf(open(patch(good, [[central + 24, [0xff, 0xff, 0xff, 0x7f]]])))).toBe('backup_invalid:zip_method');
    const huge = patch(good, [[central + 20, [0xff, 0xff, 0xff, 0x7f]], [central + 24, [0xff, 0xff, 0xff, 0x7f]]]);
    expect(await reasonOf(open(huge))).toBe('backup_invalid:zip_bounds');
  });

  it('dos entradas que apuntan a los mismos bytes no se leen', async () => {
    const second = find(good, CENTRAL, central + 4);
    expect(await reasonOf(open(patch(good, [[second + 42, [0, 0, 0, 0]]])))).toBe('backup_invalid:zip_bounds');
  });

  it('la cabecera de cada archivo dice lo mismo que el índice', async () => {
    const zip = await open(patch(good, [[30, [0x4c]]]));
    expect(await reasonOf(zip.read('libro.json'))).toBe('backup_invalid:zip_local');
    const size = await open(patch(good, [[22, [9]]]));
    expect(await reasonOf(size.read('libro.json'))).toBe('backup_invalid:zip_local');
  });

  it('contenido cambiado, índice cortado o basura', async () => {
    const dirty = await open(patch(good, [[42, [0x21]]]));
    expect(await reasonOf(dirty.read('libro.json'))).toBe('backup_checksum:undefined');
    for (const cut of [0, 10, 21, end, end + 10, good.length - 1]) expect(await reasonOf(open(good.slice(0, cut))), String(cut)).toBe('backup_invalid:zip_end');
    expect(await reasonOf(open(patch(good, [[end + 10, [2]], [end + 8, [2]]])))).toBe('backup_invalid:zip_directory');
    expect(await reasonOf(open(patch(good, [[end + 16, [1, 0, 0, 0]]])))).toBe('backup_invalid:zip_end');
    expect(await reasonOf(open(patch(good, [[end + 4, [1]]])))).toBe('backup_invalid:zip_end');
    expect(await reasonOf(open(new Uint8Array([...text('basura'), ...good])))).toBe('backup_invalid:zip_end');
  });

  it('cualquier byte cambiado se abre bien, se rechaza o da otro contenido detectado, pero nunca revienta', async () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1_103_515_245 + 12_345) & 0x7fffffff) % n;
    for (let i = 0; i < 1500; i++) {
      const bad = patch(good, [[rnd(good.length), [rnd(256)]]]);
      try {
        const zip = await open(bad);
        for (const [name, bytes] of files) if (zip.entries.has(name)) expect(await zip.read(name)).toEqual(bytes);
      } catch (e) {
        expect((e as { code?: string }).code).toMatch(/^backup_(invalid|checksum)$/);
      }
    }
  });
});
