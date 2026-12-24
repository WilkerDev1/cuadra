import { describe, expect, it } from 'vitest';
import { findPaper, keepPaper, prunePapers } from './paperStore';

/** Un almacén como el del navegador, sin guardar nada fuera de la prueba. */
function fakeStore() {
  const held = new Map<string, Response>();
  const cache = {
    put: async (k: string, r: Response) => void held.set(k, r),
    match: async (k: string) => held.get(k)?.clone(),
    keys: async () => [...held.keys()].map((k) => ({ url: `https://x.invalid${k}` })),
    delete: async (r: { url: string }) => held.delete(new URL(r.url).pathname),
  };
  return { held, store: { open: async () => cache } as unknown as Pick<CacheStorage, 'open'> };
}
const photo = (name = 'niña.jpg') => new File(['x'], name, { type: 'image/jpeg' });

describe('las fotos de una hoja a medias', () => {
  it('vuelven con su nombre y su tipo; de otro libro no se ven', async () => {
    const { store } = fakeStore();
    await keepPaper('w1', 'a', photo(), store);
    expect(await findPaper('w1', 'a', store)).toMatchObject({ name: 'niña.jpg', type: 'image/jpeg' });
    expect(await findPaper('w2', 'a', store)).toBeNull();
  });
  it('vaciar la hoja suelta las que ya no se usan y no toca las de otro libro', async () => {
    const { store, held } = fakeStore();
    for (const [ws, id] of [['w3', 'a'], ['w3', 'b'], ['w4', 'a']] as const) await keepPaper(ws, id, photo(), store);
    await prunePapers('w3', new Set(['b']), store);
    expect([...held.keys()]).toEqual(['/papel/w3/b', '/papel/w4/a']);
    expect(await findPaper('w3', 'a', store)).toBeNull();
    expect(await findPaper('w3', 'b', store)).not.toBeNull();
  });
  it('sin almacén, dura lo que la app abierta', async () => {
    const none = { open: () => Promise.reject(new Error('no')) } as unknown as Pick<CacheStorage, 'open'>;
    await keepPaper('w5', 'a', photo(), none);
    expect(await findPaper('w5', 'a', none)).not.toBeNull();
    expect(await findPaper('w5', 'otra', none)).toBeNull();
  });
});
