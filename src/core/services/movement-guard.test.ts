// Guarda de vínculos: una prueba por fila de lo que pasa al anular, restaurar, editar o mover un movimiento enlazado a
// otra cosa. Anular y restaurar, además, por lote: las reglas son las mismas. Todo termina con el libro verificado.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { seedInvoice } from '../../test/invoices';
import { isDomainError } from '../errors';
import { createEventBus } from '../events';
import { insertSql, recordValues } from '../sql/rows';
import type { AuditEntry, Id, IsoDate, Minor, Mutation, Transaction, Warning } from '../types';
import { mutate } from '../uow';
import { createAuditWriter } from './audit';
import { linksOf } from './movement-guard';
import { balanceOf, codeOf, countRows, deactivateOption, seedAccount, seedField, seedWorkspace } from './movements.testkit';
import { seedStatement } from './statements.testkit';

const T = '2026-06-01T00:00:00.000Z';
let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
const tx = () => h.cuadra.transactions;
const debts = () => h.cuadra.debts;

beforeEach(async () => {
  h = await createTestCuadra();
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  await tx().setOpening(cash, { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' });
});
afterEach(async () => {
  expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);
  await h.driver.close();
});

const insert = (table: Parameters<typeof insertSql>[0], row: Parameters<typeof recordValues>[1]) => h.driver.run(insertSql(table), recordValues(table, row));
const close = (throughDate: IsoDate) => h.cuadra.closings.close(ws, { throughDate });
const reopenPeriod = async () => h.cuadra.closings.reopen((await h.cuadra.closings.current(ws))!.id, 'prueba');
const codes = (m: { warnings: Warning[] }) => m.warnings.map((w) => w.code);
const detailsOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return { code: e.code, ...e.details };
    throw e;
  }
  throw new Error('se esperaba un error');
};
const lastAction = async (): Promise<AuditEntry> => (await h.cuadra.audit.list(ws, { limit: 1 })).items[0]!;

/** Un movimiento anotado a mano o dentro de un lote, y cómo se anula y se restaura en cada caso. */
type Via = 'movimiento' | 'lote';
interface Made {
  id: Id;
  void(): Promise<Mutation<unknown>>;
  restore(): Promise<Mutation<unknown>>;
}
async function made(via: Via, input: { kind?: 'income' | 'expense'; amountMinor?: Minor; date?: IsoDate; description?: string; accountId?: Id } = {}): Promise<Made> {
  const { kind = 'expense', amountMinor = 50_000, date = '2026-06-10', description = 'Pago', accountId = cash } = input;
  if (via === 'movimiento') {
    const { id } = (await tx().create({ accountId, kind, amountMinor, date, description })).value;
    return { id, void: () => tx().void(id, 'error'), restore: () => tx().restore(id) };
  }
  const r = await h.cuadra.batches.capture({ workspaceId: ws, accountId, kind, date, controlTotalMinor: null, rows: [{ amount: amountMinor, description }, { amount: 100, description: 'Otro' }] });
  if (r.status !== 'saved') throw new Error(r.status);
  const row = await h.driver.get<{ id: string }>('SELECT id FROM transactions WHERE batch_id = ? AND amount_minor = ?', [r.batchId, amountMinor]);
  return { id: row!.id, void: () => h.cuadra.batches.void(r.batchId, 'error'), restore: () => h.cuadra.batches.restore(r.batchId) };
}

/** Le debo 50,000 a la cooperativa y este movimiento la paga entera o en parte. */
async function debtPaidBy(m: Made, owed: Minor = 50_000): Promise<Id> {
  const debt = (await debts().create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { amountMinor: owed, date: '2026-05-01' } })).value.id;
  await debts().addPayment(debt, { transactionId: m.id });
  return debt;
}
const statementWith = (txId: Id, status: 'open' | 'done', accountId = cash): Promise<Id> =>
  seedStatement(h, { workspaceId: ws, accountId, transactionIds: [txId], status });
const reopenStatement = (id: Id) => h.cuadra.reconciliation.reopen(id);
/** Factura emitida que cobra parte del abono de `txId`. */
async function invoicePaidBy(txId: Id, amountMinor: Minor, number = 7): Promise<Id> {
  const id = await seedInvoice(h, ws, { number, totalMinor: amountMinor });
  const entry = await h.driver.get<{ id: string }>('SELECT id FROM debt_entries WHERE transaction_id = ? AND voided_at IS NULL', [txId]);
  await h.driver.run('INSERT INTO invoice_payments (invoice_id, debt_entry_id, amount_minor, created_at) VALUES (?, ?, ?, ?)', [id, entry!.id, amountMinor, T]);
  return id;
}
async function seedTax(kind: 'vat' | 'withholding' = 'vat', rateBp = 1800): Promise<Id> {
  const id = h.ids.next();
  await h.driver.run('INSERT INTO taxes (id, workspace_id, name, kind, rate_bp, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)', [id, ws, 'ITBIS', kind, rateBp, T, T]);
  return id;
}
/** Un movimiento que nace con impuestos: van en la misma acción, como hará su servicio, para que el sello cuadre. */
async function taxed(amountMinor: Minor, taxes: Array<{ taxId: Id; baseMinor: Minor; amountMinor: Minor }>, extra: { kind?: 'income' | 'expense' } = {}): Promise<Transaction> {
  const m = (await tx().create({ accountId: cash, kind: extra.kind ?? 'expense', amountMinor, date: '2026-06-10', description: 'Ferretería' })).value;
  await seal(m.id, taxes.map((x) => ({ sql: 'INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, ?, ?)', params: [m.id, x.taxId, x.baseMinor, x.amountMinor] })));
  return m;
}
/** Escribe filas del movimiento y las sella con una acción, como cualquier servicio. */
async function seal(id: Id, steps: Array<{ sql: string; params: Array<string | number> }>): Promise<void> {
  await mutate({ driver: h.driver, clock: h.clock, ids: h.ids, events: createEventBus(), audit: createAuditWriter(h), locale: 'es-DO' }, ws, 'prueba', async (ctx) => {
    for (const s of steps) await ctx.tx.run(s.sql, s.params);
    ctx.touch('transactions', 'transaction_taxes');
    await ctx.audit.record(ctx.tx, { workspaceId: ws, action: 'edit', entityType: 'transaction', entityId: id, accountId: null, batchId: null, message: 'audit.tx.edit', params: null, changes: [{ entityId: id, path: 'tax', new: true }] });
  });
}
const taxesOf = (id: Id) => h.driver.all('SELECT tax_id, base_minor, amount_minor FROM transaction_taxes WHERE transaction_id = ? ORDER BY amount_minor DESC', [id]);
const split = async (...ids: Id[]): Promise<Id> => {
  const group = h.ids.next();
  for (const id of ids) await h.driver.run('INSERT INTO transaction_groups (transaction_id, group_id, created_at) VALUES (?, ?, ?)', [id, group, T]);
  return group;
};
const statusOf = async (id: Id) => (await tx().get(id)).status;

describe.each<Via>(['movimiento', 'lote'])('anular por %s', (via) => {
  it('en un periodo cerrado, no', async () => {
    const m = await made(via, { date: '2026-05-10' });
    await close('2026-05-31');
    expect(await detailsOf(m.void())).toMatchObject({ code: 'period_closed', throughDate: '2026-05-31', date: '2026-05-10' });
    expect(await statusOf(m.id)).toBe('active');
  });

  it('en una conciliación terminada, no; en una abierta, sí', async () => {
    const m = await made(via);
    const statement = await statementWith(m.id, 'done');
    expect(await detailsOf(m.void())).toMatchObject({ code: 'movement_reconciled', id: m.id, statementId: statement });
    await reopenStatement(statement);
    await m.void();
    expect(await statusOf(m.id)).toBe('voided');
  });

  it('el pago de una deuda abierta: el saldo vuelve a subir y se dice', async () => {
    const m = await made(via);
    const debt = await debtPaidBy(m, 80_000);
    const r = await m.void();
    expect(r.warnings).toContainEqual({ code: 'debt_balance', debtId: debt, name: 'Cooperativa', balanceMinor: 80_000 });
    expect(await debts().get(debt)).toMatchObject({ balanceMinor: 80_000, settledAt: null });
  });

  it('el pago de una deuda ya pagada: se reabre con sus fijos, en la misma acción (H3)', async () => {
    const m = await made(via);
    const debt = await debtPaidBy(m);
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 50_000, description: 'Cuota', debtId: debt, rule: { freq: 'month', startDate: '2026-06-20' } })).value.id;
    await debts().settle(debt, 'paid');
    expect((await h.cuadra.schedules.get(fixed)).endedAt).not.toBeNull();
    const before = await countRows(h.driver, 'audit_log');
    const r = await m.void();
    expect(r.warnings).toContainEqual({ code: 'debt_reopened', debtId: debt, name: 'Cooperativa', balanceMinor: 50_000 });
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect((await debts().list(ws)).map((d) => [d.id, d.balanceMinor, d.settledAt])).toEqual([[debt, 50_000, null]]);
    expect((await h.cuadra.schedules.get(fixed)).endedAt).toBeNull();
    // El historial de la deuda y el del fijo lo cuentan.
    for (const [type, id, path] of [['debt', debt, 'settled_as'], ['schedule', fixed, 'ended_at']] as const) {
      expect((await h.cuadra.audit.forEntity(type, id))[0]!.changes, type).toContainEqual(expect.objectContaining({ entityId: id, path, new: null }));
    }
  });

  it('el pago de una deuda perdonada, no: lo perdonado es lo que faltaba ese día', async () => {
    const m = await made(via);
    const debt = await debtPaidBy(m, 80_000);
    await debts().settle(debt, 'forgiven');
    expect(await detailsOf(m.void())).toMatchObject({ code: 'debt_settled', debtId: debt, reason: 'forgiven' });
    expect(await statusOf(m.id)).toBe('active');
  });

  it('el cobro de una factura: avisa de cuál', async () => {
    const m = await made(via);
    await debtPaidBy(m);
    const invoice = await invoicePaidBy(m.id, 50_000);
    expect((await m.void()).warnings).toContainEqual({ code: 'invoice_unpaid', invoiceId: invoice, number: 7 });
  });

  it('la fecha de un fijo se queda cumplida: no se vuelve a pedir sola', async () => {
    const m = await made(via);
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 50_000, description: 'Luz', mode: 'auto', rule: { freq: 'month', startDate: '2026-06-10' } })).value.id;
    await insert('schedule_occurrences', { schedule_id: fixed, due_date: '2026-06-10', status: 'posted', transaction_id: m.id, resolved_at: T });
    expect((await m.void()).warnings).toContainEqual({ code: 'schedule_date_kept', scheduleId: fixed, dueDate: '2026-06-10' });
    const before = await countRows(h.driver, 'transactions');
    await h.cuadra.schedules.runDue(ws);
    expect(await countRows(h.driver, 'transactions')).toBe(before);
  });

  it('con impuestos: se quedan con él, sin contar', async () => {
    const vat = await seedTax();
    const m = await made(via);
    await seal(m.id, [{ sql: 'INSERT INTO transaction_taxes VALUES (?, ?, ?, ?)', params: [m.id, vat, 42_373, 7_627] }]);
    await m.void();
    expect(await taxesOf(m.id)).toEqual([{ tax_id: vat, base_minor: 42_373, amount_minor: 7_627 }]);
  });

  it('sin vínculos no avisa de nada', async () => {
    const m = await made(via, { kind: 'income' });
    expect(codes(await (await made(via)).void())).toEqual([]);
    expect(codes(await m.void())).toEqual([]);
  });
});

describe('anular: lo que solo pasa de uno en uno', () => {
  it('el ajuste de un arqueo: el arqueo se queda sin ajuste', async () => {
    const count = (await h.cuadra.cash.count({ accountId: cash, countedMinor: 999_000, adjustment: {} })).value;
    const adjustment = count.adjustmentTransactionId!;
    expect((await linksOf(h.driver, [adjustment])).get(adjustment)).toMatchObject({ cashCountId: count.id });
    await tx().void(adjustment);
    expect(await balanceOf(h.driver, cash)).toBe(1_000_000);
  });

  it('una transferencia mira los vínculos de sus dos lados, se pida por el que se pida', async () => {
    const t = (await tx().createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 70_000, date: '2026-06-10', description: 'Depósito' })).value;
    const statement = await statementWith(t.in.id, 'done', bank);
    for (const id of [t.out.id, t.in.id]) expect(await detailsOf(tx().void(id))).toMatchObject({ code: 'movement_reconciled', id: t.in.id, statementId: statement });
    expect(await codeOf(tx().update(t.out.id, { amountMinor: 1 }))).toBe('movement_reconciled');
    expect([...(await linksOf(h.driver, [t.out.id])).keys()]).toEqual([t.in.id]);
  });

  it('una transferencia de un lote tampoco se escapa', async () => {
    const { batchId, ids } = (
      await tx().createMany({
        workspaceId: ws,
        batch: { source: 'import', accountId: null, label: 'Banco' },
        drafts: [{ kind: 'transfer', fromAccountId: cash, toAccountId: bank, amountMinor: 70_000, date: '2026-06-10', description: 'Depósito' }],
        audit: { action: 'import', message: 'audit.batch.import' },
      })
    ).value;
    const other = (await tx().get(ids[0]!)).counterpart!.transactionId;
    await statementWith(other, 'done', bank);
    expect(await codeOf(h.cuadra.batches.void(batchId))).toBe('movement_reconciled');
  });

  it('la compra dividida entera: todas las partes en una acción, y vuelven juntas', async () => {
    const [a, b, c] = [await made('movimiento', { amountMinor: 30_000 }), await made('movimiento', { amountMinor: 20_000 }), await made('movimiento', { amountMinor: 10_000 })];
    await split(a.id, b.id, c.id);
    const before = await countRows(h.driver, 'audit_log');
    await tx().void(b.id, 'devuelta');
    for (const m of [a, b, c]) expect(await tx().get(m.id)).toMatchObject({ status: 'voided', voidReason: 'devuelta' });
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect((await tx().history(c.id))[0]).toMatchObject({ message: 'audit.split.void', params: { parts: 3 } });
    await tx().restore(a.id);
    for (const m of [a, b, c]) expect(await statusOf(m.id)).toBe('active');
  });

  it('un lote que solo trae una parte de la compra no la anula suelta', async () => {
    const a = await made('lote', { amountMinor: 30_000 });
    const b = await made('movimiento', { amountMinor: 20_000 });
    const group = await split(a.id, b.id);
    expect(await detailsOf(a.void())).toMatchObject({ code: 'split_mismatch', reason: 'whole_purchase', groupId: group });
    expect([await statusOf(a.id), await statusOf(b.id)]).toEqual(['active', 'active']);
  });

  it('el lote con la compra entera dentro se anula y se restaura', async () => {
    const r = await h.cuadra.batches.capture({ workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-10', controlTotalMinor: null, rows: [{ amount: 300, description: 'A' }, { amount: 200, description: 'B' }] });
    if (r.status !== 'saved') throw new Error(r.status);
    const ids = (await h.driver.all<{ id: string }>('SELECT id FROM transactions WHERE batch_id = ?', [r.batchId])).map((x) => x.id);
    await split(...ids);
    await h.cuadra.batches.void(r.batchId);
    expect((await h.cuadra.batches.restore(r.batchId)).value.restoredCount).toBe(1); // una compra
    for (const id of ids) expect(await statusOf(id)).toBe('active');
  });

  it('la parte que se juntó no cuenta: ni estorba al lote ni vuelve', async () => {
    const m = await made('lote', { amountMinor: 50_000 });
    const [, second] = (await tx().split(m.id, { parts: [{ amountMinor: 30_000 }, { amountMinor: 20_000 }] })).value.parts;
    await tx().unsplit(m.id);
    expect(await detailsOf(tx().setVoidReason(second!.id, 'x'))).toMatchObject({ code: 'split_mismatch', reason: 'joined' });
    await m.void();
    await m.restore();
    expect(await tx().get(m.id)).toMatchObject({ status: 'active', amountMinor: 50_000 });
    expect(await tx().get(second!.id)).toMatchObject({ status: 'voided', amountMinor: 0 });
    await tx().void(m.id, 'mía');
    expect((await tx().get(second!.id)).voidReason).not.toBe('mía');
    await tx().setVoidReason(m.id, 'otra');
    expect((await tx().get(second!.id)).voidReason).not.toBe('otra');
    await tx().restore(m.id);
    // Ya no está dividida: se puede pasar de cuenta como cualquiera.
    expect((await tx().moveToAccount(m.id, bank)).value).toMatchObject({ accountId: bank, amountMinor: 50_000 });
  });

  it('un lote con varios pagos de la misma deuda avisa una vez, con el saldo final', async () => {
    const r = await h.cuadra.batches.capture({ workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-10', controlTotalMinor: null, rows: [{ amount: 30_000, description: 'Uno' }, { amount: 20_000, description: 'Dos' }] });
    if (r.status !== 'saved') throw new Error(r.status);
    const debt = (await debts().create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { amountMinor: 50_000 } })).value.id;
    for (const x of await h.driver.all<{ id: string }>('SELECT id FROM transactions WHERE batch_id = ?', [r.batchId])) await debts().addPayment(debt, { transactionId: x.id });
    await debts().settle(debt, 'paid');
    expect((await h.cuadra.batches.void(r.batchId)).warnings).toEqual([{ code: 'debt_reopened', debtId: debt, name: 'Cooperativa', balanceMinor: 50_000 }]);
  });
});

describe.each<Via>(['movimiento', 'lote'])('restaurar por %s', (via) => {
  it('en un periodo cerrado o en una conciliación terminada, no', async () => {
    const m = await made(via, { date: '2026-05-10' });
    await m.void();
    const statement = await statementWith(m.id, 'done');
    expect(await codeOf(m.restore())).toBe('movement_reconciled');
    await reopenStatement(statement);
    await close('2026-05-31');
    expect(await codeOf(m.restore())).toBe('period_closed');
    await reopenPeriod();
    await m.restore();
    expect(await statusOf(m.id)).toBe('active');
  });

  it('el pago de una deuda perdonada mientras estaba anulado, no', async () => {
    const m = await made(via);
    const debt = await debtPaidBy(m, 80_000);
    await m.void();
    await debts().settle(debt, 'forgiven');
    expect(await codeOf(m.restore())).toBe('debt_settled');
  });

  it('una fecha de fijo que mientras tanto cumplió otro: vuelve suelto y avisa del parecido', async () => {
    const m = await made(via, { description: 'Luz' });
    await m.void();
    const again = (await tx().create({ accountId: cash, kind: 'expense', amountMinor: 50_000, date: '2026-06-11', description: 'Luz' })).value;
    expect((await m.restore()).warnings).toContainEqual({ code: 'possible_duplicate', transactionId: again.id, seq: again.seq });
  });

  it('el pago de una deuda que se saldó después: sí, y queda saldo a favor', async () => {
    const m = await made(via);
    const debt = await debtPaidBy(m);
    await m.void();
    await debts().addPayment(debt, { accountId: cash, amountMinor: 50_000 });
    await debts().settle(debt, 'paid');
    expect((await m.restore()).warnings).toContainEqual({ code: 'debt_overpaid', debtId: debt, balanceMinor: -50_000 });
    expect((await debts().get(debt)).settledAs).toBe('paid');
  });
});

describe('editar el monto', () => {
  it('conciliado o cerrado, no', async () => {
    const m = await made('movimiento', { date: '2026-05-10' });
    const s = await statementWith(m.id, 'done');
    expect(await codeOf(tx().update(m.id, { amountMinor: 1 }))).toBe('movement_reconciled');
    // Lo que no cambia lo que dice el banco, sí.
    await tx().update(m.id, { description: 'Pago de mayo' });
    await reopenStatement(s);
    await tx().update(m.id, { amountMinor: 40_000 });
    await close('2026-05-31');
    expect(await codeOf(tx().update(m.id, { amountMinor: 1 }))).toBe('period_closed');
    expect(await codeOf(tx().update(m.id, { description: 'x' }))).toBe('period_closed');
  });

  it('abono de deuda: el principal se recorta al monto y se dice el saldo; con intereses que caben, nada cambia', async () => {
    const m = await made('movimiento', { amountMinor: 50_000 });
    const debt = (await debts().create({ workspaceId: ws, side: 'owe', name: 'Banco', initial: { amountMinor: 100_000 } })).value.id;
    await debts().addPayment(debt, { transactionId: m.id, principalMinor: 40_000 });
    expect(codes(await tx().update(m.id, { amountMinor: 45_000 }))).toEqual([]);
    expect((await tx().update(m.id, { amountMinor: 25_000 })).warnings).toEqual([{ code: 'debt_balance', debtId: debt, name: 'Banco', balanceMinor: 75_000 }]);
    expect((await debts().get(debt)).balanceMinor).toBe(75_000);
  });

  it('rebajar el pago de una deuda pagada la reabre; el de una perdonada, no se puede', async () => {
    const m = await made('movimiento');
    const debt = await debtPaidBy(m);
    const invoice = await invoicePaidBy(m.id, 50_000);
    await debts().settle(debt, 'paid');
    expect((await tx().update(m.id, { amountMinor: 30_000 })).warnings).toEqual([
      { code: 'invoice_unpaid', invoiceId: invoice, number: 7 },
      { code: 'debt_reopened', debtId: debt, name: 'Cooperativa', balanceMinor: 20_000 },
    ]);
    await debts().settle(debt, 'forgiven');
    expect(await codeOf(tx().update(m.id, { amountMinor: 50_000 }))).toBe('debt_settled');
  });

  it('subir el pago de una deuda pagada no la reabre: queda saldo a favor', async () => {
    const m = await made('movimiento');
    const debt = await debtPaidBy(m);
    await debts().settle(debt, 'paid');
    expect((await tx().update(m.id, { amountMinor: 60_000 })).warnings).toEqual([{ code: 'debt_overpaid', debtId: debt, balanceMinor: -10_000 }]);
    expect((await debts().get(debt)).settledAs).toBe('paid');
  });

  it('impuestos que siguen la tasa: se calculan otra vez y siguen sumando el total', async () => {
    const vat = await seedTax();
    const m = await taxed(118_000, [{ taxId: vat, baseMinor: 100_000, amountMinor: 18_000 }]);
    await tx().update(m.id, { amountMinor: 59_001 });
    expect(await taxesOf(m.id)).toEqual([{ tax_id: vat, base_minor: 50_001, amount_minor: 9_000 }]);
    expect((await lastAction()).changes).toContainEqual(
      expect.objectContaining({ entityId: m.id, path: `tax:${vat}`, old: { baseMinor: 100_000, amountMinor: 18_000 }, new: { baseMinor: 50_001, amountMinor: 9_000 } }),
    );
  });

  it('impuestos escritos a mano: se quedan si caben; si no, se piden', async () => {
    const vat = await seedTax();
    const m = await taxed(118_000, [{ taxId: vat, baseMinor: 50_000, amountMinor: 8_000 }]);
    await tx().update(m.id, { amountMinor: 60_000 });
    expect(await taxesOf(m.id)).toEqual([{ tax_id: vat, base_minor: 50_000, amount_minor: 8_000 }]);
    expect(await detailsOf(tx().update(m.id, { amountMinor: 57_999 }))).toMatchObject({ code: 'tax_not_applicable', reason: 'over_amount' });
  });

  it('una parte de una compra dividida: solo desde «Dividir»', async () => {
    const [a, b] = [await made('movimiento', { amountMinor: 30_000 }), await made('movimiento', { amountMinor: 20_000 })];
    await split(a.id, b.id);
    expect(await detailsOf(tx().update(a.id, { amountMinor: 1 }))).toMatchObject({ code: 'split_mismatch', reason: 'part' });
    // Las notas son de cada parte; el concepto y el tipo, de la compra.
    await tx().update(a.id, { description: 'Arroz', notes: 'saco' });
    expect(await tx().get(b.id)).toMatchObject({ description: 'Arroz', notes: '' });
    const vat = await seedTax();
    await seal(b.id, [{ sql: 'INSERT INTO transaction_taxes VALUES (?, ?, ?, ?)', params: [b.id, vat, 16_949, 3_051] }]);
    expect(await detailsOf(tx().update(a.id, { kind: 'income' }))).toMatchObject({ code: 'tax_not_applicable', id: b.id });
  });
});

describe('editar la fecha', () => {
  it('ni salir de lo cerrado ni entrar, ni en una conciliación terminada', async () => {
    const m = await made('movimiento', { date: '2026-06-10' });
    await close('2026-05-31');
    expect(await codeOf(tx().update(m.id, { date: '2026-05-31' }))).toBe('period_closed');
    await statementWith(m.id, 'done');
    expect(await codeOf(tx().update(m.id, { date: '2026-06-11' }))).toBe('movement_reconciled');
  });

  it('abono de deuda y cumplimiento de fijo: cambia la fecha del abono; el vencimiento no', async () => {
    const debt = (await debts().create({ workspaceId: ws, side: 'owe', name: 'Banco', dueDate: '2026-07-01', initial: { amountMinor: 100_000, date: '2026-05-01' } })).value.id;
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 10_000, description: 'Cuota', debtId: debt, rule: { freq: 'month', startDate: '2026-06-12' } })).value.id;
    const { transaction } = (await h.cuadra.schedules.post(fixed, '2026-06-12')).value;
    await tx().update(transaction.id, { date: '2026-06-14' });
    expect(await debts().get(debt)).toMatchObject({ dueDate: '2026-07-01', lastEntryDate: '2026-06-14', balanceMinor: 90_000 });
    expect((await h.cuadra.schedules.get(fixed)).occurrences).toMatchObject([{ dueDate: '2026-06-12', date: '2026-06-14' }]);
  });

  it('una compra dividida se mueve entera, y basta una parte conciliada para que no', async () => {
    const [a, b] = [await made('movimiento', { amountMinor: 30_000 }), await made('movimiento', { amountMinor: 20_000 })];
    await split(a.id, b.id);
    await tx().update(a.id, { date: '2026-06-12', notes: 'solo esta' });
    expect(await tx().get(b.id)).toMatchObject({ date: '2026-06-12', notes: '' });
    await statementWith(b.id, 'done');
    expect(await detailsOf(tx().update(a.id, { date: '2026-06-13' }))).toMatchObject({ code: 'movement_reconciled', id: b.id });
  });
});

describe('cambiar entre entrada y salida', () => {
  it('con deuda, no: saldría de ella sin decirlo (H8)', async () => {
    const m = await made('movimiento');
    const debt = await debtPaidBy(m, 80_000);
    expect(await detailsOf(tx().update(m.id, { kind: 'income' }))).toMatchObject({ code: 'debt_side_mismatch', debtId: debt });
    expect((await debts().get(debt)).balanceMinor).toBe(30_000);
  });

  it('arreglar uno que ya estaba al revés, sí', async () => {
    const m = await made('movimiento');
    const debt = await debtPaidBy(m, 80_000);
    // Así lo dejaba la 0.1: la guarda no existía.
    await seal(m.id, [{ sql: "UPDATE transactions SET kind = 'income', direction = 'in' WHERE id = ?", params: [m.id] }]);
    expect((await tx().update(m.id, { kind: 'expense' })).warnings).toContainEqual({ code: 'debt_balance', debtId: debt, name: 'Cooperativa', balanceMinor: 30_000 });
  });

  it('con impuestos, no', async () => {
    const vat = await seedTax();
    const m = await taxed(118_000, [{ taxId: vat, baseMinor: 100_000, amountMinor: 18_000 }]);
    expect(await detailsOf(tx().update(m.id, { kind: 'income' }))).toMatchObject({ code: 'tax_not_applicable', reason: 'direction', taxIds: [vat] });
  });
});

describe('deudas: cerrar, reabrir y quitar líneas', () => {
  it('«pagada» con saldo pendiente no; perdonarla o abonar el resto, sí (H4)', async () => {
    const debt = await debtPaidBy(await made('movimiento'), 80_000);
    expect(await detailsOf(debts().settle(debt, 'paid'))).toEqual({ code: 'debt_has_balance', debtId: debt, balanceMinor: 30_000 });
    await debts().addPayment(debt, { accountId: cash, amountMinor: 30_000 });
    expect((await debts().settle(debt, 'paid')).value.debt).toMatchObject({ settledAs: 'paid', balanceMinor: 0 });
  });

  it('lo retenido al pagar no falta; un centavo más, sí', async () => {
    const isr = await seedTax('withholding', 1000);
    const m = await made('movimiento');
    const debt = await debtPaidBy(m, 55_000);
    await seal(m.id, [{ sql: 'INSERT INTO transaction_taxes VALUES (?, ?, ?, ?)', params: [m.id, isr, 49_990, 4_999] }]);
    expect(await codeOf(debts().settle(debt, 'paid'))).toBe('debt_has_balance');
    await seal(m.id, [{ sql: 'UPDATE transaction_taxes SET base_minor = ?, amount_minor = ? WHERE transaction_id = ?', params: [50_000, 5_000, m.id] }]);
    expect((await debts().settle(debt, 'paid')).value.debt).toMatchObject({ settledAs: 'paid', balanceMinor: 0 });
  });

  it('con saldo a favor sí se cierra como pagada', async () => {
    const debt = await debtPaidBy(await made('movimiento'), 40_000);
    expect((await debts().settle(debt, 'paid')).value.debt).toMatchObject({ settledAs: 'paid', balanceMinor: -10_000 });
  });

  it('con ese día ya cerrado no se reabre una perdonada ni una pagada de más; una pagada justa, sí', async () => {
    const [forgiven, over, paid] = [await debtPaidBy(await made('movimiento', { amountMinor: 10_000 }), 80_000), await debtPaidBy(await made('movimiento'), 40_000), await debtPaidBy(await made('movimiento'))];
    await debts().settle(forgiven, 'forgiven');
    await debts().settle(over, 'paid');
    await debts().settle(paid, 'paid');
    h.clock.advance(3 * 86_400_000);
    await close('2026-06-16');
    for (const id of [forgiven, over]) expect(await detailsOf(debts().reopen(id))).toMatchObject({ code: 'period_closed', date: '2026-06-15' });
    expect((await debts().reopen(paid)).value.debt.settledAt).toBeNull();
    await reopenPeriod();
    expect((await debts().reopen(forgiven)).value.debt.settledAt).toBeNull();
  });

  it('quitar una línea mira la fecha del movimiento, no la de cuando se enlazó (H9)', async () => {
    const moved = await made('movimiento', { date: '2026-05-10' });
    const debt = await debtPaidBy(moved, 200_000);
    const back = await made('movimiento', { date: '2026-06-10' });
    await debts().addPayment(debt, { transactionId: back.id });
    await tx().update(moved.id, { date: '2026-06-12' });
    await tx().update(back.id, { date: '2026-05-20' });
    await close('2026-05-31');
    const entry = async (id: Id) => (await debts().get(debt)).entries.find((e) => e.transactionId === id)!.id;
    expect(await detailsOf(debts().voidEntry(await entry(back.id)))).toMatchObject({ code: 'period_closed', date: '2026-05-20' });
    expect((await debts().voidEntry(await entry(moved.id))).value.balanceMinor).toBe(150_000);
  });
});

describe('motivo después de anular', () => {
  it('se escribe, se cambia y se quita; los dos lados de una transferencia llevan el mismo', async () => {
    const t = (await tx().createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 70_000, date: '2026-06-10', description: 'Depósito' })).value;
    expect(await codeOf(tx().setVoidReason(t.out.id, 'x'))).toBe('not_voided');
    await tx().void(t.out.id);
    expect((await tx().setVoidReason(t.in.id, ' Se anotó dos veces ')).value).toMatchObject({ id: t.in.id, voidReason: 'Se anotó dos veces', status: 'voided' });
    expect((await tx().get(t.out.id)).voidReason).toBe('Se anotó dos veces');
    expect(await lastAction()).toMatchObject({ action: 'edit', message: 'audit.tx.void_reason', params: { reason: 'Se anotó dos veces' } });
    const n = await countRows(h.driver, 'audit_log');
    await tx().setVoidReason(t.out.id, 'Se anotó dos veces');
    expect(await countRows(h.driver, 'audit_log')).toBe(n); // igual: no deja rastro de nada
    expect((await tx().setVoidReason(t.out.id, '  ')).value.voidReason).toBeNull();
    expect(await codeOf(tx().setVoidReason(t.out.id, 'x'.repeat(2_001)))).toBe('text_too_long');
  });

  it('no saca al movimiento de lo que se restaura con su lote; en lo cerrado, no se escribe', async () => {
    const m = await made('lote', { date: '2026-05-10' });
    await m.void();
    await tx().setVoidReason(m.id, 'Lote repetido');
    await close('2026-05-31');
    expect(await codeOf(tx().setVoidReason(m.id, 'otro'))).toBe('period_closed');
    await reopenPeriod();
    expect((await m.restore()).value).toEqual({ restoredCount: 2 });
  });

  it('una compra dividida anulada entera lleva un solo motivo', async () => {
    const [a, b] = [await made('movimiento', { amountMinor: 30_000 }), await made('movimiento', { amountMinor: 20_000 })];
    await split(a.id, b.id);
    await tx().void(a.id);
    await tx().setVoidReason(b.id, 'Devuelta');
    expect((await tx().get(a.id)).voidReason).toBe('Devuelta');
  });
});

describe('pasar a otra cuenta', () => {
  it('anula, anota igual en la otra y hereda valores, deuda, factura, fijo, impuestos, fotos, comprobante y preguntas', async () => {
    const field = await seedField(h, ws, { key: 'proveedor', type: 'list', role: 'contact', options: ['Ferretería'] });
    const debt = (await debts().create({ workspaceId: ws, side: 'owe', name: 'Ferretería', contactId: field.options['Ferretería']!, initial: { amountMinor: 200_000, date: '2026-05-01' } })).value.id;
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 118_000, description: 'Cuota', debtId: debt, rule: { freq: 'month', startDate: '2026-06-12' } })).value.id;
    const old = (await h.cuadra.schedules.post(fixed, '2026-06-12', { principalMinor: 100_000, notes: 'con recibo', values: { [field.id]: { type: 'list', optionId: field.options['Ferretería']! } } })).value.transaction;
    const vat = await seedTax();
    await seal(old.id, [{ sql: 'INSERT INTO transaction_taxes VALUES (?, ?, ?, ?)', params: [old.id, vat, 100_000, 18_000] }]);
    const invoice = await invoicePaidBy(old.id, 60_000);
    const photo = (name: string, last: number) => ({ name, bytes: new Uint8Array([0xff, 0xd8, 0xff, last]), width: 1, height: 1 });
    const [kept, wrong] = (await h.cuadra.attachments.add(old.id, [photo('recibo.jpg', 1), photo('mal.jpg', 2)])).value;
    await h.cuadra.attachments.remove(wrong!.id);
    await h.driver.run("INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, source, created_at, updated_at) VALUES ('ncf', ?, 'received', 'B0100000001', '2026-06-12', '2026-06', 'manual', ?, ?)", [ws, T, T]);
    await h.driver.run("INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) VALUES ('l', 'ncf', ?, ?)", [old.id, T]);
    await h.driver.run("INSERT INTO questions (id, workspace_id, text, asked_at) VALUES ('q', ?, '¿De qué fue?', ?)", [ws, T]);
    await h.driver.run("INSERT INTO question_items VALUES ('q', ?)", [old.id]);
    await deactivateOption(h, field.options['Ferretería']!); // lo que ya estaba puesto se copia aunque hoy no se pueda elegir
    const before = await countRows(h.driver, 'audit_log');

    const m = await tx().moveToAccount(old.id, bank);
    const now = m.value;
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect(now).toMatchObject({ accountId: bank, seq: 1, kind: 'expense', amountMinor: 118_000, date: '2026-06-12', description: 'Cuota', notes: 'con recibo', values: old.values, status: 'active' });
    expect(codes(m)).toEqual(['negative_balance']); // y no dice que se parece al que acaba de anular
    expect(await tx().get(old.id)).toMatchObject({ status: 'voided', voidReason: 'Pasó a «Banco»' });
    expect(await balanceOf(h.driver, cash)).toBe(1_000_000);
    expect(await debts().get(debt)).toMatchObject({ balanceMinor: 100_000, entries: expect.arrayContaining([expect.objectContaining({ transactionId: now.id, amountMinor: 100_000, interestMinor: 18_000, voided: false })]) });
    expect((await h.cuadra.schedules.get(fixed)).occurrences).toMatchObject([{ dueDate: '2026-06-12', transactionId: now.id, voided: false }]);
    const links = (await linksOf(h.driver, [now.id])).get(now.id)!;
    expect(links).toMatchObject({ debt: { debtId: debt, principalMinor: 100_000 }, schedule: { scheduleId: fixed }, invoices: [{ id: invoice, number: 7 }], taxes: [{ taxId: vat, baseMinor: 100_000, amountMinor: 18_000 }] });
    expect(await h.driver.all('SELECT name, sha256 FROM attachments WHERE transaction_id = ?', [now.id])).toEqual([{ name: 'recibo.jpg', sha256: kept!.sha256 }]);
    expect(await countRows(h.driver, 'voucher_links', 'transaction_id = ?', [now.id])).toBe(1);
    expect(await countRows(h.driver, 'question_items', 'transaction_id = ?', [now.id])).toBe(1);
    // Los dos historiales cuentan lo mismo: de dónde vino y a dónde fue.
    for (const id of [old.id, now.id]) expect((await tx().history(id))[0]).toMatchObject({ message: 'audit.tx.move', params: { from: 'Caja', to: 'Banco', seq: old.seq, toSeq: 1 } });
  });

  it('una deuda cerrada sigue cerrada: lo pagado no cambia', async () => {
    const m = await made('movimiento');
    const debt = await debtPaidBy(m, 80_000);
    await debts().settle(debt, 'forgiven');
    await tx().moveToAccount(m.id, bank);
    expect(await debts().get(debt)).toMatchObject({ settledAs: 'forgiven', balanceMinor: 30_000 });
  });

  it('una transferencia cambia solo el lado pedido', async () => {
    const third = await seedAccount(h, ws, { name: 'Ahorro' });
    const t = (await tx().createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 70_000, date: '2026-06-10', description: 'Depósito' })).value;
    const now = (await tx().moveToAccount(t.in.id, third)).value;
    expect(now).toMatchObject({ accountId: third, direction: 'in', counterpart: { accountId: cash } });
    expect([await balanceOf(h.driver, cash), await balanceOf(h.driver, bank), await balanceOf(h.driver, third)]).toEqual([930_000, 0, 70_000]);
    expect(await codeOf(tx().moveToAccount(now.id, cash))).toBe('transfer_same_account');
  });

  it('lo que no se puede: saldo inicial, anulado, cerrado, conciliado, parte de una compra, cuenta archivada o de otro espacio', async () => {
    const opening = (await h.driver.get<{ id: string }>("SELECT id FROM transactions WHERE kind = 'opening'"))!.id;
    expect(await codeOf(tx().moveToAccount(opening, bank))).toBe('account_change_forbidden');
    const m = await made('movimiento', { date: '2026-05-10' });
    expect((await tx().moveToAccount(m.id, cash)).auditActionId).toBeNull();
    expect(await codeOf(tx().moveToAccount(m.id, await seedAccount(h, ws, { archived: true })))).toBe('account_archived');
    expect(await codeOf(tx().moveToAccount(m.id, await seedAccount(h, await seedWorkspace(h))))).toBe('workspace_mismatch');
    const s = await statementWith(m.id, 'done');
    expect(await codeOf(tx().moveToAccount(m.id, bank))).toBe('movement_reconciled');
    await reopenStatement(s);
    await close('2026-05-31');
    expect(await codeOf(tx().moveToAccount(m.id, bank))).toBe('period_closed');
    await reopenPeriod();
    const b = await made('movimiento', { date: '2026-05-10', amountMinor: 1 });
    await split(m.id, b.id);
    expect(await detailsOf(tx().moveToAccount(m.id, bank))).toMatchObject({ code: 'split_mismatch', reason: 'part_account' });
    await m.void();
    expect(await codeOf(tx().moveToAccount(m.id, bank))).toBe('already_voided');
  });
});

describe('devolver uno que ya pasó a otra cuenta', () => {
  const move = async (id: Id, to: Id): Promise<Transaction> => (await tx().moveToAccount(id, to)).value;
  const bulk = (ids: Id[], change: { op: 'account'; accountId: Id } | { op: 'void' }) => h.cuadra.bulk.move({ workspaceId: ws, select: { ids }, change });
  const one = async (amountMinor: Minor = 50_000) => (await made('movimiento', { amountMinor })).id;
  /** El que se anuló al pasar y el que quedó en la otra cuenta, por su monto. */
  const pairOf = async (amountMinor: Minor) =>
    (await h.driver.all<{ id: string }>('SELECT id FROM transactions WHERE amount_minor = ? ORDER BY recorded_at, id', [amountMinor])).map((r) => r.id);

  it('se niega, dice cuál es el vivo y la ficha lo ofrece', async () => {
    const old = await one();
    const now = await move(old, bank);
    expect(await detailsOf(tx().restore(old))).toEqual({ code: 'movement_moved', id: old, transactionId: now.id, seq: now.seq, account: 'Banco', workspaceId: ws });
    expect(await statusOf(old)).toBe('voided');
    expect([await balanceOf(h.driver, cash), await balanceOf(h.driver, bank)]).toEqual([1_000_000, -50_000]);
    expect((await h.cuadra.relations.of({ type: 'movement', id: old })).locks).toEqual([{ op: 'restore', code: 'movement_moved', ref: { type: 'movement', id: now.id } }]);
  });

  it('con el que lo sustituyó anulado vuelve, con lo que pagaba y la fecha de su fijo', async () => {
    const old = await one();
    const debt = await debtPaidBy({ id: old } as Made, 80_000);
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 50_000, description: 'Luz', rule: { freq: 'month', startDate: '2026-06-10' } })).value.id;
    await insert('schedule_occurrences', { schedule_id: fixed, due_date: '2026-06-10', status: 'posted', transaction_id: old, resolved_at: T });
    const now = await move(old, bank);
    await tx().void(now.id, 'no era');
    expect(await debts().get(debt)).toMatchObject({ balanceMinor: 80_000 });

    const back = await tx().restore(old);
    expect(codes(back)).toContain('debt_balance');
    expect(await statusOf(old)).toBe('active');
    expect(await debts().get(debt)).toMatchObject({ balanceMinor: 30_000, entries: expect.arrayContaining([expect.objectContaining({ transactionId: old, amountMinor: 50_000, voided: false })]) });
    expect((await h.cuadra.schedules.get(fixed)).occurrences).toMatchObject([{ dueDate: '2026-06-10', transactionId: old, voided: false }]);
    // Y ahora el vivo es el primero.
    expect(await detailsOf(tx().restore(now.id))).toMatchObject({ code: 'movement_moved', transactionId: old, account: 'Caja' });
  });

  it('y deshacer el registro del fijo anula el que volvió, no el que ya no está', async () => {
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 50_000, description: 'Luz', rule: { freq: 'month', startDate: '2026-05-10' } })).value.id;
    const posted = await h.cuadra.schedules.post(fixed, '2026-05-10');
    const old = posted.value.transaction.id;
    const now = await move(old, bank);
    await tx().void(now.id, 'no era');
    await tx().restore(old);
    const undone = (await h.cuadra.schedules.undo(posted.auditActionId!)).value;
    expect(undone.failed).toEqual([]);
    expect(await statusOf(old)).toBe('voided');
    expect((await h.cuadra.schedules.get(fixed)).occurrences).toEqual([]);
  });

  it('en cadena, y de vuelta a su cuenta, siempre apunta al que cuenta', async () => {
    const third = await seedAccount(h, ws, { name: 'Ahorro' });
    const a = await one();
    const b = (await move(a, bank)).id;
    const c = (await move(b, third)).id;
    for (const id of [a, b]) expect(await detailsOf(tx().restore(id))).toMatchObject({ code: 'movement_moved', transactionId: c });
    const d = (await move(c, cash)).id;
    for (const id of [a, b, c]) expect(await detailsOf(tx().restore(id))).toMatchObject({ code: 'movement_moved', transactionId: d });
    await tx().void(d, 'error');
    await tx().restore(b);
    for (const id of [a, c, d]) expect(await detailsOf(tx().restore(id))).toMatchObject({ code: 'movement_moved', transactionId: b });
  });

  it('una transferencia: ninguno de los dos lados vuelve, y cada uno lleva al suyo', async () => {
    const third = await seedAccount(h, ws, { name: 'Ahorro' });
    const t = (await tx().createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 70_000, date: '2026-06-10', description: 'Depósito' })).value;
    const now = (await tx().moveToAccount(t.in.id, third)).value;
    expect(await detailsOf(tx().restore(t.in.id))).toMatchObject({ code: 'movement_moved', transactionId: now.id, account: 'Ahorro' });
    expect(await detailsOf(tx().restore(t.out.id))).toMatchObject({ code: 'movement_moved', transactionId: now.counterpart!.transactionId, account: 'Caja' });
    await tx().void(now.id, 'error');
    await tx().restore(t.out.id);
    expect([await balanceOf(h.driver, cash), await balanceOf(h.driver, bank), await balanceOf(h.driver, third)]).toEqual([930_000, 70_000, 0]);
  });

  it('pasado en bloque, y deshecho el bloque: igual', async () => {
    const [x, y] = [await one(11_000), await one(22_000)];
    const moved = await bulk([y, x], { op: 'account', accountId: bank });
    const [newX, newY] = [(await pairOf(11_000)).find((id) => id !== x)!, (await pairOf(22_000)).find((id) => id !== y)!];
    expect(await detailsOf(tx().restore(x))).toMatchObject({ code: 'movement_moved', transactionId: newX });
    expect(await detailsOf(tx().restore(y))).toMatchObject({ code: 'movement_moved', transactionId: newY });
    await h.cuadra.bulk.revert(moved.auditActionId!);
    const lastX = (await pairOf(11_000)).find((id) => id !== x && id !== newX)!;
    for (const id of [x, newX]) expect(await detailsOf(tx().restore(id))).toMatchObject({ code: 'movement_moved', transactionId: lastX, account: 'Caja' });
    expect([await balanceOf(h.driver, cash), await balanceOf(h.driver, bank)]).toEqual([967_000, 0]);
  });

  it('deshacer una anulación en bloque lo salta si mientras tanto volvió el primero', async () => {
    const old = await one();
    const now = await move(old, bank);
    const gone = await bulk([now.id], { op: 'void' });
    await tx().restore(old);
    const back = (await h.cuadra.bulk.revert(gone.auditActionId!)).value;
    expect(back).toMatchObject({ changed: 0, skipped: [{ reason: 'moved', ids: [now.id] }] });
    expect(await statusOf(now.id)).toBe('voided');
  });

  it('devolver su lote se niega entero si el que se pasó sigue vivo', async () => {
    const captured = await h.cuadra.batches.capture({ workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-10', controlTotalMinor: null, rows: [{ amount: 33_000, description: 'Uno' }, { amount: 44_000, description: 'Otro' }] });
    if (captured.status !== 'saved') throw new Error(captured.status);
    const [a] = await pairOf(33_000);
    const b = await move(a!, bank);
    await tx().void(b.id, 'error');
    await tx().restore(a!);
    await h.cuadra.batches.void(captured.batchId, 'error');
    await tx().restore(b.id);
    expect(await detailsOf(h.cuadra.batches.restore(captured.batchId))).toMatchObject({ code: 'movement_moved', id: a, transactionId: b.id });
    expect((await h.driver.all("SELECT 1 FROM transactions WHERE batch_id = ? AND status = 'active'", [captured.batchId]))).toEqual([]);
  });
});
