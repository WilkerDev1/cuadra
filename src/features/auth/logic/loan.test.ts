import { afterEach, describe, expect, it } from 'vitest';
import { createTestCuadra, TEST_NOW, type TestCuadra } from '../../../test/harness';
import { notedSince } from './loan';

const SINCE = new Date(TEST_NOW).toISOString();
let h: TestCuadra | undefined;
afterEach(async () => {
  await h?.driver.close();
  h = undefined;
});

async function seed() {
  h = await createTestCuadra();
  const c = h.cuadra;
  const { value: ws } = await c.workspaces.create({ name: 'Colmado' });
  const { value: cash } = await c.accounts.create({ workspaceId: ws.id, name: 'Caja', type: 'cash' });
  const draft = { accountId: cash.id, kind: 'expense' as const, date: '2026-06-15', description: 'Hielo' };
  return { c, ws: ws.id, draft };
}

describe('lo anotado mientras estuvo prestado', () => {
  it('cuenta una entrada o salida suelta y deja fuera la deshecha', async () => {
    const { c, ws, draft } = await seed();
    await c.transactions.create({ ...draft, amountMinor: 500 });
    const { value: gone } = await c.transactions.create({ ...draft, amountMinor: 900 });
    await c.transactions.void(gone.id, 'deshecho');
    const noted = await notedSince(c, ws, SINCE);
    expect([noted.count, noted.rows.map((r) => r.amountMinor)]).toEqual([1, [500]]);
  });

  it('también lo que se anotó dividido', async () => {
    const { c, ws, draft } = await seed();
    await c.transactions.createSplit({ ...draft, amountMinor: 1_000, parts: [{ amountMinor: 600, values: {} }, { amountMinor: 400, values: {} }] });
    const noted = await notedSince(c, ws, SINCE);
    expect([noted.count, noted.rows.map((r) => r.amountMinor)]).toEqual([1, [1_000]]);
  });
});
