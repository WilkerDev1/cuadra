// Dividir (docs/ARCHITECTURE.md 3.13): una compra que va a varias categorías. Lo que nunca cambia es la suma: la del
// recibo. Y nadie más en el libro se confunde: listados, duplicados, señales, lotes, fijos sugeridos y CSV.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { transactionsToSheet, type Cuadra, type SplitPartInput } from '../index';
import { createEventBus } from '../events';
import { insertSql, recordValues } from '../sql/rows';
import type { FieldValues, Id, Transaction } from '../types';
import { mutate } from '../uow';
import { createAuditWriter } from './audit';
import { prng } from './ledger.fixture';
import { codeOf, countRows } from './movements.testkit';

const DOP = { code: 'DOP', minorDigits: 2 } as const;
let h: TestCuadra;
let c: Cuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let category: Id;
let payment: Id;
let food: Id;
let cleaning: Id;
let toys: Id;
let card: Id;

const list = (fieldId: Id, optionId: Id): FieldValues => ({ [fieldId]: { type: 'list', optionId } });
/** El código del error, o null si salió bien. */
const outcome = (doing: Promise<unknown>): Promise<string | null> => doing.then(() => null, (e: { code?: string }) => e.code ?? String(e));
const cat = (optionId: Id) => list(category, optionId);

beforeEach(async () => {
  h = await createTestCuadra();
  c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Casa', currency: DOP })).value.id;
  cash = (await c.accounts.create({ workspaceId: ws, name: 'Efectivo', type: 'cash', opening: { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' } })).value.id;
  bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
  const f = (await c.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', appliesTo: 'both', options: ['Comida', 'Limpieza', 'Juguetes'].map((label) => ({ label })) })).value;
  category = f.id;
  [food, cleaning, toys] = f.options.map((o) => o.id) as [Id, Id, Id];
  const p = (await c.fields.create({ workspaceId: ws, label: 'Forma de pago', type: 'list', appliesTo: 'both', options: [{ label: 'Tarjeta' }] })).value;
  payment = p.id;
  card = p.options[0]!.id;
});
afterEach(async () => {
  await h.driver.close();
});

const buy = async (amountMinor = 10_000, over: { date?: string; description?: string; values?: FieldValues; notes?: string } = {}): Promise<Transaction> =>
  (await c.transactions.create({ accountId: cash, kind: 'expense', amountMinor, date: '2026-06-10', description: 'Supermercado', values: { ...cat(food), ...list(payment, card) }, ...over })).value;
const parts = (...items: Array<[number, Id]>): SplitPartInput[] => items.map(([amountMinor, optionId]) => ({ amountMinor, values: cat(optionId) }));
const balance = async (id = cash) => (await c.accounts.get(id)).balanceMinor;
const rows = async () => (await c.queries.listTransactions(ws, { filter: { kinds: ['income', 'expense'] }, sort: { by: 'seq', dir: 'asc' } })).items;
const all = () => h.driver.all<{ id: string; seq: number; amount_minor: number; status: string; date: string; g: string | null }>(
  `SELECT t.id, t.seq, t.amount_minor, t.status, t.date, g.group_id AS g FROM transactions t LEFT JOIN transaction_groups g ON g.transaction_id = t.id WHERE t.kind <> 'opening' ORDER BY t.seq`,
);

describe('dividir un movimiento', () => {
  it('el original conserva su número y baja de monto; lo demás nace con los suyos', async () => {
    const t = await buy();
    const before = await balance();
    const m = await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    expect(m.value.totalMinor).toBe(10_000);
    expect(m.value.parts.map((p) => [p.id === t.id, p.seq, p.amountMinor])).toEqual([[true, t.seq, 7_000], [false, t.seq + 1, 3_000]]);
    // Hereda lo del recibo (forma de pago) y pone lo suyo (categoría).
    expect(m.value.parts[1]).toMatchObject({ date: t.date, description: t.description, kind: 'expense', accountId: cash, values: { ...cat(cleaning), ...list(payment, card) } });
    expect(await balance()).toBe(before);
    expect(await c.transactions.splitOf(m.value.parts[1]!.id)).toEqual(m.value);
    const s = await c.queries.summarize(ws, { filter: {}, groupBy: { by: 'field', fieldId: category } });
    expect(s.groups.filter((g) => g.outMinor > 0).map((g) => [g.label, g.outMinor])).toEqual([['Comida', 7_000], ['Limpieza', 3_000]]);
  });

  it('una sola acción de historial, visible desde todas las partes', async () => {
    const t = await buy();
    const actions = await countRows(h.driver, 'audit_log');
    const m = await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    expect(await countRows(h.driver, 'audit_log')).toBe(actions + 1);
    const [mine] = await c.transactions.history(t.id);
    expect(mine).toMatchObject({ id: m.auditActionId, action: 'edit', entityType: 'split', message: 'audit.split.split', params: { seq: t.seq, amountMinor: 10_000, parts: 2 } });
    expect(mine!.changes.map((x) => [x.path, x.old, x.new])).toEqual([['amount_minor', 10_000, 7_000]]);
    const [other] = await c.transactions.history(m.value.parts[1]!.id);
    expect(other).toMatchObject({ id: m.auditActionId });
    expect(other!.changes[0]).toMatchObject({ path: '*', new: { amountMinor: 3_000 } });
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('cambia el reparto, quita y añade partes sin mover la suma', async () => {
    const t = await buy();
    const [a, b] = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value.parts as [Transaction, Transaction];
    const three = (await c.transactions.split(b.id, { parts: [{ id: a.id, amountMinor: 5_000 }, { id: b.id, amountMinor: 3_000, notes: 'Cloro' }, ...parts([2_000, toys])] })).value;
    expect(three.parts.map((p) => p.amountMinor)).toEqual([5_000, 3_000, 2_000]);
    expect(three.parts[1]!.notes).toBe('Cloro');
    // Sin mencionar la segunda: se junta, anulada y en cero, y su número no desaparece.
    const two = (await c.transactions.split(a.id, { parts: [{ id: a.id, amountMinor: 8_000 }, { id: three.parts[2]!.id, amountMinor: 2_000 }] })).value;
    expect(two.parts).toHaveLength(2);
    expect(await c.transactions.get(b.id)).toMatchObject({ status: 'voided', amountMinor: 0, voidReason: `Se juntó con el n.º ${a.seq}` });
    expect((await all()).map((r) => r.seq)).toEqual([a.seq, a.seq + 1, a.seq + 2]);
  });

  it('las partes sin id ocupan las que ya hay, por orden', async () => {
    const t = await buy();
    const first = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    const again = (await c.transactions.split(t.id, { parts: parts([1_000, cleaning], [9_000, toys]) })).value;
    expect(again.parts.map((p) => p.id)).toEqual(first.parts.map((p) => p.id));
    expect(again.parts.map((p) => [p.amountMinor, p.values[category]])).toEqual([[1_000, cat(cleaning)[category]], [9_000, cat(toys)[category]]]);
  });

  it('el original no sale nunca: si se quita su parte, toma el sitio de la primera', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([5_000, food], [3_000, cleaning], [2_000, toys]) })).value;
    const m = (await c.transactions.split(t.id, { parts: [{ id: p[1]!.id, amountMinor: 6_000 }, { id: p[2]!.id, amountMinor: 4_000 }] })).value;
    expect(m.parts.map((x) => [x.id, x.amountMinor, x.values[category]])).toEqual([[t.id, 6_000, cat(cleaning)[category]], [p[2]!.id, 4_000, cat(toys)[category]]]);
    expect(await c.transactions.get(p[1]!.id)).toMatchObject({ status: 'voided', amountMinor: 0 });
  });

  it('corregir el total del recibo se pide aparte, y avisa como cualquier edición', async () => {
    const t = await buy();
    await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    const m = await c.transactions.split(t.id, { amountMinor: 1_200_000, parts: parts([1_197_000, food], [3_000, cleaning]) });
    expect(m.value.totalMinor).toBe(1_200_000);
    expect(m.warnings.map((w) => w.code)).toContain('negative_balance');
    expect(await balance()).toBe(-200_000);
  });

  it('guardar el mismo reparto no escribe nada', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    const m = await c.transactions.split(t.id, { parts: p.map((x) => ({ id: x.id, amountMinor: x.amountMinor })) });
    expect(m.auditActionId).toBeNull();
    expect(m.value.parts).toEqual(p);
  });
});

describe('juntar y deshacer', () => {
  it('juntar devuelve el monto entero al original, y volver a dividir con los mismos ids lo deshace', async () => {
    const t = await buy();
    const split = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    const joined = await c.transactions.unsplit(split.parts[1]!.id);
    expect(joined.value).toMatchObject({ id: t.id, seq: t.seq, amountMinor: 10_000, status: 'active', values: t.values });
    expect(await c.transactions.splitOf(t.id)).toBeNull();
    expect((await rows()).filter((r) => r.status === 'active')).toHaveLength(1);
    expect((await rows())[0]!.split).toBeNull();
    // Deshacer el juntar: los mismos movimientos reviven.
    const back = (await c.transactions.split(t.id, { parts: split.parts.map((p) => ({ id: p.id, amountMinor: p.amountMinor })) })).value;
    expect(back.groupId).toBe(split.groupId);
    expect(back.parts.map((p) => [p.id, p.amountMinor, p.status, p.values])).toEqual(split.parts.map((p) => [p.id, p.amountMinor, p.status, p.values]));
    expect(await all()).toHaveLength(2);
  });

  it('juntar lo que no está dividido no hace nada', async () => {
    const t = await buy();
    const m = await c.transactions.unsplit(t.id);
    expect(m).toMatchObject({ auditActionId: null, value: { id: t.id } });
  });

  it('una parte juntada no se restaura suelta', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    await c.transactions.unsplit(t.id);
    await expect(c.transactions.restore(p[1]!.id)).rejects.toMatchObject({ code: 'split_mismatch', details: { reason: 'joined' } });
    // El original vuelve a ser un movimiento normal: su monto se edita.
    expect((await c.transactions.update(t.id, { amountMinor: 9_000 })).value.amountMinor).toBe(9_000);
  });
});

describe('la compra entera', () => {
  it('nace dividida: un aviso, una acción, las notas en la primera', async () => {
    const m = await c.transactions.createSplit({
      accountId: cash, kind: 'expense', amountMinor: 10_000, date: '2026-06-10', description: 'Supermercado', notes: 'Con el vale', values: list(payment, card),
      parts: parts([6_000, food], [4_000, toys]),
    });
    expect(m.warnings).toEqual([]);
    expect(m.value.parts.map((p) => [p.amountMinor, p.notes, p.values])).toEqual([
      [6_000, 'Con el vale', { ...list(payment, card), ...cat(food) }],
      [4_000, '', { ...list(payment, card), ...cat(toys) }],
    ]);
    const [entry] = (await c.audit.list(ws, { limit: 1 })).items;
    expect(entry).toMatchObject({ action: 'create', entityType: 'split', message: 'audit.split.create', params: { amountMinor: 10_000, parts: 2 } });
    expect(entry!.changes).toHaveLength(2);
  });

  it('anular y restaurar cualquiera de sus partes actúa sobre todas', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    const full = await balance();
    await c.transactions.void(p[1]!.id, 'Se devolvió');
    expect(await balance()).toBe(full + 10_000);
    expect((await all()).map((r) => r.status)).toEqual(['voided', 'voided']);
    expect((await c.audit.list(ws, { limit: 1 })).items[0]).toMatchObject({ action: 'void', message: 'audit.split.void', params: { amountMinor: 10_000, reason: 'Se devolvió' } });
    expect(await c.transactions.splitOf(t.id)).toMatchObject({ status: 'voided', totalMinor: 10_000 });
    expect(await codeOf(c.transactions.split(t.id, { parts: parts([5_000, food], [5_000, cleaning]) }))).toBe('already_voided');
    await c.transactions.restore(t.id);
    expect((await all()).map((r) => r.status)).toEqual(['active', 'active']);
    expect(await balance()).toBe(full);
  });

  it('restaurar la compra no resucita la parte que se juntó antes', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([5_000, food], [3_000, cleaning], [2_000, toys]) })).value;
    await c.transactions.split(t.id, { parts: [{ id: p[0]!.id, amountMinor: 5_000 }, { id: p[1]!.id, amountMinor: 5_000 }] });
    await c.transactions.void(t.id);
    await c.transactions.restore(p[1]!.id);
    expect((await all()).map((r) => [r.status, r.amount_minor])).toEqual([['active', 5_000], ['active', 5_000], ['voided', 0]]);
  });

  it('fecha, concepto y tipo van a todas; categoría y nota, solo a la suya; el monto, por el reparto', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([5_000, food], [3_000, cleaning], [2_000, toys]) })).value;
    await c.transactions.split(t.id, { parts: [{ id: p[0]!.id, amountMinor: 7_000 }, { id: p[1]!.id, amountMinor: 3_000 }] });
    await c.transactions.update(p[1]!.id, { date: '2026-06-12', description: 'La Sirena', notes: 'Jabón', values: cat(toys) });
    const receipt = (await c.transactions.splitOf(t.id))!;
    expect(receipt).toMatchObject({ date: '2026-06-12', description: 'La Sirena' });
    expect(receipt.parts.map((x) => [x.date, x.notes, x.values[category]])).toEqual([['2026-06-12', '', cat(food)[category]], ['2026-06-12', 'Jabón', cat(toys)[category]]]);
    // La juntada también cambia de fecha: un grupo tiene una sola.
    expect(new Set((await all()).map((r) => r.date))).toEqual(new Set(['2026-06-12']));
    await expect(c.transactions.update(t.id, { amountMinor: 1 })).rejects.toMatchObject({ code: 'split_mismatch', details: { reason: 'part' } });
    await c.transactions.update(t.id, { kind: 'income' });
    expect((await c.transactions.splitOf(t.id))!.parts.map((x) => x.direction)).toEqual(['in', 'in']);
    expect((await c.transactions.update(t.id, { values: cat(cleaning) })).auditActionId).not.toBeNull();
    expect((await c.audit.list(ws, { limit: 1 })).items[0]!.message).toBe('audit.tx.edit');
  });

  it('a otra cuenta: se anula entera y su copia sale con las partes puestas', async () => {
    const t = await buy();
    await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    expect(await codeOf(c.transactions.update(t.id, { accountId: bank } as never))).toBe('account_change_forbidden');
    const draft = await c.transactions.duplicate(t.id, { date: t.date });
    expect(draft).toMatchObject({ accountId: cash, amountMinor: 10_000, values: list(payment, card), parts: [{ amountMinor: 7_000 }, { amountMinor: 3_000 }] });
    await c.transactions.void(t.id);
    if (!('parts' in draft)) throw new Error('sin partes');
    const moved = (await c.transactions.createSplit({ ...draft, accountId: bank })).value;
    expect(moved.parts.map((p) => p.values[category])).toEqual([cat(food)[category], cat(cleaning)[category]]);
    expect([await balance(cash), await balance(bank)]).toEqual([1_000_000, -10_000]);
  });
});

describe('lo que no se puede', () => {
  it('partes que no suman, una sola, vacías, ajenas o repetidas', async () => {
    const t = await buy();
    const other = await buy(500);
    const mismatch = c.transactions.split(t.id, { parts: parts([7_000, food], [2_500, cleaning]) });
    await expect(mismatch).rejects.toMatchObject({ code: 'split_mismatch', details: { totalMinor: 10_000, differenceMinor: 500 } });
    const why = async (p: SplitPartInput[]) => c.transactions.split(t.id, { parts: p }).then(() => null, (e: { code: string; details?: { reason?: string } }) => e.details?.reason ?? e.code);
    expect(await why(parts([10_000, food]))).toBe('few');
    expect(await why(parts([10_000, food], [0, cleaning]))).toBe('empty');
    expect(await why([{ id: other.id, amountMinor: 5_000 }, { amountMinor: 5_000 }])).toBe('not_found');
    expect(await why([{ id: t.id, amountMinor: 5_000 }, { id: t.id, amountMinor: 5_000 }])).toBe('not_found');
    expect(await countRows(h.driver, 'transaction_groups')).toBe(0);
  });

  it('transferencias, saldo inicial, deudas y fijos', async () => {
    const reason = (id: Id) => c.transactions.split(id, { parts: parts([1, food], [1, cleaning]), amountMinor: 2 }).then(() => null, (e: { details?: { reason?: string } }) => e.details?.reason);
    const tr = (await c.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 100, date: '2026-06-10', description: 'Depósito' })).value;
    expect(await reason(tr.out.id)).toBe('kind');
    expect(await reason((await c.accounts.get(cash)).openingTransactionId!)).toBe('kind');
    const debt = (await c.debts.create({ workspaceId: ws, side: 'owe', name: 'Préstamo', initial: { amountMinor: 50_000 } })).value;
    const paid = (await c.debts.addPayment(debt.id, { amountMinor: 1_000, accountId: cash, date: '2026-06-10' })).value;
    expect(await reason(paid.transaction!.id)).toBe('debt');
    const s = (await c.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 3_000, description: 'Luz', rule: { freq: 'month', days: [10], startDate: '2026-06-01' } })).value;
    const posted = (await c.schedules.post(s.id, '2026-06-10')).value;
    expect(await reason(posted.transaction.id)).toBe('schedule');
  });

  it('un periodo cerrado', async () => {
    const t = await buy(10_000, { date: '2026-05-10' });
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    for (const doing of [
      () => c.transactions.split(t.id, { parts: parts([5_000, food], [5_000, cleaning]) }),
      () => c.transactions.unsplit(p[1]!.id),
      () => c.transactions.void(p[1]!.id),
      () => c.transactions.createSplit({ accountId: cash, kind: 'expense', amountMinor: 2, date: '2026-05-31', description: 'Tarde', parts: parts([1, food], [1, toys]) }),
    ]) expect(await codeOf(doing())).toBe('period_closed');
  });

  it('una conciliación terminada; en una abierta, las partes comparten la línea del banco', async () => {
    const t = await buy();
    const at = '2026-06-11T00:00:00.000Z';
    const put = (table: 'statements' | 'statement_lines' | 'statement_items', row: Record<string, unknown>) => h.driver.run(insertSql(table), recordValues(table, row as never));
    await put('statements', { id: 'st', workspace_id: ws, account_id: cash, status: 'open', from_date: null, through_date: '2026-06-30', opening_minor: null, closing_minor: 0, source: 'manual', file_name: null, done_at: null, created_at: at, updated_at: at });
    await put('statement_lines', { id: 'l1', statement_id: 'st', ord: 1, date: '2026-06-10', description: 'POS', reference: '', amount_minor: -10_000, ignored_at: null });
    await put('statement_items', { transaction_id: t.id, statement_id: 'st', line_id: 'l1', created_at: at });
    const marks = () => h.driver.all<{ line_id: string; m: number }>('SELECT i.line_id, SUM(t.amount_minor) AS m, COUNT(*) AS n FROM statement_items i JOIN transactions t ON t.id = i.transaction_id GROUP BY 1');
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) })).value;
    expect(await marks()).toEqual([{ line_id: 'l1', m: 10_000, n: 2 }]);
    await c.transactions.unsplit(t.id);
    expect(await marks()).toEqual([{ line_id: 'l1', m: 10_000, n: 1 }]);
    await c.transactions.split(t.id, { parts: p.map((x) => ({ id: x.id, amountMinor: x.amountMinor })) });
    expect(await marks()).toEqual([{ line_id: 'l1', m: 10_000, n: 2 }]);
    await h.driver.run("UPDATE statements SET status = 'done', done_at = ? WHERE id = 'st'", [at]);
    await expect(c.transactions.unsplit(t.id)).rejects.toMatchObject({ code: 'movement_reconciled', details: { statementId: 'st' } });
  });
});

describe('impuestos', () => {
  const taxes = () => h.driver.all<{ base_minor: number; amount_minor: number }>('SELECT x.base_minor, x.amount_minor FROM transaction_taxes x JOIN transactions t ON t.id = x.transaction_id ORDER BY t.seq');
  /** Como lo haría el servicio de impuestos: dentro de la unidad de trabajo, para que el movimiento se selle con ellos. */
  const tax = (id: Id, base: number, amount: number) =>
    mutate({ driver: h.driver, clock: h.clock, ids: h.ids, events: createEventBus(), audit: createAuditWriter(h), locale: 'es-DO' }, ws, 'test', async (ctx) => {
      await ctx.tx.run(insertSql('transaction_taxes'), recordValues('transaction_taxes', { transaction_id: id, tax_id: 'itbis', base_minor: base, amount_minor: amount }));
      ctx.touch('transaction_taxes');
      await ctx.audit.record(ctx.tx, { workspaceId: ws, action: 'edit', entityType: 'transaction', entityId: id, accountId: cash, batchId: null, message: 'audit.tx.edit', params: {}, changes: [] });
    });
  beforeEach(async () => {
    const at = '2026-06-01T00:00:00.000Z';
    await h.driver.run(insertSql('taxes'), recordValues('taxes', { id: 'itbis', workspace_id: ws, key: null, name: 'ITBIS', rate_bp: 1_800, kind: 'vat', applies_to: 'both', sort_order: 0, deactivated_at: null, created_at: at, updated_at: at } as never));
  });

  it('se reparten por monto sin perder un centavo, y al juntar vuelven', async () => {
    const t = await buy(11_800);
    await tax(t.id, 10_000, 1_800);
    const m = await c.transactions.split(t.id, { parts: parts([7_000, food], [4_800, cleaning]) });
    const shared = await taxes();
    expect(shared).toEqual([{ base_minor: 5_932, amount_minor: 1_068 }, { base_minor: 4_068, amount_minor: 732 }]);
    expect(shared.map((x) => x.base_minor + x.amount_minor)).toEqual([7_000, 4_800]);
    const [entry] = await c.transactions.history(m.value.parts[1]!.id);
    // Nace con ellos: van en su copia íntegra, como en cualquier alta.
    expect(entry!.changes.map((x) => [x.path, (x.new as Transaction).taxes])).toEqual([['*', [{ taxId: 'itbis', baseMinor: 4_068, amountMinor: 732 }]]]);
    // Con partes iguales el redondeo no separa la base de su impuesto.
    await c.transactions.split(t.id, { parts: parts([3_933, food], [3_933, cleaning], [3_934, toys]) });
    expect((await taxes()).map((x) => x.base_minor + x.amount_minor)).toEqual([3_933, 3_933, 3_934]);
    await c.transactions.unsplit(t.id);
    expect(await taxes()).toEqual([{ base_minor: 10_000, amount_minor: 1_800 }]);
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('la parte cuyo monto no cambia conserva los suyos', async () => {
    const t = await buy(10_000);
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([6_000, food], [4_000, cleaning]) })).value;
    // Solo la limpieza paga impuesto, puesto a mano.
    await tax(p[1]!.id, 3_390, 610);
    await c.transactions.split(t.id, { parts: [{ id: t.id, amountMinor: 1_000 }, { id: p[1]!.id, amountMinor: 4_000 }, ...parts([5_000, toys])] });
    expect(await taxes()).toEqual([{ base_minor: 3_390, amount_minor: 610 }]);
  });
});

describe('nadie se confunde', () => {
  it('cada fila del listado dice qué parte es, y los totales no cambian', async () => {
    const t = await buy();
    const totals = await c.queries.totals(ws, {});
    await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    const groupId = (await c.transactions.splitOf(t.id))!.groupId;
    expect((await rows()).map((r) => r.split)).toEqual([{ groupId, part: 1, parts: 2, totalMinor: 10_000 }, { groupId, part: 2, parts: 2, totalMinor: 10_000 }]);
    expect(await c.queries.totals(ws, {})).toMatchObject({ outMinor: totals.outMinor, netMinor: totals.netMinor });
  });

  it('el CSV añade la columna solo si hace falta', async () => {
    const t = await buy();
    const fields = await c.fields.list(ws);
    const sheet = async () => transactionsToSheet(await rows(), fields, { accounts: await c.accounts.list(ws), currency: DOP });
    expect((await sheet()).columns.map((x) => x.header)).not.toContain('Parte');
    await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    const s = await sheet();
    const at = s.columns.findIndex((x) => x.header === 'Parte');
    expect(s.rows.map((r) => r[at])).toEqual(['1 de 2', '2 de 2']);
  });

  it('un duplicado se busca por el total de la compra, no por sus partes', async () => {
    const repeated = async () => (await c.attention.list(ws)).filter((i) => i.kind === 'duplicate');
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([5_000, food], [5_000, cleaning]) })).value;
    const draft = { accountId: cash, kind: 'expense' as const, date: '2026-06-11', description: 'Supermercado' };
    expect(await c.transactions.check(ws, { ...draft, amountMinor: 10_000 })).toEqual([{ code: 'possible_duplicate', transactionId: t.id, seq: t.seq }]);
    expect(await c.transactions.check(ws, { ...draft, amountMinor: 5_000 })).toEqual([]);
    // Al editar una parte no se compara con sus hermanas.
    expect(await c.transactions.check(ws, { ...draft, amountMinor: 5_000 }, { editingId: p[1]!.id })).toEqual([]);
    expect(await repeated()).toEqual([]);
    expect(await c.signals.list(ws)).toEqual([]);
    const twin = await buy(10_000, { date: '2026-06-11' });
    expect(await repeated()).toMatchObject([{ amountMinor: 10_000, facts: { laterId: twin.id, earlierId: t.id } }]);
    expect((await c.signals.list(ws)).map((s) => [s.rule, s.facts['amountMinor']])).toEqual([['duplicate', 10_000]]);
  });

  it('repartir otra vez semanas después no es rebajar, ni anotar tarde, ni tocar lo contado', async () => {
    const t = await buy(10_000, { date: '2026-06-10' });
    h.clock.setToday('2026-06-16');
    await c.cash.count({ accountId: cash, countedMinor: 990_000 });
    h.clock.setToday('2026-08-20');
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([2_000, food], [8_000, cleaning]) })).value;
    await c.transactions.split(t.id, { parts: [{ id: t.id, amountMinor: 1_000 }, { id: p[1]!.id, amountMinor: 4_000 }, { amountMinor: 5_000 }] });
    await c.transactions.unsplit(t.id);
    expect(await c.signals.list(ws)).toEqual([]);
    // Bajar el total sí se ve, venga por donde venga, y con las cifras de la compra.
    await c.transactions.split(t.id, { amountMinor: 6_000, parts: parts([2_000, food], [4_000, cleaning]) });
    const found = await c.signals.list(ws);
    expect(found.map((s) => [s.rule, s.transactionId, s.facts['amountMinor']]).sort()).toEqual([['changed_after_count', t.id, 6_000], ['lowered', t.id, 6_000]]);
    expect(found.find((s) => s.rule === 'lowered')!.facts['originalMinor']).toBe(10_000);
  });

  it('anular tarde una compra dividida es una señal, no una por parte', async () => {
    const t = await buy();
    await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    h.clock.setToday('2026-06-30');
    await c.transactions.void(t.id);
    expect((await c.signals.list(ws)).map((s) => [s.rule, s.facts['amountMinor']])).toEqual([['late_void', 10_000]]);
  });

  it('el lote cuenta la compra una vez, y anularlo se la lleva entera', async () => {
    const saved = await c.batches.capture({
      workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-10',
      rows: [{ amount: '100.00', description: 'Supermercado' }, { amount: '20.00', description: 'Colmado' }],
    });
    if (saved.status !== 'saved') throw new Error(saved.status);
    const [first] = await rows();
    const { parts: p } = (await c.transactions.split(first!.id, { parts: parts([4_000, food], [3_000, cleaning], [3_000, toys]) })).value;
    await c.transactions.split(first!.id, { parts: [{ id: p[0]!.id, amountMinor: 4_000 }, { id: p[1]!.id, amountMinor: 6_000 }] });
    expect(await c.batches.get(saved.batchId)).toMatchObject({ activeCount: 2, voidedCount: 0 });
    expect((await c.batches.void(saved.batchId)).value.voidedCount).toBe(2);
    expect(await balance()).toBe(1_000_000);
    expect((await c.batches.restore(saved.batchId)).value.restoredCount).toBe(2);
    expect(await balance()).toBe(988_000);
    expect((await c.transactions.get(p[2]!.id)).status).toBe('voided');
  });

  it('agenda, fijos sugeridos y conceptos la ven como una sola', async () => {
    for (const month of ['03', '04', '05', '06']) {
      const t = await buy(10_000, { date: `2026-${month}-05`, description: 'Colegio' });
      await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    }
    const [s] = await c.schedules.suggest(ws);
    expect(s).toMatchObject({ times: 4, draft: { amountMinor: 10_000, description: 'Colegio' } });
    expect((await c.transactions.suggestDescriptions(ws, 'cole'))[0]).toMatchObject({ uses: 4 });
    const ahead = await buy(9_000, { date: '2026-06-20', description: 'Fiesta' });
    await c.transactions.split(ahead.id, { parts: parts([5_000, food], [4_000, toys]) });
    const agenda = await c.schedules.agenda(ws, { from: '2026-06-16', to: '2026-06-30' });
    expect(agenda.filter((x) => x.source === 'transaction').map((x) => [x.transactionId, x.amountMinor])).toEqual([[ahead.id, 9_000]]);
  });

  it('el presupuesto pone cada parte en su categoría', async () => {
    await c.budgets.set(ws, { optionId: food, direction: 'out', amountMinor: 20_000 });
    const t = await buy();
    await c.transactions.split(t.id, { parts: parts([7_000, food], [3_000, cleaning]) });
    const month = await c.budgets.month(ws);
    expect(month.out.rows.map((r) => [r.label, r.usedMinor])).toEqual([['Comida', 7_000]]);
    expect(month.out.unbudgeted.map((r) => [r.label, r.usedMinor])).toEqual([['Limpieza', 3_000]]);
  });

  it('el respaldo devuelve el grupo tal cual, con sus partes juntadas', async () => {
    const t = await buy();
    const { parts: p } = (await c.transactions.split(t.id, { parts: parts([5_000, food], [3_000, cleaning], [2_000, toys]) })).value;
    await c.transactions.split(t.id, { parts: [{ id: p[0]!.id, amountMinor: 5_000 }, { id: p[1]!.id, amountMinor: 5_000 }] });
    const before = await c.transactions.splitOf(t.id);
    const file = await c.backup.export({ scope: 'all' });
    await c.transactions.unsplit(t.id);
    await c.backup.restoreAll(file.blob, { confirm: true });
    expect(await c.transactions.splitOf(t.id)).toEqual(before);
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });
});

describe('propiedad: la suma nunca cambia', () => {
  it('con cualquier secuencia de dividir, repartir, juntar, anular, restaurar y editar', async () => {
    const rnd = prng(2_026);
    const pick = (n: number) => Math.floor(rnd() * n);
    const options = [food, cleaning, toys];
    const totals = new Map<Id, number>();
    for (let i = 0; i < 4; i++) {
      const amount = 1_000 + pick(90_000);
      totals.set((await buy(amount, { description: `Compra ${i}` })).id, amount);
    }
    const heads = [...totals.keys()];
    for (let step = 0; step < 160; step++) {
      const head = heads[pick(heads.length)]!;
      const total = totals.get(head)!;
      const live = (await c.transactions.splitOf(head))?.parts ?? [await c.transactions.get(head)];
      const any = live[pick(live.length)]!.id;
      const voided = live[0]!.status === 'voided';
      const move = pick(8);
      if (move <= 3) {
        const n = 2 + pick(5);
        const cuts = [...Array.from({ length: n - 1 }, () => pick(total + 1)), 0, total].sort((a, b) => a - b);
        // A veces mal sumadas a propósito: entonces no cambia nada.
        const wrong = pick(6) === 0 ? 1 : 0;
        const names = [...live].sort(() => rnd() - 0.5);
        const input = cuts.slice(1).map((x, i): SplitPartInput => ({
          amountMinor: x - cuts[i]! + (i === 0 ? wrong : 0),
          ...(pick(2) === 0 && names.length > 0 ? { id: names.pop()!.id } : {}),
          ...(pick(2) === 0 ? { values: cat(options[pick(3)]!) } : {}),
        }));
        const code = await outcome(c.transactions.split(any, { parts: input }));
        if (code === null) expect([wrong, voided]).toEqual([0, false]);
        else expect(['split_mismatch', 'already_voided']).toContain(code);
      } else if (move === 4) await outcome(c.transactions.unsplit(any));
      else if (move === 5) await outcome(voided ? c.transactions.restore(any) : c.transactions.void(any));
      else if (move === 6) await outcome(c.transactions.update(any, { date: `2026-06-${10 + pick(5)}`, values: cat(options[pick(3)]!) }));
      else if (!voided) {
        const next = 1_000 + pick(90_000);
        totals.set(head, next);
        if (live.length === 1) await c.transactions.update(head, { amountMinor: next });
        else await c.transactions.split(head, { amountMinor: next, parts: [{ id: any, amountMinor: 1 }, { amountMinor: next - 1 }] });
      }

      const state = await all();
      const groupOf = new Map(state.map((r) => [r.id, r.g]));
      let expected = 1_000_000;
      for (const [id, amount] of totals) {
        const mine = state.filter((r) => r.id === id || (r.g !== null && r.g === groupOf.get(id)));
        // Todas las filas del grupo suman el recibo, y las vivas también; comparten fecha y estado.
        expect(mine.reduce((sum, r) => sum + r.amount_minor, 0)).toBe(amount);
        const alive = mine.filter((r) => r.amount_minor > 0);
        expect(new Set(alive.map((r) => r.status)).size).toBe(1);
        expect(new Set(mine.map((r) => r.date)).size).toBe(1);
        expect(mine[0]!.id).toBe(id);
        if (alive[0]!.status === 'active') expected -= amount;
      }
      expect(await balance()).toBe(expected);
    }
    // Ningún número se pierde ni se repite, y el libro sigue verificando.
    const seqs = (await all()).map((r) => r.seq);
    expect(seqs).toEqual(seqs.map((_, i) => i + 2));
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  }, 60_000);
});
