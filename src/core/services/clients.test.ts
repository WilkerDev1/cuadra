// La cartera: qué libros son de clientes, en qué va su mes y qué vence antes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { twoBooks } from './reviews.testkit';

let h: TestCuadra;
beforeEach(async () => {
  h = await createTestCuadra({ today: '2026-07-08' });
});
afterEach(() => h.driver.close());

interface Client {
  ws: Id;
  account: Id;
  option: Id;
  field: Id;
}
async function client(name: string, opts: { regime?: string; profile?: boolean } = {}): Promise<Client> {
  const ws = (await h.cuadra.workspaces.create({ name, currency: { code: 'DOP', minorDigits: 2 } })).value.id;
  const account = (await h.cuadra.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
  const field = (await h.cuadra.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Ventas' }] })).value;
  if (opts.profile !== false) {
    await h.driver.run(
      `INSERT INTO fiscal_profiles (workspace_id, legal_name, person, regime, size, billing, has_employees, created_at, updated_at)
       VALUES (?, ?, 'company', ?, 'small', 'paper', 0, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`, [ws, name, opts.regime ?? 'ordinary']);
  }
  return { ws, account, option: field.options[0]!.id, field: field.id };
}
const sale = async (c: Client, amountMinor: number, classified = true, date = '2026-06-10') =>
  (await h.cuadra.transactions.create({ accountId: c.account, kind: 'income', amountMinor, date, description: 'Venta', ...(classified ? { values: { [c.field]: { type: 'list', optionId: c.option } } } : {}) })).value.id;
const portfolio = () => h.cuadra.clients.portfolio('2026-06');
const file = (ws: Id, obligation: string, period: string) =>
  h.driver.run("INSERT INTO filings (id, workspace_id, obligation, period, status, filed_at, created_at) VALUES (?, ?, ?, ?, 'filed', '2026-07-05', '2026-07-05T00:00:00.000Z')", [h.ids.next(), ws, obligation, period]);

describe('quién sale', () => {
  it('los que declaran; la casa propia y los archivados no', async () => {
    const a = await client('Ferretería Ejemplo');
    await client('Casa', { profile: false });
    const old = await client('Cliente viejo');
    await h.cuadra.workspaces.archive(old.ws);
    expect((await portfolio()).map((r) => r.workspaceId)).toEqual([a.ws]);
  });

  it('y las copias de libros de clientes, con cuándo llegaron', async () => {
    const b = await twoBooks();
    await b.send();
    const [row] = await b.office.cuadra.clients.portfolio('2026-06');
    expect(row).toMatchObject({ name: 'Colmado Ejemplo', next: null, unclassified: 2, lastMovementDate: '2026-06-06' });
    expect(row!.bookReceivedAt).toBeTypeOf('string');
    await b.close();
  });
});

describe('en qué va su mes', () => {
  it('una compra a crédito sin comprobante también falta, y hay que ordenarlo', async () => {
    const c = await client('Ferretería Ejemplo');
    await sale(c, 5_000);
    await h.driver.run("INSERT INTO option_fiscal (option_id, purchase_type, updated_at) VALUES (?, 9, '2026-06-01T00:00:00.000Z')", [c.option]);
    await h.cuadra.debts.create({ workspaceId: c.ws, side: 'owe', name: 'Almacén', initial: { amountMinor: 4_000, date: '2026-06-12', categoryOptionId: c.option } });
    expect((await portfolio())[0]).toMatchObject({ step: 'sorting', receiptsMissing: 1 });
  });

  it('faltan papeles → ordenar → dudas → listo → presentado → cerrado', async () => {
    const c = await client('Ferretería Ejemplo');
    const now = async () => (await portfolio())[0]!;
    expect((await now()).step).toBe('waiting');
    const tx = await sale(c, 5_000, false);
    expect(await now()).toMatchObject({ step: 'sorting', unclassified: 1, lastMovementDate: '2026-06-10' });
    const q = (await h.cuadra.questions.ask({ workspaceId: c.ws, transactionIds: [tx], text: '¿De qué fue?' })).value;
    await h.cuadra.bulk.reclassify({ workspaceId: c.ws, select: { ids: [tx] }, set: { [c.field]: { type: 'list', optionId: c.option } } });
    expect(await now()).toMatchObject({ step: 'asking', openQuestions: 1, unclassified: 0 });
    await h.cuadra.questions.answer(q.id, { text: 'Una venta' });
    expect((await now()).step).toBe('ready');
    const { items } = (await h.cuadra.monthClose.review(c.ws, '2026-06-30')).steps.find((s) => s.key === 'taxes')!;
    for (const i of items) await file(c.ws, String(i.facts['obligation']), String(i.facts['period']));
    const filed = await now();
    expect(filed.step).toBe('filed');
    // Lo próximo ya es del mes siguiente.
    expect(filed.next!.dueDate.slice(0, 7)).toBe('2026-08');
    await h.cuadra.closings.close(c.ws, { throughDate: '2026-06-30' });
    expect((await now()).step).toBe('closed');
  });

  it('los mismos números que la lista de cierre', async () => {
    const c = await client('Ferretería Ejemplo');
    await sale(c, 100, false, '2026-04-02');
    await h.cuadra.closings.close(c.ws, { throughDate: '2026-04-30' });
    await sale(c, 100, false, '2026-05-02');
    await sale(c, 100, false);
    const { steps } = await h.cuadra.monthClose.review(c.ws, '2026-06-30');
    expect((await portfolio())[0]!.unclassified).toBe(steps.find((s) => s.key === 'categories')!.count);
  });
});

it('lo que vence antes va arriba; lo presentado, al final', async () => {
  const ready = await client('Listo');
  const rst = await client('Simplificado', { regime: 'rst_income' });
  await client('Sin papeles');
  const done = await client('Al día');
  for (const c of [ready, rst, done]) await sale(c, 100);
  for (const i of (await h.cuadra.monthClose.review(done.ws, '2026-06-30')).steps.find((s) => s.key === 'taxes')!.items) {
    await file(done.ws, String(i.facts['obligation']), String(i.facts['period']));
  }
  const rows = await portfolio();
  expect(rows.map((r) => r.name)).toEqual(['Sin papeles', 'Listo', 'Simplificado', 'Al día']);
  expect(rows[0]!.next!.dueDate <= rows[2]!.next!.dueDate).toBe(true);
});
