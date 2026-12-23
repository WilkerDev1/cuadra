import { describe, expect, it } from 'vitest';
import type { SafetyCopy } from '../core/ports';
import { createDeviceCopies, createMemoryShelf } from './copies';
import { createMemoryByteStore, MAX_AUTO_SNAPSHOTS, saveSnapshot, SNAPSHOT_PREFIX, type ByteStore } from './wasm/idbStore';

const copy = (id: string, createdAt: string, over: Partial<SafetyCopy> = {}): SafetyCopy => ({
  id, createdAt, reason: 'restore', bytes: 3, workspaces: 2, transactions: 40, ...over,
});
const text = (blob: Blob) => blob.text();
const sqlite = (tail: string): Uint8Array => new TextEncoder().encode(`SQLite format 3\0${tail}`);

const make = (over: Partial<Parameters<typeof createDeviceCopies>[0]> = {}) => {
  const images = createMemoryByteStore();
  const shelf = createMemoryShelf();
  const copies = createDeviceCopies({ shelf: async () => shelf, images: async () => images, toArchive: async (bytes) => new Blob(['ZIP de ', bytes.slice(16) as Uint8Array<ArrayBuffer>]), ...over })!;
  return { copies, images, shelf };
};

describe('copias guardadas en el dispositivo', () => {
  it('guarda, enseña de la más reciente a la más antigua, abre y borra', async () => {
    const { copies } = make();
    await copies.save(copy('a', '2026-06-10T12:00:00.000Z'), new Blob(['uno']));
    await copies.save(copy('b', '2026-06-11T12:00:00.000Z'), new Blob(['dos']));
    expect((await copies.list()).map((c) => c.id)).toEqual(['b', 'a']);
    expect((await copies.list())[1]).toEqual(copy('a', '2026-06-10T12:00:00.000Z'));
    expect(await text(await copies.open('a'))).toBe('uno');
    await copies.remove('a');
    expect((await copies.list()).map((c) => c.id)).toEqual(['b']);
    await expect(copies.open('a')).rejects.toMatchObject({ code: 'not_found' });
  });

  it('enseña también las imágenes de SQLite que ya había, y las abre como respaldo', async () => {
    const { copies, images } = make();
    await saveSnapshot(images, 'before-migrate-v5-to-v7', sqlite('vieja'), new Date('2026-06-01T08:00:00.000Z'));
    await saveSnapshot(images, 'antes-de-restaurar:cuadra-2026-06-02.cuadra.json', sqlite('de la 0.1'), new Date('2026-06-02T08:00:00.000Z'));
    await saveSnapshot(images, 'otro-libro', sqlite('el otro'), new Date('2026-06-03T08:00:00.000Z'));
    await images.put('db:main', sqlite('el libro'));
    await copies.save(copy('z', '2026-06-02T12:00:00.000Z'), new Blob(['x']));
    const list = await copies.list();
    expect(list.map((c) => [c.createdAt, c.reason, c.transactions])).toEqual([
      ['2026-06-03T08:00:00.000Z', 'other_book', null],
      ['2026-06-02T12:00:00.000Z', 'restore', 40],
      ['2026-06-02T08:00:00.000Z', 'restore', null],
      ['2026-06-01T08:00:00.000Z', 'migration', null],
    ]);
    expect(list[0]?.bytes).toBe(sqlite('el otro').byteLength);
    expect(await text(await copies.open(list[0]!.id))).toBe('ZIP de el otro');
    await copies.remove(list[0]!.id);
    expect(await copies.list()).toHaveLength(3);
    expect(await images.get('db:main')).toBeDefined();
  });

  it('nunca toca el libro aunque se le pida con su clave', async () => {
    const { copies, images } = make();
    await images.put('db:main', sqlite('el libro'));
    await expect(copies.open('db:main')).rejects.toMatchObject({ code: 'not_found' });
    await copies.remove('db:main');
    expect(await images.get('db:main')).toBeDefined();
  });

  it('sin forma de convertir una imagen, no la ofrece', async () => {
    const { copies, images } = make({ toArchive: null });
    await saveSnapshot(images, 'before-migrate-v5-to-v7', sqlite('x'));
    expect(await copies.list()).toEqual([]);
  });

  it('un fallo al abrir el almacén no lo deja roto hasta recargar', async () => {
    const shelf = createMemoryShelf();
    let fails = 1;
    const { copies } = make({ shelf: async () => (fails-- > 0 ? Promise.reject(new Error('ocupado')) : shelf) });
    await expect(copies.save(copy('a', '2026-06-10T12:00:00.000Z'), new Blob(['uno']))).rejects.toThrow('ocupado');
    await copies.save(copy('a', '2026-06-10T12:00:00.000Z'), new Blob(['uno']));
    expect(await copies.list()).toHaveLength(1);
  });

  it('sin IndexedDB (Node) no hay almacén: el núcleo las tiene en memoria', () => {
    expect(createDeviceCopies({ toArchive: null })).toBeUndefined();
  });
});

describe('copias de antes de migrar', () => {
  const keys = async (store: ByteStore) => (await store.keys()).filter((k) => k.startsWith(SNAPSHOT_PREFIX)).sort();

  it('solo se quitan entre ellas: no echan a otro libro ni a la copia de antes de restaurar', async () => {
    const store = createMemoryByteStore();
    await saveSnapshot(store, 'otro-libro', new Uint8Array([9]), new Date('2026-01-01T00:00:00.000Z'));
    await saveSnapshot(store, 'antes-de-restaurar:x', new Uint8Array([8]), new Date('2026-01-02T00:00:00.000Z'));
    for (let i = 0; i < MAX_AUTO_SNAPSHOTS + 2; i++) await saveSnapshot(store, `before-migrate-v${i}-to-v9`, new Uint8Array([i]), new Date(Date.UTC(2026, 1, i + 1)));
    const left = await keys(store);
    expect(left).toHaveLength(MAX_AUTO_SNAPSHOTS + 2);
    expect(left[0]).toContain('otro-libro');
    expect(left[1]).toContain('antes-de-restaurar');
    expect(left.at(-1)).toContain('before-migrate-v4');
  });

  it('dos libros aparte en el mismo instante no se pisan', async () => {
    const store = createMemoryByteStore();
    const at = new Date('2026-01-01T00:00:00.000Z');
    await saveSnapshot(store, 'otro-libro', new Uint8Array([1]), at);
    await saveSnapshot(store, 'otro-libro', new Uint8Array([2]), at);
    expect(await keys(store)).toHaveLength(2);
  });
});
