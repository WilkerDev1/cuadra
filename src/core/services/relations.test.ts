// Lo relacionado y lo que no se puede hacer. Cada bloqueo que se anuncia se prueba contra la operación de verdad: si la
// pantalla y el guardado dijeran cosas distintas, esta prueba falla.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, TEST_TODAY, type TestCuadra } from '../../test/harness';
import { seedInvoice } from '../../test/invoices';
import { addDays } from '../dates';
import { isDomainError } from '../errors';
import type { EntityRef, Field, Id, Minor, Mutation, Transaction } from '../types';
import { codeOf, seedAccount, seedField, seedWorkspace } from './movements.testkit';
import type { LockedOp, Related } from './relations';

const T = '2026-06-01T12:00:00.000Z';
let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
const tx = () => h.cuadra.transactions;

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

const of = (type: Exclude<EntityRef['type'], 'category'>, id: Id) => h.cuadra.relations.of({ type, id });
const brief = (list: Related[]) => list.map((r) => [r.role, r.ref.type, r.label, r.amountMinor]);
const spend = async (amountMinor: Minor = 50_000, date = '2026-06-10', description = 'Pago') =>
  (await tx().create({ accountId: cash, kind: 'expense', amountMinor, date, description })).value.id;
const owe = async (owed: Minor, extra: { contactId?: Id } = {}) =>
  (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { amountMinor: owed, date: '2026-05-01' }, ...extra })).value.id;
async function statement(ids: Id[], status: 'open' | 'done'): Promise<Id> {
  const { reconciliation } = h.cuadra;
  const { id } = (await reconciliation.start({ accountId: cash, throughDate: TEST_TODAY, closingMinor: 0 })).value.statement;
  const { reconciledMinor } = (await reconciliation.mark(id, ids)).value;
  if (status === 'done') {
    await reconciliation.update(id, { closingMinor: reconciledMinor });
    await reconciliation.finish(id);
  }
  return id;
}
const invoice = (data: Parameters<typeof seedInvoice>[2] = {}) => seedInvoice(h, ws, { number: 7, ...data });
const field = async (role: 'category' | 'contact'): Promise<Field> => (await h.cuadra.fields.list(ws)).find((f) => f.role === role)!;

/** Lo que dice la libreta al intentarlo. null: se pudo, y se deja como estaba. */
async function real(op: LockedOp, id: Id): Promise<string | null> {
  const before: Transaction = await tx().get(id);
  const ops: Record<LockedOp, [() => Promise<Mutation<Transaction>>, () => Promise<unknown>]> = {
    amount: [() => tx().update(id, { amountMinor: before.amountMinor + 1 }), () => tx().update(id, { amountMinor: before.amountMinor })],
    date: [() => tx().update(id, { date: addDays(before.date, 1) }), () => tx().update(id, { date: before.date })],
    kind: [() => tx().update(id, { kind: before.kind === 'expense' ? 'income' : 'expense' }), () => tx().update(id, { kind: before.kind as 'income' | 'expense' })],
    void: [() => tx().void(id), () => tx().restore(id)],
    restore: [() => tx().restore(id), () => tx().void(id)],
  };
  try {
    await ops[op][0]();
  } catch (e) {
    if (isDomainError(e)) return e.code;
    throw e;
  }
  await ops[op][1]();
  return null;
}
/** Los bloqueos anunciados, tras comprobar que son exactamente los de verdad. */
async function locks(id: Id) {
  const { locks: said } = await of('movement', id);
  const live = (await tx().get(id)).status === 'active';
  for (const op of live ? (['amount', 'date', 'kind', 'void'] as const) : (['restore'] as const)) {
    expect([op, said.find((l) => l.op === op)?.code ?? null]).toEqual([op, await real(op, id)]);
  }
  return said;
}

describe('un movimiento', () => {
  it('suelto no tiene nada alrededor y se le puede hacer todo', async () => {
    const id = await spend();
    expect(await of('movement', id)).toEqual({ related: [], locks: [] });
    expect(await locks(id)).toEqual([]);
    await tx().void(id);
    expect(await locks(id)).toEqual([]);
  });

  it('con deuda, fijo, factura, conciliación y lote: cada uno con su nombre, su monto y a dónde lleva', async () => {
    const debt = await owe(80_000);
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 50_000, description: 'Cuota', debtId: debt, rule: { freq: 'month', startDate: '2026-06-10' } })).value.id;
    const id = (await h.cuadra.schedules.post(fixed, '2026-06-10', { principalMinor: 30_000 })).value.transaction.id;
    const inv = await invoice();
    const entry = await h.driver.get<{ id: string }>('SELECT id FROM debt_entries WHERE transaction_id = ?', [id]);
    await h.driver.run('INSERT INTO invoice_payments (invoice_id, debt_entry_id, amount_minor, created_at) VALUES (?, ?, 20000, ?)', [inv, entry!.id, T]);
    const st = await statement([id], 'open');
    const { related } = await of('movement', id);
    expect(brief(related)).toEqual([
      ['pays', 'debt', 'Cooperativa', 30_000],
      ['pays', 'invoice', '', 20_000],
      ['posted_from', 'schedule', 'Cuota', 50_000],
      ['reconciled_in', 'statement', 'Caja', 0],
    ]);
    expect(related.map((r) => r.ref)).toEqual([{ type: 'debt', id: debt }, { type: 'invoice', id: inv }, { type: 'schedule', id: fixed, dueDate: '2026-06-10' }, { type: 'statement', id: st }]);
    expect(related[1]).toMatchObject({ number: 7, date: '2026-06-01', voided: false });
    // Darle la vuelta lo sacaría de la deuda; lo demás se puede.
    expect(await locks(id)).toEqual([{ op: 'kind', code: 'debt_side_mismatch', ref: { type: 'debt', id: debt } }]);
  });

  it('con comprobante, el mes en que se informa; sin él o anulado, nada', async () => {
    const id = await spend();
    const voucher = (await h.cuadra.vouchers.attach({ transactionId: id }, { number: 'B0100000007' })).value;
    expect((await of('movement', id)).related).toMatchObject([{ role: 'reported_in', ref: { type: 'tax_month', id: '2026-06' } }]);
    await h.cuadra.vouchers.update(voucher.id, { reportMonth: '2026-07' });
    expect((await of('movement', id)).related.map((r) => r.ref)).toEqual([{ type: 'tax_month', id: '2026-07' }]);
    await h.cuadra.vouchers.void(voucher.id, { reason: 'No era' });
    expect((await of('movement', id)).related).toEqual([]);
  });

  it('en una conciliación terminada: nada se mueve, y se dice cuál', async () => {
    const id = await spend();
    const ref: EntityRef = { type: 'statement', id: await statement([id], 'done') };
    expect(await locks(id)).toEqual((['amount', 'date', 'kind', 'void'] as const).map((op) => ({ op, code: 'movement_reconciled', ref })));
  });

  it('en un periodo cerrado manda el cierre, y lo anulado tampoco vuelve', async () => {
    const [id, gone] = [await spend(100, '2026-04-10'), await spend(200, '2026-04-11')];
    await tx().void(gone);
    const closing = (await h.cuadra.closings.close(ws, { throughDate: '2026-04-30' })).value.id;
    const ref: EntityRef = { type: 'closing', id: closing };
    expect(await locks(id)).toEqual((['amount', 'date', 'kind', 'void'] as const).map((op) => ({ op, code: 'period_closed', ref })));
    expect(await locks(gone)).toEqual([{ op: 'restore', code: 'period_closed', ref }]);
  });

  it('el abono de una deuda perdonada no se anula', async () => {
    const debt = await owe(80_000);
    const id = await spend();
    await h.cuadra.debts.addPayment(debt, { transactionId: id });
    await h.cuadra.debts.settle(debt, 'forgiven');
    expect((await locks(id)).find((l) => l.op === 'void')).toEqual({ op: 'void', code: 'debt_settled', ref: { type: 'debt', id: debt } });
  });

  it('una transferencia enseña el otro lado, y el bloqueo de un lado es el de los dos', async () => {
    const { out, in: into } = (await tx().createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 700, date: '2026-06-02', description: 'Retiro' })).value;
    expect(brief((await of('movement', out.id)).related)).toEqual([['other_side', 'movement', 'Caja', 700]]);
    await statement([into.id], 'done');
    expect((await locks(out.id)).map((l) => [l.op, l.code])).toEqual([['amount', 'movement_reconciled'], ['date', 'movement_reconciled'], ['kind', 'kind_change_forbidden'], ['void', 'movement_reconciled']]);
  });

  it('de una compra dividida salen las otras partes, sin la que se juntó, y una sola conciliación', async () => {
    const cat = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Uno', 'Dos', 'Tres'] });
    const part = (label: string, amountMinor: Minor) => ({ amountMinor, values: { [cat.id]: { type: 'list' as const, optionId: cat.options[label]! } } });
    const id = await spend(900, '2026-06-10', 'Compra');
    const all = (await tx().split(id, { parts: [part('Uno', 400), part('Dos', 300), part('Tres', 200)] })).value.parts;
    await statement(all.map((p) => p.id), 'open');
    const one = await of('movement', all[1]!.id);
    expect(brief(one.related)).toEqual([['reconciled_in', 'statement', 'Caja', 0], ['split_with', 'movement', 'Compra', 400], ['split_with', 'movement', 'Compra', 200]]);
    expect(await locks(all[1]!.id)).toEqual([{ op: 'amount', code: 'split_mismatch', ref: null }]);
    await tx().unsplit(all[0]!.id);
    expect(brief((await of('movement', id)).related)).toEqual([['reconciled_in', 'statement', 'Caja', 0]]);
    expect(await locks(all[1]!.id)).toEqual([{ op: 'restore', code: 'split_mismatch', ref: null }]);
  });

  it('el ajuste de un arqueo y el de un lote', async () => {
    const count = (await h.cuadra.cash.count({ accountId: cash, countedMinor: 999_000, adjustment: {} })).value;
    expect(brief((await of('movement', count.adjustmentTransactionId!)).related)).toEqual([['adjusts', 'count', 'Caja', 999_000]]);
    expect(brief((await of('count', count.id)).related)).toEqual([['belongs_to', 'account', 'Caja', null], ['adjusts', 'movement', expect.any(String), 1_000]]);
    const r = await h.cuadra.batches.capture({ workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-10', controlTotalMinor: null, rows: [{ amount: 100, description: 'Hielo' }] });
    if (r.status !== 'saved') throw new Error(r.status);
    const row = await h.driver.get<{ id: string }>('SELECT id FROM transactions WHERE batch_id = ?', [r.batchId]);
    expect((await of('movement', row!.id)).related).toMatchObject([{ role: 'in_batch', ref: { type: 'batch', id: r.batchId }, date: '2026-06-15' }]);
  });

  it('uno que no existe se dice', async () => {
    expect(await codeOf(of('movement', 'nada'))).toBe('not_found');
  });
});

describe('lo demás', () => {
  it('una deuda: su persona, sus plazos y sus abonos, también el anulado', async () => {
    const people = await seedField(h, ws, { key: 'persona', type: 'list', role: 'contact', options: ['Ana', 'Anita'] });
    const debt = await owe(80_000, { contactId: people.options['Anita']! });
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 1_000, description: 'Cuota', debtId: debt, rule: { freq: 'month', startDate: '2026-07-10' } })).value.id;
    const [a, b] = [await spend(100, '2026-06-01', 'Abono uno'), await spend(200, '2026-06-02', 'Abono dos')];
    for (const id of [a, b]) await h.cuadra.debts.addPayment(debt, { transactionId: id });
    await tx().void(a);
    await h.cuadra.fields.mergeOptions(people.options['Anita']!, people.options['Ana']!);
    const { related, locks: none } = await of('debt', debt);
    expect(brief(related)).toEqual([['belongs_to', 'contact', 'Ana', null], ['pays', 'schedule', 'Cuota', 1_000], ['pays', 'movement', 'Abono dos', 200], ['pays', 'movement', 'Abono uno', 100]]);
    expect(related.map((r) => r.voided)).toEqual([false, false, false, true]);
    expect(none).toEqual([]);
    // Se llega igual desde la persona que quedó y desde la que se juntó.
    for (const id of Object.values(people.options)) expect(brief((await of('contact', id)).related)).toEqual([['belongs_to', 'debt', 'Cooperativa', null]]);
    expect(brief((await of('schedule', fixed)).related)).toEqual([['pays', 'debt', 'Cooperativa', null]]);
    expect((await field('contact')).id).toBe(people.id);
  });

  it('una factura: de qué cotización salió, su nota de crédito y su deuda; y al revés', async () => {
    const quote = await invoice({ kind: 'quote', number: 1 });
    const inv = await invoice({ quote_id: quote });
    const note = await invoice({ kind: 'credit_note', number: 1, related_invoice_id: inv });
    expect((await of('invoice', inv)).related.map((r) => [r.role, (r.ref as { id: Id }).id])).toEqual([['converted_from', quote], ['adjusts', note]]);
    expect((await of('invoice', quote)).related.map((r) => [r.role, (r.ref as { id: Id }).id])).toEqual([['converted_from', inv]]);
    expect((await of('invoice', note)).related.map((r) => [r.role, (r.ref as { id: Id }).id])).toEqual([['adjusts', inv]]);
  });

  it('lo que dice un abono es lo que bajó la deuda, con lo retenido; un borrador tirado no sale', async () => {
    await h.cuadra.taxes.enable(ws);
    const isr = (await h.cuadra.taxes.list(ws, { includeInactive: true })).find((x) => x.key === 'ret_isr_10')!.id;
    const debt = await owe(10_000);
    const paid = (await h.cuadra.debts.addPayment(debt, { accountId: cash, amountMinor: 9_000, date: '2026-06-10', taxes: [{ taxId: isr }] })).value;
    expect(paid.debt.balanceMinor).toBe(0);
    expect(brief((await of('movement', paid.transaction!.id)).related)).toEqual([['pays', 'debt', 'Cooperativa', 10_000]]);
    expect(brief((await of('debt', debt)).related)).toEqual([['pays', 'movement', 'Cooperativa', 10_000]]);
    const people = await seedField(h, ws, { key: 'persona', type: 'list', role: 'contact', options: ['Ana'] });
    const draft = (await h.cuadra.invoices.create({ workspaceId: ws, contactId: people.options['Ana']!, lines: [{ description: 'Asesoría', unitPriceMinor: 100 }] })).value.id;
    expect((await of('contact', people.options['Ana']!)).related).toHaveLength(1);
    await h.cuadra.invoices.discard(draft);
    expect((await of('contact', people.options['Ana']!)).related).toEqual([]);
  });

  it('un fijo enseña lo que registró; lo que no tiene nada propio, vacío', async () => {
    const fixed = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 1_000, description: 'Luz', rule: { freq: 'month', startDate: '2026-05-10' } })).value.id;
    const id = (await h.cuadra.schedules.post(fixed, '2026-05-10')).value.transaction.id;
    expect((await of('schedule', fixed)).related).toMatchObject([{ role: 'posted_from', ref: { type: 'movement', id }, amountMinor: 1_000 }]);
    expect(await of('account', cash)).toEqual({ related: [], locks: [] });
    expect(await of('signal', 'x')).toEqual({ related: [], locks: [] });
  });
});
