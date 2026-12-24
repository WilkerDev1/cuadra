// Deudas: el saldo se suma siempre de sus líneas y sigue a los movimientos enlazados.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, TEST_TODAY, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { balanceOf, codeOf, countRows, seedAccount, seedField, seedWorkspace } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
const debts = () => h.cuadra.debts;

beforeEach(async () => {
  h = await createTestCuadra();
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' });
});
afterEach(() => h.driver.close());

const close = (through: string) =>
  h.driver.run("INSERT INTO period_closings (id, workspace_id, through_date, snapshot, closed_at) VALUES (?, ?, ?, '{}', ?)", [h.ids.next(), ws, through, '2026-06-01T00:00:00.000Z']);

describe('crear', () => {
  it('fiado: cargo sin movimiento; el dinero no se mueve', async () => {
    const d = await debts().create({ workspaceId: ws, side: 'owed', name: ' Doña Altagracia ', dueDate: '2026-07-01', initial: { amountMinor: 85_000, note: 'Compra del mes' } });
    expect(d.value).toMatchObject({ name: 'Doña Altagracia', chargedMinor: 85_000, paidMinor: 0, balanceMinor: 85_000, lastEntryDate: TEST_TODAY, scheduleIds: [], settledAt: null });
    expect(await balanceOf(h.driver, cash)).toBe(1_000_000);
    const [e] = await h.cuadra.audit.forEntity('debt', d.value.id);
    expect(e).toMatchObject({ action: 'create', message: 'audit.debt.create', params: { name: 'Doña Altagracia', side: 'owed', amountMinor: 85_000 } });
  });

  it('préstamo recibido: entra el dinero y nace la deuda, en un solo paso del historial', async () => {
    const before = await countRows(h.driver, 'audit_log');
    const d = await debts().create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { accountId: bank, amountMinor: 5_000_000, date: '2026-06-01' } });
    expect(d.value.balanceMinor).toBe(5_000_000);
    expect(await balanceOf(h.driver, bank)).toBe(5_000_000);
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    const detail = await debts().get(d.value.id);
    expect(detail.entries).toMatchObject([{ kind: 'charge', amountMinor: 5_000_000, balanceAfterMinor: 5_000_000, interestMinor: 0, movement: { kind: 'income', description: 'Cooperativa', accountId: bank, seq: 1 } }]);
    // El historial del movimiento cuenta de dónde salió.
    expect((await h.cuadra.transactions.history(detail.entries[0]!.transactionId!)).map((a) => a.message)).toEqual(['audit.debt.create']);
  });

  it('presté dinero: sale de la cuenta', async () => {
    await debts().create({ workspaceId: ws, side: 'owed', name: 'Primo José', initial: { accountId: cash, amountMinor: 200_000 } });
    expect(await balanceOf(h.driver, cash)).toBe(800_000);
  });

  it('rechaza lo que no vale sin dejar nada a medias', async () => {
    const create = (over: object) => codeOf(debts().create({ workspaceId: ws, side: 'owe', name: 'X', ...over }));
    expect(await create({ name: '  ' })).toBe('name_required');
    expect(await create({ name: 'x'.repeat(81) })).toBe('text_too_long');
    expect(await create({ dueDate: '2026-02-30' })).toBe('invalid_date');
    expect(await create({ side: 'otro' })).toBe('debt_side_mismatch');
    expect(await create({ initial: { amountMinor: 0 } })).toBe('invalid_amount');
    expect(await create({ initial: { amountMinor: 1.5 } })).toBe('invalid_amount');
    expect(await create({ initial: { amountMinor: 10, accountId: 'no-existe' } })).toBe('not_found');
    expect(await create({ initial: { amountMinor: 10, accountId: cash, principalMinor: 11 } })).toBe('invalid_amount');
    expect(await countRows(h.driver, 'debts')).toBe(0);
    expect(await countRows(h.driver, 'transactions')).toBe(1);
  });
});

describe('abonos', () => {
  let debt: Id;
  beforeEach(async () => {
    debt = (await debts().create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { amountMinor: 300_000, date: '2026-05-01' } })).value.id;
  });

  it('crea la salida y baja la deuda; solo la parte de capital si hay intereses', async () => {
    const a = await debts().addPayment(debt, { accountId: cash, amountMinor: 100_000, date: '2026-06-01' });
    expect(a.value).toMatchObject({ debt: { balanceMinor: 200_000, paidMinor: 100_000 }, entry: { amountMinor: 100_000, voided: false }, transaction: { kind: 'expense', amountMinor: 100_000 } });
    const b = await debts().addPayment(debt, { accountId: cash, amountMinor: 100_000, principalMinor: 80_000, date: '2026-06-10' });
    expect(b.value.debt.balanceMinor).toBe(120_000);
    expect(b.warnings.map((w) => w.code)).not.toContain('debt_overpaid');
    expect(await balanceOf(h.driver, cash)).toBe(800_000);
    const { entries } = await debts().get(debt);
    expect(entries.map((e) => [e.amountMinor, e.interestMinor, e.balanceAfterMinor])).toEqual([[300_000, 0, 300_000], [100_000, 0, 200_000], [80_000, 20_000, 120_000]]);
  });

  it('enlaza un movimiento ya anotado; una sola vez, activo y en el sentido correcto', async () => {
    const tx = h.cuadra.transactions;
    const out = (await tx.create({ accountId: cash, kind: 'expense', amountMinor: 50_000, date: '2026-06-02', description: 'Pago cooperativa' })).value.id;
    const inn = (await tx.create({ accountId: cash, kind: 'income', amountMinor: 50_000, date: '2026-06-02', description: 'Venta' })).value.id;
    const move = (await tx.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 1_000, date: '2026-06-02', description: 'Depósito' })).value.out.id;
    const m = await debts().addPayment(debt, { transactionId: out, principalMinor: 45_000 });
    expect(m.value).toMatchObject({ debt: { balanceMinor: 255_000 }, transaction: { id: out } });
    expect(await codeOf(debts().addPayment(debt, { transactionId: out }))).toBe('debt_transaction_linked');
    expect(await codeOf(debts().addPayment(debt, { transactionId: inn }))).toBe('debt_side_mismatch');
    expect(await codeOf(debts().addPayment(debt, { transactionId: move }))).toBe('debt_side_mismatch');
    await tx.void(inn);
    expect(await codeOf(debts().addPayment(debt, { transactionId: inn }))).toBe('already_voided');
    const other = await seedWorkspace(h);
    const foreign = (await tx.create({ accountId: await seedAccount(h, other), kind: 'expense', amountMinor: 5, date: '2026-06-02', description: 'X' })).value.id;
    expect(await codeOf(debts().addPayment(debt, { transactionId: foreign }))).toBe('workspace_mismatch');
    // Quitada la línea, el movimiento queda libre para enlazarlo otra vez.
    await debts().voidEntry(m.value.entry.id);
    expect((await debts().addPayment(debt, { transactionId: out })).value.debt.balanceMinor).toBe(250_000);
    expect(await balanceOf(h.driver, cash)).toBe(949_000);
  });

  it('un abono sin cuenta ni movimiento no existe', async () => {
    expect(await codeOf(debts().addPayment(debt, { amountMinor: 10 } as never))).toBe('not_found');
  });

  it('el saldo sigue al movimiento: anular, restaurar, rebajar y cambiar de fecha', async () => {
    const tx = h.cuadra.transactions;
    const p = await debts().addPayment(debt, { accountId: cash, amountMinor: 100_000, principalMinor: 80_000 });
    const id = p.value.transaction!.id;
    const balance = async () => (await debts().get(debt)).balanceMinor;
    await tx.void(id, 'Error');
    expect(await balance()).toBe(300_000);
    expect((await debts().get(debt)).entries.at(-1)).toMatchObject({ voided: true, balanceAfterMinor: 300_000 });
    await tx.restore(id);
    expect(await balance()).toBe(220_000);
    await tx.update(id, { amountMinor: 50_000 });
    expect(await balance()).toBe(250_000);
    await tx.update(id, { amountMinor: 100_000, date: '2026-06-03' });
    expect((await debts().get(debt)).lastEntryDate).toBe('2026-06-03');
    // Darle la vuelta lo sacaría de la deuda sin decirlo (movement-guard.test.ts).
    expect(await codeOf(tx.update(id, { kind: 'income' }))).toBe('debt_side_mismatch');
    expect(await balance()).toBe(220_000);
  });

  it('pagar de más avisa y no bloquea', async () => {
    const m = await debts().addPayment(debt, { accountId: cash, amountMinor: 310_000 });
    expect(m.value.debt.balanceMinor).toBe(-10_000);
    expect(m.warnings).toContainEqual({ code: 'debt_overpaid', debtId: debt, balanceMinor: -10_000 });
  });

  it('anular una línea no toca el movimiento; dos veces es un error', async () => {
    const p = await debts().addPayment(debt, { accountId: cash, amountMinor: 100_000 });
    const m = await debts().voidEntry(p.value.entry.id);
    expect(m.value.balanceMinor).toBe(300_000);
    expect(await balanceOf(h.driver, cash)).toBe(900_000);
    expect(await codeOf(debts().voidEntry(p.value.entry.id))).toBe('already_voided');
    expect(await codeOf(debts().voidEntry('nada'))).toBe('not_found');
  });

  it('periodo cerrado: ni cargos, ni abonos, ni enlaces, ni anulaciones', async () => {
    const old = (await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 700, date: '2026-05-10', description: 'Pago' })).value.id;
    const line = (await debts().get(debt)).entries[0]!;
    await close('2026-05-31');
    expect(await codeOf(debts().addCharge(debt, { amountMinor: 5, date: '2026-05-31' }))).toBe('period_closed');
    expect(await codeOf(debts().addPayment(debt, { accountId: cash, amountMinor: 5, date: '2026-05-31' }))).toBe('period_closed');
    expect(await codeOf(debts().addPayment(debt, { transactionId: old }))).toBe('period_closed');
    expect(await codeOf(debts().voidEntry(line.id))).toBe('period_closed');
    expect((await debts().addCharge(debt, { amountMinor: 5, date: '2026-06-01' })).value.debt.balanceMinor).toBe(300_005);
  });

  it('si falla a mitad se deshace todo: ni movimiento, ni número gastado, ni línea', async () => {
    await h.driver.exec("CREATE TEMP TRIGGER corte BEFORE INSERT ON debt_entries BEGIN SELECT RAISE(ABORT, 'corte'); END");
    await expect(debts().addPayment(debt, { accountId: cash, amountMinor: 100 })).rejects.toThrow();
    await h.driver.exec('DROP TRIGGER corte');
    expect(await balanceOf(h.driver, cash)).toBe(1_000_000);
    const ok = await debts().addPayment(debt, { accountId: cash, amountMinor: 100 });
    expect(ok.value.transaction!.seq).toBe(2);
  });
});

describe('cerrar y reabrir', () => {
  it('saldar o perdonar cierra; hasta reabrir no admite líneas', async () => {
    const id = (await debts().create({ workspaceId: ws, side: 'owed', name: 'Cliente', initial: { amountMinor: 1_000 } })).value.id;
    expect(await codeOf(debts().reopen(id))).toBe('debt_not_settled');
    const s = await debts().settle(id, 'forgiven');
    expect(s.value).toMatchObject({ debt: { settledAs: 'forgiven', balanceMinor: 1_000 }, endedScheduleIds: [] });
    expect(await codeOf(debts().settle(id, 'paid'))).toBe('debt_settled');
    expect(await codeOf(debts().addCharge(id, { amountMinor: 5 }))).toBe('debt_settled');
    expect(await codeOf(debts().voidEntry((await debts().get(id)).entries[0]!.id))).toBe('debt_settled');
    expect(await debts().list(ws)).toEqual([]);
    expect(await debts().list(ws, { includeSettled: true })).toHaveLength(1);
    expect((await debts().reopen(id)).value.debt).toMatchObject({ settledAt: null, settledAs: null });
    expect((await h.cuadra.audit.forEntity('debt', id)).map((e) => e.message)).toEqual(['audit.debt.reopen', 'audit.debt.forgiven', 'audit.debt.create']);
  });

  it('lista por vencimiento y por lado; editar deja el cambio en el historial', async () => {
    const mk = (side: 'owe' | 'owed', name: string, dueDate: string | null) => debts().create({ workspaceId: ws, side, name, dueDate });
    await mk('owe', 'Sin fecha', null);
    await mk('owe', 'Julio', '2026-07-01');
    const june = (await mk('owed', 'Junio', '2026-06-20')).value.id;
    expect((await debts().list(ws)).map((d) => d.name)).toEqual(['Junio', 'Julio', 'Sin fecha']);
    expect((await debts().list(ws, { side: 'owe' })).map((d) => d.name)).toEqual(['Julio', 'Sin fecha']);
    const u = await debts().update(june, { name: 'Junio 2', dueDate: null });
    expect(u.value).toMatchObject({ name: 'Junio 2', dueDate: null });
    expect((await h.cuadra.audit.forEntity('debt', june))[0]!.changes).toEqual([
      { entityId: june, path: 'name', old: 'Junio', new: 'Junio 2' },
      { entityId: june, path: 'due_date', old: '2026-06-20', new: null },
    ]);
    expect((await debts().update(june, { name: 'Junio 2' })).auditActionId).toBeNull();
  });
});

describe('con contacto', () => {
  let ana: Id;
  let sales: Id;
  let contactField: Id;
  beforeEach(async () => {
    const contact = await seedField(h, ws, { key: 'contacto', type: 'list', role: 'contact', options: ['Doña Ana', 'Luis'] });
    const category = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Ventas'] });
    contactField = contact.id;
    ana = contact.options['Doña Ana']!;
    sales = category.options['Ventas']!;
  });

  it('toma el nombre del contacto, y sus movimientos llevan a la persona', async () => {
    const d = (await debts().create({ workspaceId: ws, side: 'owed', contactId: ana, initial: { amountMinor: 5_000, categoryOptionId: sales } })).value;
    expect(d).toMatchObject({ name: 'Doña Ana', contactId: ana, balanceMinor: 5_000 });
    const paid = (await debts().addPayment(d.id, { accountId: cash, amountMinor: 2_000 })).value;
    expect(await h.driver.all('SELECT field_id, value_option_id FROM transaction_field_values WHERE transaction_id = ?', [paid.transaction!.id])).toEqual([
      { field_id: contactField, value_option_id: ana },
    ]);
    expect((await debts().get(d.id)).entries.map((e) => e.categoryOptionId)).toEqual([sales, null]);
  });

  it('solo admite un contacto activo del espacio y una categoría de verdad', async () => {
    const create = (over: object) => codeOf(debts().create({ workspaceId: ws, side: 'owed', name: 'X', ...over }));
    expect(await create({ contactId: sales })).toBe('not_found');
    expect(await create({ initial: { amountMinor: 1, categoryOptionId: ana } })).toBe('not_found');
    expect(await codeOf(debts().create({ workspaceId: ws, side: 'owed' }))).toBe('name_required');
    const d = (await debts().create({ workspaceId: ws, side: 'owed', name: 'X' })).value;
    expect((await debts().update(d.id, { contactId: ana })).value.contactId).toBe(ana);
    await h.driver.run("UPDATE field_options SET deactivated_at = '2026-06-01T00:00:00.000Z' WHERE id = ?", [ana]);
    expect(await create({ contactId: ana })).toBe('option_inactive');
    // La deuda sigue siendo suya: se renombra y se cobra igual.
    expect((await debts().update(d.id, { name: 'Ana' })).value).toMatchObject({ name: 'Ana', contactId: ana });
    await debts().addCharge(d.id, { amountMinor: 100 });
    expect((await debts().addPayment(d.id, { accountId: cash, amountMinor: 100 })).value.debt.balanceMinor).toBe(0);
  });
});

describe('cuánto falta para llegar a cero', () => {
  const outlook = () => debts().outlook(ws);
  const quota = (debtId: Id, over: object = {}) =>
    h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 100_000, description: 'Cuota', mode: 'confirm', debtId, rule: { freq: 'month', startDate: '2026-04-10' }, ...over });
  const loan = async (over: object = {}) => (await debts().create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { accountId: bank, amountMinor: 1_000_000, date: '2026-04-01' }, ...over })).value.id;

  it('con la cuota apartada en su interés, la fecha sale de lo que de verdad baja', async () => {
    const id = await loan();
    const s = (await quota(id)).value.id;
    expect((await outlook()).plans[0]).toMatchObject({ done: 0, end: null, why: 'unpaid', next: '2026-04-10' });
    await h.cuadra.schedules.post(s, '2026-04-10', { principalMinor: 80_000 });
    await h.cuadra.schedules.post(s, '2026-05-10', { principalMinor: 80_000 });
    const [p] = (await outlook()).plans;
    // Quedan 8,400 a 800 cada una: 11 desde la de junio, que ya pasó.
    expect(p).toMatchObject({ debtId: id, scheduleId: s, startDate: '2026-04-01', done: 2, total: 13, quotaMinor: 100_000, interestMinor: 20_000, balanceMinor: 840_000, next: '2026-06-10', late: 1, end: '2027-04-10' });
    expect((await outlook()).owe).toMatchObject({ pendingMinor: 840_000, plannedMinor: 840_000, looseMinor: 0, until: '2027-04-10' });
  });

  it('un abono suelto baja lo que falta sin contar como cuota, y la cuota anotada a mano sí cuenta', async () => {
    const id = await loan();
    await quota(id, { rule: { freq: 'month', startDate: '2026-07-10' } });
    await debts().addPayment(id, { accountId: bank, amountMinor: 100_000, principalMinor: 90_000 });
    await debts().addPayment(id, { accountId: bank, amountMinor: 250_000 });
    expect((await outlook()).plans[0]).toMatchObject({ done: 1, interestMinor: 10_000, balanceMinor: 660_000, total: 9, end: '2027-02-10' });
  });

  it('una fecha saltada corre las demás y con las acordadas justas ya no alcanza', async () => {
    const id = await loan();
    const s = (await quota(id, { rule: { freq: 'month', startDate: '2026-07-10', maxTimes: 10 } })).value.id;
    expect((await outlook()).plans[0]).toMatchObject({ total: 10, end: '2027-04-10', interestMinor: 0 });
    await h.cuadra.schedules.skip(s, '2026-07-10');
    expect((await outlook()).plans[0]).toMatchObject({ end: null, why: 'short', shortMinor: 100_000, next: '2026-08-10' });
  });

  it('en pausa no hay fecha; terminado el fijo, vuelve a ser una suelta', async () => {
    const id = await loan();
    const s = (await quota(id, { rule: { freq: 'month', startDate: '2026-07-10', maxTimes: 10 } })).value.id;
    await h.cuadra.schedules.pause(s);
    expect((await outlook()).plans[0]).toMatchObject({ end: null, why: 'paused', next: null });
    await h.cuadra.schedules.end(s);
    expect(await outlook()).toMatchObject({ plans: [], owe: { looseMinor: 1_000_000, plannedMinor: 0, until: null } });
  });

  it('las cerradas y las que quedaron en cero solo cuentan en lo que eran', async () => {
    const id = await loan();
    await quota(id);
    await debts().addPayment(id, { accountId: bank, amountMinor: 1_000_000 });
    expect(await outlook()).toMatchObject({ plans: [], owe: { pendingMinor: 0, chargedMinor: 1_000_000, paidMinor: 1_000_000 } });
    await debts().create({ workspaceId: ws, side: 'owed', name: 'Ana', dueDate: '2026-06-01', initial: { amountMinor: 5_000 } });
    expect((await outlook()).owed).toEqual({ pendingMinor: 5_000, plannedMinor: 0, looseMinor: 5_000, overdueMinor: 5_000, until: null, chargedMinor: 5_000, paidMinor: 0 });
  });
});

describe('comprobante repetido en una compra a crédito', () => {
  const NCF = 'B0100000009';
  async function setup() {
    const who = await seedField(h, ws, { key: 'contact', type: 'list', role: 'contact', options: ['Almacén', 'Ferretería'] });
    const ncf = await seedField(h, ws, { key: 'ncf', type: 'text', role: 'reference' });
    const buy = (contactId: Id, voucher: string) => debts().chargeContact({ workspaceId: ws, side: 'owe', contactId, amountMinor: 5_000, voucher });
    const cashBuy = async (contactId: Id, voucher: string) =>
      (await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 5_000, date: TEST_TODAY, description: 'Compra', values: { [who.id]: { type: 'list', optionId: contactId }, [ncf.id]: { type: 'text', value: voucher } } })).value;
    return { supplier: who.options['Almacén']!, other: who.options['Ferretería']!, reference: ncf.id, buy, cashBuy };
  }
  const repeats = (r: { warnings: ReadonlyArray<{ code: string }> }) => r.warnings.filter((w) => w.code === 'voucher_repeated');

  it('avisa si ya está en un gasto al contado de la misma persona, y no si es de otra', async () => {
    const { supplier, other, buy, cashBuy } = await setup();
    const paid = await cashBuy(supplier, NCF);
    expect(repeats(await buy(supplier, NCF))).toEqual([{ code: 'voucher_repeated', transactionId: paid.id, seq: paid.seq }]);
    expect(repeats(await buy(other, NCF))).toEqual([]);
    expect(repeats(await buy(supplier, 'B0100000010'))).toEqual([]);
  });

  it('y si ya está en otra compra a crédito suya, aunque sea en la misma libreta', async () => {
    const { supplier, buy } = await setup();
    const first = await buy(supplier, NCF);
    expect(repeats(first)).toEqual([]);
    expect(repeats(await buy(supplier, NCF))).toEqual([{ code: 'voucher_repeated', transactionId: null, seq: null }]);
  });

  it('también al ponérselo después, como desde Impuestos', async () => {
    const { supplier, cashBuy } = await setup();
    const paid = await cashBuy(supplier, NCF);
    const { entry } = (await debts().chargeContact({ workspaceId: ws, side: 'owe', contactId: supplier, amountMinor: 5_000 })).value;
    expect(repeats(await h.cuadra.vouchers.attach({ debtEntryId: entry.id }, { number: NCF }))).toEqual([{ code: 'voucher_repeated', transactionId: paid.id, seq: paid.seq }]);
  });

  it('el abono que citó ese número no es otra compra', async () => {
    const { supplier, reference, buy } = await setup();
    const { debt } = (await buy(supplier, NCF)).value;
    await debts().addPayment(debt.id, { accountId: cash, amountMinor: 5_000, values: { [reference]: { type: 'text', value: NCF } } });
    const again = await buy(supplier, 'B0100000011');
    expect(repeats(again)).toEqual([]);
    expect(repeats(await buy(supplier, NCF))).toHaveLength(1);
  });
});
