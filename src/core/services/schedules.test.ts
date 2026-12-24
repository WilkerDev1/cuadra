// Fijos: registrar una vez cada fecha, pase lo que pase (dos pestañas, un corte, un periodo cerrado).
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { openNodeDriver } from '../../data/node/nodeDriver';
import { migrate } from '../../data/migrate';
import { createTestCuadra, FixedClock, SeqIdGen, TEST_NOW, type TestCuadra } from '../../test/harness';
import { createCuadra } from '../index';
import type { CreateScheduleInput, ScheduleRuleInput } from './schedules';
import type { Id, IsoDate } from '../types';
import { archiveAccount, balanceOf, codeOf, countRows, deactivateField, deactivateOption, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let category: SeededField;
const S = () => h.cuadra.schedules;

beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15, lunes
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  category = await seedField(h, ws, { key: 'categoria', type: 'list', options: ['Alquiler', 'Luz'] });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 10_000_000, direction: 'in', date: '2026-01-01' });
});
afterEach(() => h.driver.close());

const monthly = (startDate: IsoDate, over: Partial<ScheduleRuleInput> = {}): ScheduleRuleInput => ({ freq: 'month', startDate, ...over });
async function make(over: Partial<CreateScheduleInput> = {}): Promise<Id> {
  const m = await S().create({
    workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 1_800_000, description: 'Alquiler del local', rule: monthly('2026-06-01'), ...over,
  });
  return m.value.id;
}
const close = (through: string) =>
  h.driver.run("INSERT INTO period_closings (id, workspace_id, through_date, snapshot, closed_at) VALUES (?, ?, ?, '{}', ?)", [h.ids.next(), ws, through, '2026-06-01T00:00:00.000Z']);
const agenda = (from: IsoDate, to: IsoDate) => S().agenda(ws, { from, to });
const brief = (items: Awaited<ReturnType<typeof agenda>>) => items.map((i) => [i.dueDate, i.state, i.reason]);

describe('crear', () => {
  it('normaliza la regla y la describe en el historial', async () => {
    const m = await S().create({
      workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 1_800_000, description: '  Alquiler  ', notes: ' n ', values: { [category.id]: { type: 'list', optionId: category.options['Alquiler']! } }, rule: monthly('2026-06-30'),
    });
    expect(m.value).toMatchObject({
      description: 'Alquiler', notes: 'n', mode: 'confirm', status: 'active', overdueCount: 0, monthlyMinor: 1_800_000, yearlyMinor: 21_600_000, issue: null,
      rule: { freq: 'month', every: 1, days: [30], weekend: 'keep', startDate: '2026-06-30', endDate: null, maxTimes: null },
      next: { dueDate: '2026-06-30', date: '2026-06-30' },
      values: { [category.id]: { type: 'list', optionId: category.options['Alquiler'] } },
    });
    const [e] = await h.cuadra.audit.forEntity('schedule', m.value.id);
    expect(e).toMatchObject({ action: 'create', message: 'audit.schedule.create', accountId: cash, params: { description: 'Alquiler', amountMinor: 1_800_000 } });
    expect(await S().list(ws)).toEqual([m.value]);
  });

  it('un monto estimado siempre se confirma', async () => {
    const m = await S().create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 300_000, amountIsEstimate: true, mode: 'auto', description: 'Luz', rule: monthly('2026-06-20') });
    expect(m.value).toMatchObject({ mode: 'confirm', amountIsEstimate: true });
  });

  it('rechaza lo que no vale con un código claro y sin guardar nada', async () => {
    const other = await seedWorkspace(h);
    const foreign = await seedAccount(h, other);
    const archived = await seedAccount(h, ws, { archived: true });
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', initial: { amountMinor: 100 } })).value.id;
    const foreignDebt = (await h.cuadra.debts.create({ workspaceId: other, side: 'owe', name: 'Coop' })).value.id;
    const c = (over: Partial<CreateScheduleInput>) => codeOf(make(over));
    expect(await c({ amountMinor: 0 })).toBe('invalid_amount');
    expect(await c({ amountMinor: 10.5 })).toBe('invalid_amount');
    expect(await c({ description: '  ' })).toBe('description_required');
    expect(await c({ description: 'x'.repeat(201) })).toBe('text_too_long');
    expect(await c({ accountId: foreign })).toBe('workspace_mismatch');
    expect(await c({ accountId: archived })).toBe('account_archived');
    expect(await c({ accountId: 'nada' })).toBe('not_found');
    expect(await c({ kind: 'transfer' })).toBe('transfer_requires_both_sides');
    expect(await c({ kind: 'transfer', toAccountId: cash })).toBe('transfer_same_account');
    expect(await c({ kind: 'transfer', toAccountId: bank, debtId: debt })).toBe('debt_side_mismatch');
    expect(await c({ kind: 'income', debtId: debt })).toBe('debt_side_mismatch');
    expect(await c({ debtId: foreignDebt })).toBe('workspace_mismatch');
    expect(await c({ rule: monthly('2026-02-30') })).toBe('invalid_date');
    expect(await c({ rule: monthly('2026-06-01', { days: [40] }) })).toBe('schedule_invalid');
    expect(await c({ rule: monthly('2026-06-01', { endDate: '2026-05-01' }) })).toBe('schedule_invalid');
    expect(await c({ rule: { freq: 'day', startDate: '1026-06-01' } })).toBe('schedule_invalid');
    await h.cuadra.debts.settle(debt, 'forgiven');
    expect(await c({ debtId: debt })).toBe('debt_settled');
    expect(await countRows(h.driver, 'schedules')).toBe(0);
  });
});

describe('registrar una fecha', () => {
  it('anota el movimiento con todo lo del fijo y en una sola acción', async () => {
    const id = await make({ values: { [category.id]: { type: 'list', optionId: category.options['Alquiler']! } }, notes: 'Local 2' });
    const before = await countRows(h.driver, 'audit_log');
    const m = await S().post(id, '2026-06-01');
    expect(m.value).toMatchObject({
      scheduleId: id, dueDate: '2026-06-01',
      transaction: { kind: 'expense', direction: 'out', accountId: cash, amountMinor: 1_800_000, date: '2026-06-01', description: 'Alquiler del local', notes: 'Local 2', seq: 2, values: { [category.id]: { optionId: category.options['Alquiler'] } } },
    });
    expect(await balanceOf(h.driver, cash)).toBe(8_200_000);
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    const history = await h.cuadra.transactions.history(m.value.transaction.id);
    expect(history).toMatchObject([{ action: 'post', message: 'audit.schedule.post', entityType: 'schedule', params: { seq: 2, dueDate: '2026-06-01' } }]);
    expect((await h.cuadra.queries.listTransactions(ws, { filter: { text: 'alquiler' } })).items).toHaveLength(1);
    const detail = await S().get(id);
    expect(detail).toMatchObject({ overdueCount: 0, next: { dueDate: '2026-07-01' }, occurrences: [{ dueDate: '2026-06-01', status: 'posted', amountMinor: 1_800_000, voided: false }] });
  });

  it('acepta otros datos para esa vez, sin cambiar el fijo', async () => {
    const id = await make({ values: { [category.id]: { type: 'list', optionId: category.options['Alquiler']! } } });
    const m = await S().post(id, '2026-06-01', { amountMinor: 1_900_000, date: '2026-06-03', accountId: bank, description: 'Alquiler junio', notes: 'Con mora', values: { [category.id]: null } });
    expect(m.value.transaction).toMatchObject({ amountMinor: 1_900_000, date: '2026-06-03', accountId: bank, description: 'Alquiler junio', notes: 'Con mora', values: {} });
    expect(m.warnings.map((w) => w.code)).toContain('negative_balance');
    expect((await S().get(id)).amountMinor).toBe(1_800_000);
  });

  it('se puede adelantar una fecha futura; una que no es del fijo, no; dos veces, tampoco', async () => {
    const id = await make();
    await S().post(id, '2026-08-01', { date: '2026-06-15' });
    expect(await codeOf(S().post(id, '2026-08-01'))).toBe('occurrence_resolved');
    expect(await codeOf(S().post(id, '2026-08-02'))).toBe('occurrence_not_due');
    expect(await codeOf(S().post(id, 'ayer'))).toBe('invalid_date');
    expect(await codeOf(S().post('nada', '2026-08-01'))).toBe('not_found');
    expect((await agenda('2026-07-01', '2026-09-30')).map((i) => i.dueDate)).toEqual(['2026-07-01', '2026-09-01']);
  });

  it('transferencia: los dos lados, y la fecha apunta al de salida', async () => {
    const id = await make({ kind: 'transfer', toAccountId: bank, description: 'Depósito del mes', amountMinor: 500_000 });
    const m = await S().post(id, '2026-06-01');
    expect(m.value.transaction).toMatchObject({ kind: 'transfer', direction: 'out', counterpart: { accountId: bank } });
    expect([await balanceOf(h.driver, cash), await balanceOf(h.driver, bank)]).toEqual([9_500_000, 500_000]);
    const other = m.value.transaction.counterpart!.transactionId;
    expect((await h.cuadra.transactions.history(other)).map((e) => e.message)).toEqual(['audit.schedule.post']);
    expect(await codeOf(S().post(id, '2026-07-01', { toAccountId: cash }))).toBe('transfer_same_account');
  });

  it('usa el ajuste de fin de semana y conserva la fecha de la regla', async () => {
    const id = await make({ rule: monthly('2026-08-01', { weekend: 'after' }) }); // sábado
    expect((await S().post(id, '2026-08-01')).value.transaction.date).toBe('2026-08-03');
  });

  it('anular el movimiento no vuelve a pedir la fecha', async () => {
    const id = await make();
    const m = await S().post(id, '2026-06-01');
    await h.cuadra.transactions.void(m.value.transaction.id, 'Duplicado');
    expect(await agenda('2026-06-01', '2026-06-30')).toEqual([]);
    expect((await S().get(id)).occurrences[0]).toMatchObject({ status: 'posted', voided: true });
    expect((await S().runDue(ws)).toConfirm).toEqual([]);
    expect(await codeOf(S().skip(id, '2026-06-01'))).toBe('occurrence_resolved');
  });

  it('…pero se puede registrar de nuevo a mano, y entonces sí queda resuelta', async () => {
    const id = await make();
    const first = (await S().post(id, '2026-06-01')).value.transaction;
    await h.cuadra.transactions.void(first.id, 'Monto mal');
    const again = await S().post(id, '2026-06-01', { amountMinor: 1_900_000 });
    expect(again.value.transaction.id).not.toBe(first.id);
    expect((await S().get(id)).occurrences).toMatchObject([{ dueDate: '2026-06-01', voided: false, amountMinor: 1_900_000 }]);
    expect(await codeOf(S().post(id, '2026-06-01'))).toBe('occurrence_resolved');
    expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);
  });

  it('si algo falla a mitad, no queda ni movimiento, ni número gastado, ni fecha resuelta', async () => {
    const id = await make();
    await h.driver.exec("CREATE TEMP TRIGGER corte BEFORE INSERT ON schedule_occurrences BEGIN SELECT RAISE(ABORT, 'corte'); END");
    await expect(S().post(id, '2026-06-01')).rejects.toThrow();
    await h.driver.exec('DROP TRIGGER corte');
    expect(await balanceOf(h.driver, cash)).toBe(10_000_000);
    expect(await countRows(h.driver, 'schedule_occurrences')).toBe(0);
    expect((await S().post(id, '2026-06-01')).value.transaction.seq).toBe(2);
  });
});

describe('omitir', () => {
  it('omitir quita la fecha; recuperarla la vuelve a pedir y nunca se registra sola', async () => {
    const id = await make({ mode: 'auto' });
    await S().skip(id, '2026-06-01');
    expect((await S().runDue(ws)).posted).toEqual([]);
    expect((await S().skip(id, '2026-06-01')).auditActionId).toBeNull();
    await S().unskip(id, '2026-06-01');
    const run = await S().runDue(ws);
    expect(run.posted).toEqual([]);
    expect(run.deferred.map((i) => i.dueDate)).toEqual(['2026-06-01']);
    await S().post(id, '2026-06-01');
    expect(await codeOf(S().skip(id, '2026-06-01'))).toBe('occurrence_resolved');
    expect(await codeOf(S().unskip(id, '2026-06-01'))).toBe('occurrence_resolved');
    expect((await h.cuadra.audit.forEntity('schedule', id)).map((e) => e.message)).toEqual(['audit.schedule.post', 'audit.schedule.unskip', 'audit.schedule.skip', 'audit.schedule.create']);
  });
});

describe('pausar, reanudar y terminar', () => {
  it('la pausa no acumula; lo atrasado de antes sigue ahí', async () => {
    const id = await make({ rule: { freq: 'week', startDate: '2026-06-01' }, amountMinor: 1_000 }); // lunes
    await S().post(id, '2026-06-01');
    const p = await S().pause(id);
    expect(p.value).toMatchObject({ status: 'paused', next: null, overdueCount: 1 });
    expect(brief(await agenda('2026-06-15', '2026-07-31'))).toEqual([['2026-06-08', 'overdue', 'paused']]);
    h.clock.setToday('2026-07-06'); // lunes
    expect((await S().runDue(ws)).posted).toEqual([]);
    const r = await S().resume(id);
    expect(r.value).toMatchObject({ status: 'active', overdueCount: 1, next: { dueDate: '2026-07-06' } });
    expect((await S().get(id)).occurrences.filter((o) => o.status === 'skipped').map((o) => o.dueDate)).toEqual(['2026-06-29', '2026-06-22', '2026-06-15']);
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]).toMatchObject({ action: 'resume', params: { skipped: 3 } });
    expect((await S().resume(id)).auditActionId).toBeNull();
  });

  it('pausar y reanudar el mismo día no omite nada', async () => {
    const id = await make({ rule: monthly('2026-06-15') });
    await S().pause(id);
    expect((await S().resume(id)).value.next).toMatchObject({ dueDate: '2026-06-15' });
    expect(await countRows(h.driver, 'schedule_occurrences')).toBe(0);
  });

  it('terminar es para siempre: no pide nada más y conserva lo registrado', async () => {
    const id = await make({ rule: monthly('2026-05-01') });
    await S().post(id, '2026-05-01');
    expect((await S().end(id)).value.status).toBe('ended');
    expect(await agenda('2026-06-15', '2026-12-31')).toEqual([]);
    for (const p of [S().post(id, '2026-06-01'), S().skip(id, '2026-06-01'), S().pause(id), S().resume(id), S().update(id, { amountMinor: 5 })]) {
      expect(await codeOf(p)).toBe('schedule_ended');
    }
    expect((await S().end(id)).auditActionId).toBeNull();
    expect(await S().list(ws)).toEqual([]);
    expect(await S().list(ws, { includeEnded: true })).toHaveLength(1);
    expect(await balanceOf(h.driver, cash)).toBe(8_200_000);
  });

  it('cuando la regla se acaba y no queda nada pendiente, está cumplido', async () => {
    const id = await make({ rule: monthly('2026-05-01', { maxTimes: 2 }) });
    expect((await S().get(id)).status).toBe('active');
    await S().postMany(ws, [{ scheduleId: id, dueDate: '2026-05-01' }, { scheduleId: id, dueDate: '2026-06-01' }]);
    expect(await S().get(id)).toMatchObject({ status: 'finished', next: null, overdueCount: 0 });
  });
});

describe('deshacer lo que cambia el fijo entero', () => {
  it('reanudar: otra vez en pausa desde el mismo día, y nada queda omitido', async () => {
    const id = await make({ rule: { freq: 'week', startDate: '2026-06-01' }, amountMinor: 1_000 });
    await S().pause(id);
    const { pausedAt } = await S().get(id);
    h.clock.setToday('2026-07-06');
    const r = await S().resume(id);
    expect((await S().undo(r.auditActionId!)).value.done.map((o) => o.dueDate)).toEqual(['2026-06-15', '2026-06-22', '2026-06-29']);
    expect(await S().get(id)).toMatchObject({ status: 'paused', pausedAt, overdueCount: 2, occurrences: [] });
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]).toMatchObject({ action: 'pause', message: 'audit.schedule.undo_resume' });
  });

  it('volver a poner: otra vez terminado, con la fecha de antes', async () => {
    const id = await make({ rule: monthly('2026-07-01') });
    await S().end(id);
    const { endedAt } = await S().get(id);
    h.clock.setToday('2026-09-15');
    const r = await S().reopen(id);
    await S().undo(r.auditActionId!);
    expect(await S().get(id)).toMatchObject({ status: 'ended', endedAt, occurrences: [] });
  });

  it('crear: el fijo termina; si desde entonces se pausó o cambió otra cosa, lo de después no se pisa', async () => {
    const m = await S().create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 5_000, description: 'Gas', rule: monthly('2026-07-01') });
    await S().undo(m.auditActionId!);
    expect(await S().list(ws)).toEqual([]);
    const id = await make();
    await S().pause(id);
    h.clock.setToday('2026-08-03');
    const r = await S().resume(id);
    await S().pause(id);
    const { pausedAt } = await S().get(id);
    expect((await S().undo(r.auditActionId!)).auditActionId).toBeNull();
    expect((await S().get(id)).pausedAt).toBe(pausedAt);
  });
});

describe('editar', () => {
  it('cambiar la regla solo afecta a lo no resuelto', async () => {
    const id = await make({ rule: monthly('2026-04-01') });
    await S().post(id, '2026-04-01');
    await S().post(id, '2026-05-01');
    const m = await S().update(id, { rule: { days: [5] } });
    expect(m.value.rule).toMatchObject({ days: [5], startDate: '2026-06-05' });
    expect(brief(await agenda('2026-06-15', '2026-07-31'))).toEqual([['2026-06-05', 'overdue', 'confirm'], ['2026-07-05', 'upcoming', 'confirm']]);
    expect((await S().get(id)).occurrences).toHaveLength(2);
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]!.changes).toMatchObject([{ path: 'rule', old: { days: [1] }, new: { days: [5] } }]);
  });

  it('cambiar de mensual a semanal suelta los días del mes', async () => {
    const id = await make({ rule: monthly('2026-07-20') });
    expect((await S().update(id, { rule: { freq: 'week' } })).value.rule).toMatchObject({ freq: 'week', days: [1] });
  });

  it('pasar a automático no registra de golpe lo atrasado', async () => {
    const id = await make({ rule: monthly('2026-04-15') });
    await S().update(id, { mode: 'auto' });
    const run = await S().runDue(ws);
    expect(run.posted.map((p) => p.dueDate)).toEqual(['2026-06-15']);
    expect(run.deferred.map((i) => i.dueDate)).toEqual(['2026-04-15', '2026-05-15']);
  });

  it('cambia datos y campos con su diferencia; sin cambios no hay acción', async () => {
    const id = await make({ values: { [category.id]: { type: 'list', optionId: category.options['Alquiler']! } } });
    const luz = { type: 'list' as const, optionId: category.options['Luz']! };
    const m = await S().update(id, { amountMinor: 2_000_000, values: { [category.id]: luz }, kind: 'transfer', toAccountId: bank });
    expect(m.value).toMatchObject({ amountMinor: 2_000_000, kind: 'transfer', toAccountId: bank, values: { [category.id]: luz } });
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]!.changes.map((c) => c.path)).toEqual(['kind', 'to_account_id', 'amount_minor', `field:${category.id}`]);
    expect((await S().update(id, { amountMinor: 2_000_000 })).auditActionId).toBeNull();
    expect((await S().update(id, { values: { [category.id]: null }, kind: 'income' })).value).toMatchObject({ values: {}, toAccountId: null });
  });

  it('una cuenta archivada o una opción inactiva que ya tenía se respetan; elegirlas de nuevo, no', async () => {
    const id = await make({ values: { [category.id]: { type: 'list', optionId: category.options['Luz']! } } });
    await deactivateOption(h, category.options['Luz']!);
    await archiveAccount(h, cash);
    expect((await S().update(id, { amountMinor: 5 })).value).toMatchObject({ amountMinor: 5, issue: 'account_archived' });
    expect((await S().update(id, { accountId: bank })).value.issue).toBe('option_inactive');
    expect(await codeOf(S().update(id, { accountId: cash }))).toBe('account_archived');
  });
});

describe('agenda', () => {
  it('atrasadas primero, luego por fecha, con movimientos futuros y deudas por vencer', async () => {
    const rent = await make({ rule: monthly('2026-06-01') });
    await make({ description: 'Luz', amountIsEstimate: true, amountMinor: 300_000, rule: monthly('2026-06-15') });
    await make({ kind: 'income', description: 'Nómina', mode: 'auto', accountId: bank, amountMinor: 4_000_000, rule: monthly('2026-06-30') });
    const early = await S().post(rent, '2026-07-01', { date: '2026-06-28' });
    await h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 7, date: '2026-06-20', description: 'Depósito' });
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Cliente', dueDate: '2026-06-10', initial: { amountMinor: 90 } });
    const items = await agenda('2026-06-15', '2026-07-01');
    expect(items.map((i) => [i.source, i.dueDate, i.date, i.state, i.kind, i.reason])).toEqual([
      ['schedule', '2026-06-01', '2026-06-01', 'overdue', 'expense', 'confirm'],
      ['debt', '2026-06-10', '2026-06-10', 'overdue', 'income', 'confirm'],
      ['schedule', '2026-06-15', '2026-06-15', 'today', 'expense', 'estimate'],
      ['transaction', '2026-06-20', '2026-06-20', 'upcoming', 'transfer', null],
      ['transaction', '2026-07-01', '2026-06-28', 'upcoming', 'expense', null],
      ['schedule', '2026-06-30', '2026-06-30', 'upcoming', 'income', null],
    ]);
    expect(items[4]).toMatchObject({ scheduleId: rent, transactionId: early.value.transaction.id });
    expect(items[3]).toMatchObject({ accountId: cash, toAccountId: bank });
    expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
    // Una ventana que no incluye hoy no arrastra lo atrasado.
    expect((await agenda('2026-06-29', '2026-07-01')).map((i) => i.dueDate)).toEqual(['2026-06-30']);
    expect((await agenda('2026-06-01', '2026-06-05')).map((i) => i.dueDate)).toEqual(['2026-06-01']);
  });

  it('rechaza ventanas imposibles', async () => {
    expect(await codeOf(agenda('2026-06-31', '2026-07-01'))).toBe('invalid_date');
    expect(await codeOf(agenda('2026-06-01', '2999-01-01'))).toBe('invalid_date');
    expect(await agenda('2026-07-01', '2026-06-01')).toEqual([]);
  });
});

describe('de quién es cada cosa de la agenda', () => {
  it('una deuda o su cuota dicen el contacto; lo de un san, que lo es', async () => {
    const julia = (await h.cuadra.contacts.create({ workspaceId: ws, name: 'Julia' })).value.id;
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Julia', contactId: julia, dueDate: '2026-06-20', initial: { amountMinor: 90 } });
    const loan = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Préstamo', contactId: julia, initial: { amountMinor: 9_000_000 } })).value.id;
    await make({ description: 'Cuota', debtId: loan, amountMinor: 500, rule: monthly('2026-06-25') });
    await make({ description: 'Luz', amountMinor: 300, rule: monthly('2026-06-26') });
    await h.cuadra.sans.create({ workspaceId: ws, name: 'San de la oficina', accountId: cash, quotaMinor: 1_000, numbers: 10, mine: [7], freq: 'week', startDate: '2026-06-21' });
    const items = await agenda('2026-06-15', '2026-06-27');
    expect(items.map((i) => [i.description, i.contactId ?? null, i.san ?? false])).toEqual([
      ['Julia', julia, false],
      ['San de la oficina', null, true],
      ['Cuota', julia, false],
      ['Luz', null, false],
    ]);
  });
});

describe('lo ya pagado', () => {
  it('lo que cumplió un fijo, abonó una deuda o pagó una tarjeta, de lo último a lo primero; lo demás y lo anulado, no', async () => {
    const rent = await make({ description: 'Alquiler', amountMinor: 1_000, rule: monthly('2026-06-01') });
    const water = await make({ description: 'Agua', rule: monthly('2026-06-05') });
    await S().post(rent, '2026-06-01', { date: '2026-06-03' });
    const wrong = await S().post(water, '2026-06-05');
    await h.cuadra.transactions.void(wrong.value.transaction.id);
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Cliente', initial: { amountMinor: 900 } })).value.id;
    await h.cuadra.debts.addPayment(debt, { accountId: cash, amountMinor: 400, date: '2026-06-10' });
    const card = await seedAccount(h, ws, { name: 'Tarjeta', type: 'card' });
    await h.cuadra.transactions.createTransfer({ fromAccountId: bank, toAccountId: card, amountMinor: 700, date: '2026-06-12', description: 'Pago de tarjeta' });
    await h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 7, date: '2026-06-12', description: 'Depósito' });
    await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 50, date: '2026-06-13', description: 'Café' });
    const done = await S().settled(ws, { from: '2026-06-01', to: '2026-06-15' });
    expect(done.map((i) => [i.date, i.kind, i.amountMinor, i.scheduleId, i.debtId, i.toAccountId])).toEqual([
      ['2026-06-12', 'transfer', 700, null, null, card],
      ['2026-06-10', 'income', 400, null, debt, null],
      ['2026-06-03', 'expense', 1_000, rent, null, null],
    ]);
    expect(await S().settled(ws, { from: '2026-06-04', to: '2026-06-11' })).toHaveLength(1);
  });
});

describe('runDue', () => {
  it('registra los automáticos vencidos y dice por qué esperan los demás; repetirla no hace nada', async () => {
    await make({ mode: 'auto', rule: monthly('2026-05-01') });
    await make({ description: 'Colegio', rule: monthly('2026-06-10') });
    await make({ description: 'Luz', amountIsEstimate: true, rule: monthly('2026-06-12') });
    await make({ description: 'Mañana', mode: 'auto', rule: monthly('2026-06-16') });
    const run = await S().runDue(ws);
    expect(run.posted.map((p) => [p.dueDate, p.transaction.description])).toEqual([['2026-05-01', 'Alquiler del local'], ['2026-06-01', 'Alquiler del local']]);
    expect(run.toConfirm.map((i) => [i.description, i.reason])).toEqual([['Colegio', 'confirm'], ['Luz', 'estimate']]);
    expect(run.deferred).toEqual([]);
    const events: string[] = [];
    h.cuadra.subscribe((e) => events.push(e.reason));
    const again = await S().runDue(ws);
    expect(again.posted).toEqual([]);
    expect(again.toConfirm).toHaveLength(2);
    expect(events).toEqual([]);
    expect(await countRows(h.driver, 'transactions')).toBe(3);
    h.clock.setToday('2026-06-16');
    expect((await S().runDue(ws)).posted).toHaveLength(1);
  });

  it('dos llamadas a la vez no duplican', async () => {
    await make({ mode: 'auto', rule: { freq: 'week', startDate: '2026-05-04' }, amountMinor: 100 });
    const [a, b] = await Promise.all([S().runDue(ws), S().runDue(ws)]);
    expect(a.posted.length + b.posted.length).toBe(7);
    expect(await balanceOf(h.driver, cash)).toBe(10_000_000 - 700);
  });

  it('más de 31 a la vez: no registra ninguna y las devuelve para decidir en bloque', async () => {
    const id = await make({ mode: 'auto', rule: { freq: 'day', startDate: '2026-05-15' }, amountMinor: 100 });
    const run = await S().runDue(ws);
    expect(run.posted).toEqual([]);
    expect(run.deferred).toHaveLength(32);
    // Siguen retenidas al volver a abrir, y la de mañana sí se registra sola.
    h.clock.setToday('2026-06-16');
    const next = await S().runDue(ws);
    expect(next.posted.map((p) => p.dueDate)).toEqual(['2026-06-16']);
    expect(next.deferred).toHaveLength(32);
    const refs = next.deferred.map((i) => ({ scheduleId: i.scheduleId!, dueDate: i.dueDate }));
    const done = await S().postMany(ws, refs.slice(0, 20));
    expect(done.value.done).toHaveLength(20);
    expect((await S().skipMany(ws, refs.slice(20))).value.done).toHaveLength(12);
    expect(await S().runDue(ws)).toEqual({ posted: [], toConfirm: [], deferred: [] });
    expect((await h.cuadra.audit.forEntity('schedule', id)).slice(0, 2).map((e) => [e.message, e.params])).toEqual([
      ['audit.schedule.skip_many', { count: 12 }],
      ['audit.schedule.post_many', { count: 20, sumMinor: 2_000 }],
    ]);
  });

  it('31 justas sí se registran', async () => {
    await make({ mode: 'auto', rule: { freq: 'day', startDate: '2026-05-16' }, amountMinor: 100 });
    expect((await S().runDue(ws)).posted).toHaveLength(31);
  });

  it('periodo cerrado: queda por confirmar, y reabrirlo no la registra por sorpresa', async () => {
    const id = await make({ mode: 'auto', rule: monthly('2026-05-31') });
    await close('2026-05-31');
    const run = await S().runDue(ws);
    expect(run.posted).toEqual([]);
    expect(run.toConfirm.map((i) => [i.dueDate, i.reason])).toEqual([['2026-05-31', 'period_closed']]);
    expect(await codeOf(S().post(id, '2026-05-31'))).toBe('period_closed');
    await h.driver.run("UPDATE period_closings SET reopened_at = '2026-06-15T00:00:00.000Z', reopen_reason = 'x'");
    const later = await S().runDue(ws);
    expect(later.posted).toEqual([]);
    expect(later.deferred).toHaveLength(1);
    // Con el periodo cerrado también se podía registrar con otra fecha.
    await close('2026-06-01');
    expect((await S().post(id, '2026-05-31', { date: '2026-06-02' })).value.transaction.date).toBe('2026-06-02');
  });

  it('cuenta archivada, opción o campo inactivos: no revienta, espera con el motivo y se resuelve eligiendo otra cosa', async () => {
    const value = { [category.id]: { type: 'list' as const, optionId: category.options['Luz']! } };
    const a = await make({ mode: 'auto', accountId: bank, description: 'A' });
    const b = await make({ mode: 'auto', values: value, description: 'B' });
    await make({ mode: 'auto', description: 'C' });
    await archiveAccount(h, bank);
    await deactivateOption(h, category.options['Luz']!);
    const run = await S().runDue(ws);
    expect(run.posted.map((p) => p.transaction.description)).toEqual(['C']);
    expect(run.toConfirm.map((i) => [i.description, i.reason]).sort()).toEqual([['A', 'account_archived'], ['B', 'option_inactive']]);
    expect((await S().get(a)).issue).toBe('account_archived');
    expect(await codeOf(S().post(a, '2026-06-01'))).toBe('account_archived');
    expect(await codeOf(S().post(b, '2026-06-01'))).toBe('option_inactive');
    await S().post(a, '2026-06-01', { accountId: cash });
    await S().post(b, '2026-06-01', { values: { [category.id]: null } });
    await deactivateField(h, category.id);
    expect((await S().get(b)).issue).toBe('field_inactive');
  });

  it('un corte a mitad de la tanda conserva lo ya registrado y la siguiente termina', async () => {
    await make({ mode: 'auto', rule: { freq: 'week', startDate: '2026-06-01' }, amountMinor: 100 });
    await h.driver.exec("CREATE TEMP TRIGGER corte BEFORE INSERT ON schedule_occurrences WHEN NEW.due_date = '2026-06-08' BEGIN SELECT RAISE(ABORT, 'corte'); END");
    await expect(S().runDue(ws)).rejects.toThrow();
    expect(await balanceOf(h.driver, cash)).toBe(10_000_000 - 100);
    await h.driver.exec('DROP TRIGGER corte');
    expect((await S().runDue(ws)).posted.map((p) => p.dueDate)).toEqual(['2026-06-08', '2026-06-15']);
    expect(await balanceOf(h.driver, cash)).toBe(10_000_000 - 300);
  });

  it('espacio archivado o inexistente', async () => {
    await make({ mode: 'auto' });
    await h.cuadra.workspaces.archive(ws);
    expect(await S().runDue(ws)).toEqual({ posted: [], toConfirm: [], deferred: [] });
    expect(await codeOf(S().runDue('nada'))).toBe('not_found');
  });

  it('dos conexiones al mismo archivo (dos ventanas) registran cada fecha una vez', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'cuadra-fijos-'));
    const path = join(dir, 'libro.sqlite');
    const open = async (seed: number) => {
      const clock = new FixedClock(TEST_NOW);
      const driver = await openNodeDriver({ path });
      await migrate(driver, { now: () => clock.now() });
      // Las dos conexiones comparten hilo: esperar bloqueado impediría a la otra soltar el candado.
      await driver.exec('PRAGMA busy_timeout = 0');
      return { driver, clock, ids: new SeqIdGen({ seed, clock }) };
    };
    const one = await open(1);
    const two = await open(2);
    try {
      const w = await seedWorkspace(one);
      const account = await seedAccount(one, w);
      const [a, b] = [createCuadra(one), createCuadra(two)];
      await a.schedules.create({ workspaceId: w, kind: 'income', accountId: account, amountMinor: 5, description: 'Cuota', mode: 'auto', rule: { freq: 'day', startDate: '2026-06-01' } });
      // Las dos leen lo mismo antes de que ninguna escriba.
      const run = async (c: typeof a) => {
        for (let i = 0; i < 500; i += 1) {
          try {
            return (await c.schedules.runDue(w)).posted.length;
          } catch (error) {
            if (!/busy|locked/i.test(String(error))) throw error;
            await new Promise((r) => setTimeout(r, 1));
          }
        }
        return 0;
      };
      const counts = await Promise.all([run(a), run(b)]);
      expect(await countRows(one.driver, 'transactions')).toBe(15);
      expect(counts[0]! + counts[1]!).toBeLessThanOrEqual(15);
      expect(await balanceOf(one.driver, account)).toBe(75);
    } finally {
      await one.driver.close();
      await two.driver.close();
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe('en bloque', () => {
  it('lo que falla no impide lo demás; repetida en la misma lista cuenta una vez', async () => {
    const id = await make();
    const closed = await make({ rule: monthly('2026-04-01') });
    await close('2026-04-30');
    const m = await S().postMany(ws, [
      { scheduleId: id, dueDate: '2026-06-01', amountMinor: 5 },
      { scheduleId: id, dueDate: '2026-06-01' },
      { scheduleId: id, dueDate: '2026-06-02' },
      { scheduleId: closed, dueDate: '2026-04-01' },
      { scheduleId: closed, dueDate: '2026-05-01' },
    ]);
    expect(m.value.done.map((d) => d.transaction.amountMinor)).toEqual([5, 1_800_000]);
    expect(m.value.failed.map((f) => f.reason)).toEqual(['occurrence_resolved', 'occurrence_not_due', 'period_closed']);
    expect((await S().postMany(ws, [{ scheduleId: id, dueDate: '2026-06-01' }])).auditActionId).toBeNull();
  });
});

describe('fijos que pagan una deuda', () => {
  let debt: Id;
  const balance = async () => (await h.cuadra.debts.get(debt)).balanceMinor;
  beforeEach(async () => {
    debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { amountMinor: 250_000, date: '2026-04-01' } })).value.id;
  });

  it('deshacer un plan recién creado lo quita; con algo ya anotado, solo lo termina', async () => {
    const plan = () => S().create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 100_000, description: 'Plan', debtId: debt, rule: monthly('2026-07-10') });
    const fresh = await plan();
    await S().undo(fresh.auditActionId!);
    expect(await S().list(ws, { includeEnded: true })).toEqual([]);
    expect((await h.cuadra.debts.get(debt)).scheduleIds).toEqual([]);

    const used = await plan();
    await S().post(used.value.id, '2026-07-10');
    await S().undo(used.auditActionId!);
    expect(await S().list(ws, { includeEnded: true })).toMatchObject([{ id: used.value.id, status: 'ended' }]);
    expect(await balance()).toBe(150_000);
  });

  it('cada registro abona; con intereses, solo la parte indicada; en cero, nada', async () => {
    const id = await make({ debtId: debt, amountMinor: 100_000, rule: monthly('2026-04-10') });
    expect((await h.cuadra.debts.get(debt)).scheduleIds).toEqual([id]);
    await S().post(id, '2026-04-10');
    expect(await balance()).toBe(150_000);
    await S().post(id, '2026-05-10', { principalMinor: 80_000 });
    expect(await balance()).toBe(70_000);
    await S().post(id, '2026-06-10', { amountMinor: 0 });
    expect(await balance()).toBe(70_000);
    expect(await codeOf(S().post(id, '2026-07-10', { principalMinor: 100_001 }))).toBe('invalid_amount');
    expect((await h.cuadra.audit.forEntity('debt', debt))).toHaveLength(3);
  });

  it('automático que pagaría de más espera confirmación; a mano avisa y deja', async () => {
    const id = await make({ debtId: debt, mode: 'auto', amountMinor: 100_000, rule: monthly('2026-04-10') });
    const run = await S().runDue(ws);
    expect(run.posted.map((p) => p.dueDate)).toEqual(['2026-04-10', '2026-05-10']);
    expect(await balance()).toBe(50_000);
    expect((await S().runDue(ws)).toConfirm.map((i) => [i.dueDate, i.reason])).toEqual([['2026-06-10', 'debt_overpaid']]);
    const m = await S().post(id, '2026-06-10');
    expect(m.warnings).toContainEqual({ code: 'debt_overpaid', debtId: debt, balanceMinor: -50_000 });
    expect(await balance()).toBe(-50_000);
  });

  it('no proyecta pagos que la deuda ya no necesita, y la deuda con fecha solo muestra lo que falta', async () => {
    await make({ debtId: debt, amountMinor: 100_000, rule: monthly('2026-07-10') });
    const dues = async () => (await agenda('2026-06-15', '2026-12-31')).map((i) => [i.source, i.date, i.amountMinor]);
    expect(await dues()).toEqual([['schedule', '2026-07-10', 100_000], ['schedule', '2026-08-10', 100_000], ['schedule', '2026-09-10', 100_000]]);
    await h.cuadra.debts.update(debt, { dueDate: '2026-08-31' });
    expect(await dues()).toEqual([['schedule', '2026-07-10', 100_000], ['schedule', '2026-08-10', 100_000], ['debt', '2026-08-31', 50_000], ['schedule', '2026-09-10', 100_000]]);
  });

  it('cerrar la deuda termina su fijo; reabrirla lo revive sin reclamar lo que cayó en medio', async () => {
    const id = await make({ debtId: debt, amountMinor: 100_000, rule: monthly('2026-07-01') });
    const over = await make({ debtId: debt, amountMinor: 1, rule: monthly('2026-07-01'), description: 'Viejo' });
    await S().end(over);
    h.clock.setToday('2026-06-20');
    expect((await h.cuadra.debts.settle(debt, 'forgiven')).value.endedScheduleIds).toEqual([id]);
    expect((await S().get(id)).status).toBe('ended');
    h.clock.setToday('2026-08-15');
    expect((await h.cuadra.debts.reopen(debt)).value.resumedScheduleIds).toEqual([id]);
    expect(await S().get(id)).toMatchObject({ status: 'active', overdueCount: 0, next: { dueDate: '2026-09-01' } });
  });

  it('identidad: saldos y deudas salen de lo que registraron fijos y abonos, también tras anular y restaurar', async () => {
    const pay = await make({ debtId: debt, amountMinor: 30_000, rule: monthly('2026-04-05') });
    await make({ kind: 'income', mode: 'auto', amountMinor: 700_000, description: 'Ingreso', rule: { freq: 'month', days: [15, 31], startDate: '2026-04-01' } });
    await S().postMany(ws, ['2026-04-05', '2026-05-05', '2026-06-05'].map((dueDate, i) => ({ scheduleId: pay, dueDate, principalMinor: 20_000 + i })));
    await S().runDue(ws);
    const extra = await h.cuadra.debts.addPayment(debt, { accountId: cash, amountMinor: 11_000, principalMinor: 9_000 });
    await h.cuadra.transactions.void(extra.value.transaction!.id);
    const check = async () => {
      const [t] = await h.driver.all<{ n: number }>(
        "SELECT SUM(CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END) AS n FROM transactions WHERE status = 'active' AND id IN (SELECT transaction_id FROM schedule_occurrences UNION SELECT transaction_id FROM debt_entries)",
      );
      expect(await balanceOf(h.driver, cash)).toBe(10_000_000 + Number(t!.n));
      const d = await h.cuadra.debts.get(debt);
      const counted = d.entries.filter((e) => !e.voided);
      expect(d.balanceMinor).toBe(counted.reduce((s, e) => s + (e.kind === 'charge' ? e.amountMinor : -e.amountMinor), 0));
      expect(d.balanceMinor).toBe(d.entries.at(-1)!.balanceAfterMinor);
      return d.balanceMinor;
    };
    expect(await check()).toBe(250_000 - 60_003);
    await h.cuadra.transactions.restore(extra.value.transaction!.id);
    expect(await check()).toBe(250_000 - 69_003);
  });
});

describe('enlazar con un movimiento ya anotado', () => {
  const spend = async (over: Partial<{ accountId: Id; kind: 'income' | 'expense'; amountMinor: number; date: IsoDate; description: string }> = {}) =>
    (await h.cuadra.transactions.create({ accountId: cash, kind: 'expense', amountMinor: 1_800_000, date: '2026-06-03', description: 'Alquiler', ...over })).value;

  it('la fecha queda registrada con él: ni se duplica ni se vuelve a pedir', async () => {
    const id = await make({ mode: 'auto' });
    const t = await spend();
    const before = await countRows(h.driver, 'audit_log');
    const m = await S().link(id, '2026-06-01', t.id);
    expect(m.value).toMatchObject({ scheduleId: id, dueDate: '2026-06-01', transaction: { id: t.id, amountMinor: 1_800_000 } });
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect((await S().runDue(ws)).posted).toEqual([]);
    expect(await countRows(h.driver, 'transactions')).toBe(2);
    expect(await balanceOf(h.driver, cash)).toBe(8_200_000);
    expect((await S().get(id)).occurrences).toMatchObject([{ dueDate: '2026-06-01', status: 'posted', transactionId: t.id, date: '2026-06-03' }]);
    expect((await h.cuadra.transactions.history(t.id))[0]).toMatchObject({ message: 'audit.schedule.link', params: { seq: 2, dueDate: '2026-06-01' } });
    expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);
    // Otra vez lo mismo no hace nada.
    expect((await S().link(id, '2026-06-01', t.id)).auditActionId).toBeNull();
  });

  it('no enlaza lo que no encaja, y dice por qué', async () => {
    const id = await make();
    const reason = async (t: { id: Id }, due = '2026-06-01') => {
      try {
        await S().link(id, due, t.id);
        return null;
      } catch (e) {
        const { code, details } = e as { code: string; details?: { reason?: string } };
        return [code, details?.reason];
      }
    };
    expect(await reason(await spend({ kind: 'income' }))).toEqual(['link_mismatch', 'kind']);
    expect(await reason(await spend({ accountId: bank }))).toEqual(['link_mismatch', 'account']);
    expect(await reason(await spend({ date: '2026-06-07' }))).toEqual(['link_mismatch', 'date']);
    expect(await reason(await spend({ amountMinor: 1_800_001 }))).toEqual(['link_mismatch', 'amount']);
    expect(await reason({ id: 'nada' })).toEqual(['not_found', undefined]);
    const t = await spend();
    expect(await reason(t, '2026-06-02')).toEqual(['occurrence_not_due', undefined]);
    await h.cuadra.transactions.void(t.id);
    expect(await reason(t)).toEqual(['already_voided', undefined]);
    const split = await h.cuadra.transactions.createSplit({ accountId: cash, kind: 'expense', date: '2026-06-01', description: 'Compra', amountMinor: 1_800_000, parts: [{ amountMinor: 800_000 }, { amountMinor: 1_000_000 }] });
    expect(await reason(split.value.parts[0]!)).toEqual(['split_mismatch', 'link']);
    const other = await seedWorkspace(h);
    const foreign = await spend({ accountId: await seedAccount(h, other) });
    expect(await reason(foreign)).toEqual(['workspace_mismatch', undefined]);
    expect(await countRows(h.driver, 'schedule_occurrences')).toBe(0);
  });

  it('un movimiento cumple una sola fecha, y una fecha se cumple una sola vez', async () => {
    const id = await make();
    const twin = await make({ description: 'Alquiler del almacén' });
    const t = await spend();
    await S().link(id, '2026-06-01', t.id);
    expect(await codeOf(S().link(twin, '2026-06-01', t.id))).toBe('occurrence_resolved');
    expect(await codeOf(S().link(id, '2026-06-01', (await spend()).id))).toBe('occurrence_resolved');
    // Si el suyo se anuló, puede pasar al que se anotó en su lugar.
    await h.cuadra.transactions.void(t.id);
    const next = await spend({ date: '2026-06-02' });
    await S().link(id, '2026-06-01', next.id);
    expect((await S().get(id)).occurrences).toMatchObject([{ transactionId: next.id, voided: false }]);
  });

  it('estimado: vale un monto parecido; omitida o retenida, también', async () => {
    const id = await make({ description: 'Luz', amountMinor: 300_000, amountIsEstimate: true, rule: monthly('2026-05-01') });
    await S().skip(id, '2026-05-01');
    await S().link(id, '2026-05-01', (await spend({ amountMinor: 350_000, date: '2026-05-04' })).id);
    await S().link(id, '2026-06-01', (await spend({ amountMinor: 250_000 })).id);
    expect((await S().get(id)).occurrences.map((o) => [o.dueDate, o.status, o.amountMinor])).toEqual([['2026-06-01', 'posted', 250_000], ['2026-05-01', 'posted', 350_000]]);
  });

  it('transferencia: se enlaza por cualquiera de sus lados y la fecha apunta al de salida', async () => {
    const id = await make({ kind: 'transfer', toAccountId: bank, amountMinor: 50_000, description: 'Ahorro' });
    const { out, in: into } = (await h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 50_000, date: '2026-06-01', description: 'Ahorro' })).value;
    expect((await S().link(id, '2026-06-01', into.id)).value.transaction.id).toBe(out.id);
  });

  it('si el fijo paga una deuda, el movimiento la abona una vez', async () => {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', initial: { amountMinor: 250_000, date: '2026-04-01' } })).value.id;
    const other = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Banco', initial: { amountMinor: 250_000, date: '2026-04-01' } })).value.id;
    const balance = async (id: Id) => (await h.cuadra.debts.get(id)).balanceMinor;
    const id = await make({ debtId: debt, amountMinor: 100_000, rule: monthly('2026-04-10') });
    const pay = (date: IsoDate) => spend({ amountMinor: 100_000, date });
    await S().link(id, '2026-04-10', (await pay('2026-04-12')).id, { principalMinor: 90_000 });
    expect(await balance(debt)).toBe(160_000);
    // Ya estaba apuntado como abono: no se abona otra vez.
    const may = await pay('2026-05-10');
    await h.cuadra.debts.addPayment(debt, { transactionId: may.id });
    await S().link(id, '2026-05-10', may.id);
    expect(await balance(debt)).toBe(60_000);
    const wrong = await pay('2026-06-10');
    await h.cuadra.debts.addPayment(other, { transactionId: wrong.id });
    expect(await codeOf(S().link(id, '2026-06-10', wrong.id))).toBe('debt_transaction_linked');
    const over = await S().link(id, '2026-06-10', (await pay('2026-06-10')).id);
    expect(over.warnings).toContainEqual({ code: 'debt_overpaid', debtId: debt, balanceMinor: -40_000 });
    expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);
  });

  it('en un periodo cerrado se puede apuntar la fecha, pero no abonar', async () => {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', initial: { amountMinor: 250_000, date: '2026-04-01' } })).value.id;
    const id = await make({ rule: monthly('2026-05-01') });
    const pays = await make({ debtId: debt, rule: monthly('2026-05-01') });
    const [a, b] = [await spend({ date: '2026-05-01' }), await spend({ date: '2026-05-01' })];
    await h.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    await S().link(id, '2026-05-01', a.id);
    expect(await codeOf(S().link(pays, '2026-05-01', b.id))).toBe('period_closed');
    expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);
  });

  it('linkCandidates: las fechas pendientes que ese movimiento podría cumplir', async () => {
    const id = await make();
    await make({ description: 'Otra cosa', amountMinor: 5 });
    const t = await spend();
    expect((await S().linkCandidates(t.id)).map((c) => [c.item.scheduleId, c.item.dueDate, c.clear])).toEqual([[id, '2026-06-01', true]]);
    // Adelantado: la fecha aún no llega, pero está a menos de 5 días de lo anotado.
    expect((await S().linkCandidates((await spend({ date: '2026-06-28' })).id)).map((c) => c.item.dueDate)).toEqual(['2026-07-01']);
    await S().link(id, '2026-06-01', t.id);
    expect(await S().linkCandidates(t.id)).toEqual([]);
    expect(await countRows(h.driver, 'transactions')).toBe(3);
  });
});
