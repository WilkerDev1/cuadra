// Hechos: solo al cruzar el umbral, tras el COMMIT y sin una lectura de más.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../test/harness';
import type { ChangeEvent } from './events';
import { batchBalanced, debtCleared, goalReached, invoicePaid, statementBalanced } from './facts';
import { seedAccount, seedWorkspace } from './services/movements.testkit';
import type { Id } from './types';

describe('umbrales', () => {
  it('se cruzan una vez: ni antes, ni por estar ya cruzados', () => {
    const debt = { id: 'd', name: 'Coop', side: 'owe' as const, settledAt: null };
    const at = (balanceMinor: number, paidMinor: number) => ({ balanceMinor, paidMinor });
    expect(debtCleared(debt, at(10, 0), at(0, 10))).toEqual({ fact: 'debt_cleared', debtId: 'd', name: 'Coop', side: 'owe' });
    expect(debtCleared(debt, at(10, 0), at(-5, 15))).not.toBeNull();
    expect(debtCleared(debt, at(10, 0), at(1, 9))).toBeNull();
    expect(debtCleared(debt, at(0, 10), at(-5, 15))).toBeNull();
    expect(debtCleared(debt, at(10, 0), at(0, 0))).toBeNull(); // se anuló el cargo
    expect(debtCleared({ ...debt, settledAt: 'x' }, at(10, 0), at(0, 10))).toBeNull();

    expect(invoicePaid({ id: 'i', number: 7 }, 5, 0)).toEqual({ fact: 'invoice_paid', invoiceId: 'i', number: 7 });
    expect(invoicePaid({ id: 'i', number: 7 }, 5, 1)).toBeNull();
    expect(invoicePaid({ id: 'i', number: 7 }, 0, 0)).toBeNull();
    expect(invoicePaid({ id: 'i', number: null }, 5, 0)).toBeNull();

    const gap = (differenceMinor: number, pendingLines = 0) => ({ differenceMinor, pendingLines });
    const bank = { id: 's', accountId: 'a' };
    const balanced = { fact: 'statement_balanced', statementId: 's', accountId: 'a' };
    expect(statementBalanced(bank, gap(-3), gap(0))).toEqual(balanced);
    expect(statementBalanced(bank, gap(0, 2), gap(0))).toEqual(balanced);
    expect(statementBalanced(bank, gap(0), gap(0))).toBeNull();
    expect(statementBalanced(bank, gap(3), gap(1))).toBeNull();
    expect(statementBalanced(bank, gap(-3, 2), gap(0, 1))).toBeNull();

    const goal = { id: 'g', name: 'Viaje', targetMinor: 100 };
    expect(goalReached(goal, 90, 100)).toEqual({ fact: 'goal_reached', goalId: 'g', name: 'Viaje' });
    expect(goalReached(goal, 100, 120)).toBeNull();
    expect(goalReached(goal, 10, 99)).toBeNull();
    expect(goalReached({ ...goal, targetMinor: null }, 0, 120)).toBeNull();

    expect(batchBalanced('b', 100, 100)).toEqual({ fact: 'batch_balanced', batchId: 'b' });
    expect(batchBalanced('b', 100, null)).toBeNull();
    expect(batchBalanced('b', 100, 99)).toBeNull();
  });
});

describe('en los servicios', () => {
  let h: TestCuadra;
  let ws: Id;
  let cash: Id;
  let debt: Id;
  let events: ChangeEvent[];
  const last = () => events.at(-1)!;
  const cleared = () => [{ fact: 'debt_cleared', debtId: debt, name: 'Coop', side: 'owe' }];

  beforeEach(async () => {
    h = await createTestCuadra(); // 2026-06-15
    ws = await seedWorkspace(h);
    cash = await seedAccount(h, ws);
    debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', initial: { amountMinor: 1_000, date: '2026-04-01' } })).value.id;
    events = [];
    h.cuadra.subscribe((e) => events.push(e));
  });
  afterEach(() => h.driver.close());

  it('el evento trae la acción que se guardó', async () => {
    const m = await h.cuadra.debts.addPayment(debt, { accountId: cash, amountMinor: 400 });
    expect(last()).toMatchObject({
      reason: 'debts.addPayment', facts: [],
      action: { id: m.auditActionId, action: 'create', entityType: 'debt', entityId: debt, params: { name: 'Coop', amountMinor: 400 } },
    });
  });

  it('una deuda se paga al abonar, una vez; pagar de más o borrar un cargo no lo repite', async () => {
    const pay = (amountMinor: number) => h.cuadra.debts.addPayment(debt, { accountId: cash, amountMinor });
    await pay(400);
    expect(last().facts).toEqual([]);
    await pay(600);
    expect(last().facts).toEqual(cleared());
    await pay(1);
    expect(last().facts).toEqual([]);
    const extra = await h.cuadra.debts.addCharge(debt, { amountMinor: 500, date: '2026-06-01' });
    await h.cuadra.debts.voidEntry(extra.value.entry.id);
    expect(last().facts).toEqual([]);
  });

  it('también al registrar o enlazar su fijo', async () => {
    const id = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 500, description: 'Cuota', debtId: debt, rule: { freq: 'month', startDate: '2026-05-10' } })).value.id;
    await h.cuadra.schedules.postMany(ws, [{ scheduleId: id, dueDate: '2026-05-10' }, { scheduleId: id, dueDate: '2026-06-10' }]);
    expect(last()).toMatchObject({ reason: 'schedules.postMany', facts: cleared() });
    await h.cuadra.debts.addCharge(debt, { amountMinor: 500, date: '2026-06-01' });
    const t = await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 500, date: '2026-07-10', description: 'Cuota' });
    await h.cuadra.schedules.link(id, '2026-07-10', t.value.id);
    expect(last()).toMatchObject({ reason: 'schedules.link', facts: cleared() });
  });

  it('y al corregir o restaurar un pago; al anularlo, no', async () => {
    const paid = (await h.cuadra.debts.addPayment(debt, { accountId: cash, amountMinor: 900 })).value.transaction!.id;
    await h.cuadra.transactions.update(paid, { amountMinor: 1_000 });
    expect(last().facts).toEqual(cleared());
    await h.cuadra.transactions.void(paid);
    expect(last().facts).toEqual([]);
    await h.cuadra.transactions.restore(paid);
    expect(last().facts).toEqual(cleared());
    await h.cuadra.transactions.update(paid, { description: 'Otro texto' });
    expect(last().facts).toEqual([]);
  });

  it('un lote con total de control que cuadra', async () => {
    const capture = (controlTotalMinor: number | null, acceptControlMismatch = false) =>
      h.cuadra.batches.capture({ workspaceId: ws, accountId: cash, kind: 'income', date: '2026-06-15', rows: [{ amount: 100, description: 'A' }, { amount: 50, description: 'B' }], controlTotalMinor, acceptControlMismatch });
    const saved = await capture(150);
    expect(last().facts).toEqual([{ fact: 'batch_balanced', batchId: saved.status === 'saved' && saved.batchId }]);
    await capture(null);
    expect(last().facts).toEqual([]);
    await capture(149, true);
    expect(last().facts).toEqual([]);
    const n = events.length;
    await capture(149);
    expect(events).toHaveLength(n); // no se guardó nada
  });
});
