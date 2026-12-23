// La lista para cerrar el mes: cada paso dice cuántos faltan y cuánto suman, y la lista a la que lleva suma lo mismo.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { AttentionItem } from './month-close';
import { addTax, booksKit, expense, income, taxed, type BooksKit } from '../../test/booksKit';

let k: BooksKit;
beforeEach(async () => {
  k = await booksKit({ template: 'negocio', today: '2026-07-08' });
});
afterEach(() => k.driver.close());

const review = (through = '2026-06-30') => k.cuadra.monthClose.review(k.ws, through);
const step = async (key: string) => (await review()).steps.find((s) => s.key === key);
/** Lo que suma la lista que abre ese renglón. */
async function listOf(item: AttentionItem) {
  if (item.target.to === 'movements') {
    const { totals } = await k.cuadra.queries.listTransactions(k.ws, { filter: item.target.filter });
    return { count: totals.count, amountMinor: totals.netMinor };
  }
  if (item.target.to !== 'movements_of') throw new Error('no es una lista de movimientos');
  const rows = await Promise.all(item.target.ids.map((id) => k.cuadra.transactions.get(id)));
  return { count: rows.length, amountMinor: rows.reduce((n, t) => n + (t.direction === 'in' ? t.amountMinor : -t.amountMinor), 0) };
}
const profile = (regime = 'ordinary', employees = 0) =>
  k.driver.run(
    `INSERT INTO fiscal_profiles (workspace_id, legal_name, tax_id_kind, tax_id, person, regime, size, billing, has_employees, created_at, updated_at)
     VALUES (?, 'Colmado Ejemplo', NULL, NULL, 'company', ?, 'small', 'paper', ?, '2026-01-01T00:00:00.000Z', '2026-01-01T00:00:00.000Z')`, [k.ws, regime, employees]);
const file = (obligation: string, period: string) =>
  k.driver.run("INSERT INTO filings (id, workspace_id, obligation, period, status, filed_at, created_at) VALUES (?, ?, ?, ?, 'filed', '2026-07-05', '2026-07-05T00:00:00.000Z')", [k.ids.next(), k.ws, obligation, period]);

describe('cada paso lleva a una lista cuyo total coincide', () => {
  it('sin categoría', async () => {
    await income(k, 100_000, 'ventas');
    await income(k, 25_000, null);
    await expense(k, 70_050, null);
    await expense(k, 900, null, { date: '2026-07-01' }); // del mes siguiente
    const s = (await step('categories'))!;
    expect(s).toMatchObject({ done: false, count: 2, amountMinor: 25_000 - 70_050 });
    expect(await listOf(s.items[0]!)).toEqual({ count: s.count, amountMinor: s.amountMinor });
  });

  it('sin comprobante: solo lo que lo pide y nadie ha contestado', async () => {
    const vat = await addTax(k, 'ITBIS', 'vat', 1_800);
    const missing = await expense(k, 11_800, 'mercancia');
    const done = await expense(k, 23_600, 'mercancia');
    const none = await expense(k, 5_900, 'mercancia');
    await expense(k, 4_000, 'mercancia'); // sin ITBIS no se pide
    await taxed(k, missing, [vat, 10_000, 1_800]);
    await taxed(k, done, [vat, 20_000, 3_600]);
    await taxed(k, none, [vat, 5_000, 900]);
    const at = '2026-06-10T00:00:00.000Z';
    // Uno con su número y otro que «No tiene»: los dos están contestados.
    for (const [tx, number] of [[done, 'B0100000001'], [none, null]] as const) {
      const id = k.ids.next();
      await k.driver.run("INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, created_at, updated_at) VALUES (?, ?, 'received', ?, '2026-06-10', '2026-06', ?, ?)", [id, k.ws, number, at, at]);
      await k.driver.run('INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) VALUES (?, ?, ?, ?)', [k.ids.next(), id, tx, at]);
    }
    // Pagar lo que se compró a crédito no pide otro: el comprobante es de la compra.
    const debt = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owe', name: 'Almacén', initial: { amountMinor: 11_800, date: '2026-06-01' } })).value;
    await k.cuadra.debts.addPayment(debt.id, { accountId: k.acc['caja']!, amountMinor: 11_800, date: '2026-06-20', taxes: [{ taxId: vat }] });
    const s = (await step('receipts'))!;
    expect(s).toMatchObject({ done: false, count: 1, amountMinor: -11_800 });
    expect(s.items[0]!.target).toEqual({ to: 'movements_of', ids: [missing] });
    expect(await listOf(s.items[0]!)).toEqual({ count: s.count, amountMinor: s.amountMinor });
  });

  it('bancos: los que se han conciliado alguna vez, y todos si el libro declara', async () => {
    await expense(k, 1_000, 'mercancia', { account: 'banco' });
    expect(await step('banks')).toBeUndefined(); // nadie le ha pedido conciliar
    await profile();
    expect(await step('banks')).toMatchObject({ done: false, count: 1, items: [{ target: { to: 'account', id: k.acc['banco'] } }] });
    const at = '2026-07-01T00:00:00.000Z';
    await k.driver.run(
      "INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, status, done_at, created_at, updated_at) VALUES (?, ?, ?, 'manual', '2026-06-30', 0, 'done', ?, ?, ?)", [k.ids.next(), k.ws, k.acc['banco']!, at, at, at]);
    expect(await step('banks')).toMatchObject({ done: true, count: 0 });
  });

  it('impuestos: uno por obligación del mes, y se tacha al presentarla', async () => {
    await income(k, 1_000, 'ventas');
    expect(await step('taxes')).toBeUndefined(); // sin perfil fiscal no sale
    await profile();
    const s = (await step('taxes'))!;
    const keys = s.items.map((i) => (i.target.to === 'taxes' ? i.target.obligation : ''));
    expect(keys).toEqual(expect.arrayContaining(['606', '607', 'it1']));
    expect(s.count).toBe(s.items.length);
    for (const i of s.items) if (i.target.to === 'taxes') await file(i.target.obligation, i.target.period);
    expect(await step('taxes')).toMatchObject({ done: true, count: 0 });
  });

  it('papeles, caja y preguntas', async () => {
    expect(await step('papers')).toMatchObject({ done: false, items: [{ target: { to: 'import' } }] });
    const tx = await expense(k, 1_000, 'mercancia');
    expect(await step('papers')).toMatchObject({ done: true });
    expect(await step('cash')).toMatchObject({ done: false, count: 1, items: [{ facts: { name: expect.any(String) } }] });
    await k.cuadra.questions.ask({ workspaceId: k.ws, transactionIds: [tx], text: '¿De qué fue?' });
    const s = (await step('questions'))!;
    expect(s).toMatchObject({ done: false, count: (await k.cuadra.questions.counts(k.ws)).open });
  });
});

it('avisa y nunca impide: con todo pendiente se cierra igual, y lo cerrado ya no se cuenta otra vez', async () => {
  await profile();
  await expense(k, 1_000, null, { date: '2026-05-10' });
  await expense(k, 2_000, null);
  const june = await review();
  expect(june.pending).toBe(june.steps.filter((s) => !s.done).length);
  expect(june.steps.find((s) => s.key === 'categories')).toMatchObject({ count: 2 });
  await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
  expect((await step('categories'))!).toMatchObject({ count: 1, amountMinor: -2_000 });
  await expect(k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' })).resolves.toBeDefined();
});
