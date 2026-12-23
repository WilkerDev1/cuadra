import { describe, expect, it } from 'vitest';
import { blobSink, blobSource } from './bytes';
import { passwordKey, type BackupKey } from '../crypto';
import { createSealer, openSealed, readSealedHeader } from './sealed';

const FAST = { iterations: 1000, block: 1024 };
const bytesOf = (n: number, seed = 3) => new Uint8Array(n).map((_, i) => (i * seed + (i >> 8)) & 255);

async function seal(plain: Uint8Array, key: BackupKey = 'clave segura', opts = FAST, chunk = 700): Promise<Uint8Array<ArrayBuffer>> {
  const out = blobSink();
  const sealer = await createSealer(key, out.write, opts);
  for (let i = 0; i < plain.length; i += chunk) await sealer.write(plain.subarray(i, i + chunk));
  await sealer.finish();
  return new Uint8Array(await out.blob('application/octet-stream').arrayBuffer());
}
const source = (bytes: Uint8Array) => blobSource(new Blob([bytes as Uint8Array<ArrayBuffer>]));
async function unseal(bytes: Uint8Array, key: BackupKey = 'clave segura'): Promise<Uint8Array> {
  const src = source(bytes);
  const head = await readSealedHeader(src);
  if (head === null) throw new Error('sin cabecera');
  const plain = await openSealed(src, head, key);
  return plain.read(0, plain.size);
}
const codeOf = (p: Promise<unknown>) => p.then(() => 'ok', (e: { code?: string }) => e.code ?? String(e));
const headerLength = (bytes: Uint8Array) => bytes.indexOf(10) + 1;

describe('cifrado por bloques', () => {
  it('ida y vuelta con tamaños alrededor del bloque, escriba como escriba', async () => {
    for (const size of [0, 1, 1023, 1024, 1025, 2048, 5000]) for (const chunk of [1, 1024, 9999]) {
      if (chunk === 1 && size > 1100) continue;
      expect(await unseal(await seal(bytesOf(size), 'clave segura', FAST, chunk)), `${size}/${chunk}`).toEqual(bytesOf(size));
    }
  });

  it('se lee cualquier tramo sin descifrar el resto', async () => {
    const plain = bytesOf(10_000);
    const sealed = await seal(plain);
    const src = source(sealed);
    let read = 0;
    const counted = { size: src.size, read: (a: number, b: number) => ((read += b - a), src.read(a, b)) };
    const open = await openSealed(counted, (await readSealedHeader(src))!, 'clave segura');
    read = 0;
    expect(await open.read(5000, 5100)).toEqual(plain.slice(5000, 5100));
    expect(read).toBeLessThanOrEqual(1040);
    expect(await open.read(1000, 4100)).toEqual(plain.slice(1000, 4100));
    await expect(open.read(9000, 10_001)).rejects.toThrow();
  });

  it('nada del contenido queda a la vista y dos veces lo mismo no se parece', async () => {
    const plain = new TextEncoder().encode('Colmado La Esquina '.repeat(200));
    const [a, b] = [await seal(plain), await seal(plain)];
    expect(new TextDecoder('latin1').decode(a)).not.toContain('Colmado');
    expect(a.slice(headerLength(a), headerLength(a) + 64)).not.toEqual(b.slice(headerLength(b), headerLength(b) + 64));
  });

  it('la contraseña equivocada se distingue de un archivo dañado', async () => {
    const sealed = await seal(bytesOf(5000));
    expect(await codeOf(unseal(sealed, 'otra'))).toBe('wrong_password');
    const late = sealed.slice();
    late[late.length - 30]! ^= 1;
    expect(await codeOf(unseal(late))).toBe('backup_checksum');
  });

  it('bloques quitados, repetidos, cambiados de orden o traídos de otro archivo no abren', async () => {
    const sealed = await seal(bytesOf(5 * 1024));
    const h = headerLength(sealed);
    const step = 1024 + 16;
    const head = sealed.slice(0, h);
    const blocks = Array.from({ length: 5 }, (_, i) => sealed.slice(h + i * step, h + (i + 1) * step));
    const build = (order: Uint8Array[]) => new Uint8Array([...head, ...order.flatMap((b) => [...b])]);
    const [a, b, c, d, e] = blocks as [Uint8Array, Uint8Array, Uint8Array, Uint8Array, Uint8Array];
    expect(await codeOf(unseal(build([a, b, c, d, e])))).toBe('ok');
    for (const [label, order] of Object.entries({ corta: [a, b, c, d], uno: [a], cruza: [a, c, b, d, e], repite: [a, b, b, d, e], sobra: [a, b, c, d, e, e], salta: [a, b, d, e] })) {
      expect(await codeOf(unseal(build(order))), label).toBe('backup_checksum');
    }
    const other = await seal(bytesOf(5 * 1024, 5));
    const theirs = other.slice(headerLength(other) + step, headerLength(other) + 2 * step);
    expect(await codeOf(unseal(build([a, theirs, c, d, e])))).toBe('backup_checksum');
    expect(await codeOf(unseal(sealed.slice(0, sealed.length - 1)))).toBe('backup_checksum');
    expect(await codeOf(unseal(sealed.slice(0, h)))).toBe('backup_checksum');
  });

  it('la cabecera va autenticada y con límites', async () => {
    const sealed = await seal(bytesOf(3000));
    const h = headerLength(sealed);
    const line = new TextDecoder().decode(sealed.slice(0, h - 1));
    const swap = (from: string | RegExp, to: string) => new Uint8Array([...new TextEncoder().encode(`${line.replace(from, to)}\n`), ...sealed.slice(h)]);
    expect(await codeOf(unseal(swap('"iterations":1000', '"iterations":1001')))).toBe('wrong_password');
    expect(await codeOf(unseal(swap('{"format"', '{ "format"')))).toBe('wrong_password');
    for (const [from, to] of [['"iterations":1000', '"iterations":1e12'], ['"block":1024', '"block":0'], ['"block":1024', '"block":1e9'], [/"salt":"[^"]+"/, '"salt":"AA=="'], [/"nonce":"[^"]+"/, '"nonce":""']] as const) {
      expect(await codeOf(unseal(swap(from, to))), to).toBe('backup_invalid');
    }
    expect(await codeOf(unseal(swap('"v":2', '"v":3')))).toBe('backup_from_newer_version');
  });

  it('lo que no es un archivo cifrado por bloques no tiene cabecera', async () => {
    for (const text of ['', 'hola\n', '{"format":"cuadra-backup"}\n', '{"format":"cuadra-encrypted","v":1,"data":"x"}', `${'x'.repeat(5000)}\n`]) {
      expect(await readSealedHeader(source(new TextEncoder().encode(text))), text.slice(0, 40)).toBeNull();
    }
  });

  it('una misma contraseña deriva la clave una sola vez por archivo', async () => {
    let derived = 0;
    const base = passwordKey('clave segura');
    const key: BackupKey = { aesKey: (salt, n) => ((derived += 1), base.aesKey(salt, n)) };
    await unseal(await seal(bytesOf(4000), key), key);
    expect(derived).toBe(2);
  });
});
