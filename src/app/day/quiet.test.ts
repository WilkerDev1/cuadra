import { describe, expect, it } from 'vitest';
import { createQueryClient } from '../data/queryClient';
import { readsSettled } from './quiet';

const settled = async (p: Promise<void>) => Promise.race([p.then(() => true), new Promise<boolean>((r) => setTimeout(() => r(false), 20))]);

describe('esperar a las lecturas de la pantalla', () => {
  it('con la caché vacía espera a la primera lectura; con todo leído, no espera', async () => {
    const client = createQueryClient();
    const waiting = readsSettled(client);
    expect(await settled(waiting)).toBe(false);
    await client.fetchQuery({ queryKey: ['a'], queryFn: async () => 1 });
    expect(await settled(waiting)).toBe(true);
    expect(await settled(readsSettled(client))).toBe(true);
  });

  it('una lectura colgada no la detiene para siempre', async () => {
    const client = createQueryClient();
    void client.fetchQuery({ queryKey: ['a'], queryFn: () => new Promise(() => {}) }).catch(() => {});
    expect(await settled(readsSettled(client, 5))).toBe(true);
  });
});
