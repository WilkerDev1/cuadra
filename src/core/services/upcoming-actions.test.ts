// Lo que Por venir hace con lo que ya sabe el libro: deshacer un «Pagado», reabrir un fijo, no insistir con una
// propuesta, reconocer lo que ya está anotado, probar un cambio antes de guardarlo y repartir lo que llegó.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { AuditAction, Id, IsoDate } from '../types';
import { codeOf, countRows, seedAccount, seedWorkspace } from './movements.testkit';
import type { CreateScheduleInput } from './schedules';

let h: TestCuadra;
let ws: Id;
let bank: Id;
let savings: Id;
const S = () => h.cuadra.schedules;

beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15, lunes
  ws = await seedWorkspace(h);
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  savings = await seedAccount(h, ws, { name: 'Ahorros', type: 'savings' });
  await h.cuadra.transactions.setOpening(bank, { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' });
});
afterEach(() => h.driver.close());

const make = async (over: Partial<CreateScheduleInput> = {}): Promise<Id> =>
  (await S().create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 185_000, description: 'Internet', rule: { freq: 'month', startDate: '2026-06-05' }, ...over })).value.id;
const spend = async (amountMinor: number, date: IsoDate, description: string, accountId = bank) =>
  (await h.cuadra.transactions.create({ accountId, kind: 'expense', amountMinor, date, description })).value;
const due = async () => (await S().agenda(ws, { from: '2026-06-15', to: '2026-06-30' })).map((i) => [i.description, i.dueDate, i.reason]);
const available = async (id: Id) => (await h.cuadra.accounts.get(id)).availableMinor;
const clean = async () => expect((await h.cuadra.integrity.verify(ws)).problems).toEqual([]);

describe('deshacer lo que se hizo con una fecha', () => {
  it('un «Pagado» de más: anula el movimiento y vuelve a pedir la fecha', async () => {
    const id = await make();
    const m = await S().post(id, '2026-06-05');
    expect(await due()).toEqual([]);
    await S().undo(m.auditActionId!);
    expect((await h.cuadra.transactions.get(m.value.transaction.id)).status).toBe('voided');
    expect(await due()).toEqual([['Internet', '2026-06-05', 'confirm']]);
    expect(await available(bank)).toBe(1_000_000);
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]).toMatchObject({ action: 'void', message: 'audit.schedule.undo', params: { count: 1, description: 'Internet', dueDate: '2026-06-05' } });
    // Y se puede volver a registrar.
    await S().post(id, '2026-06-05', { amountMinor: 190_000 });
    expect((await S().get(id)).occurrences).toMatchObject([{ status: 'posted', amountMinor: 190_000, voided: false }]);
    await clean();
  });

  it('«Registrar los 3» se deshace entero, y dos veces no hace nada más', async () => {
    const id = await make({ rule: { freq: 'month', startDate: '2026-04-05' } });
    const m = await S().postMany(ws, ['2026-04-05', '2026-05-05', '2026-06-05'].map((dueDate) => ({ scheduleId: id, dueDate })));
    await S().undo(m.auditActionId!);
    expect((await due()).map(([, d]) => d)).toEqual(['2026-04-05', '2026-05-05', '2026-06-05']);
    expect((await S().undo(m.auditActionId!)).auditActionId).toBeNull();
    await clean();
  });

  it('un automático deshecho espera a la persona: no se registra otra vez solo', async () => {
    const id = await make({ mode: 'auto' });
    expect((await S().runDue(ws)).posted).toHaveLength(1);
    const [entry] = await h.cuadra.audit.forEntity('schedule', id);
    await S().undo(entry!.id);
    expect(await S().runDue(ws)).toMatchObject({ posted: [], deferred: [{ dueDate: '2026-06-05', reason: 'held' }] });
  });

  it('enlazar se deshace sin tocar el movimiento, y con él el abono que añadió', async () => {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', initial: { amountMinor: 500_000, date: '2026-04-01' } })).value.id;
    const id = await make({ debtId: debt });
    const t = await spend(185_000, '2026-06-06', 'Coop');
    const m = await S().link(id, '2026-06-05', t.id);
    expect((await h.cuadra.debts.get(debt)).balanceMinor).toBe(315_000);
    await S().undo(m.auditActionId!);
    expect((await h.cuadra.transactions.get(t.id)).status).toBe('active');
    expect((await h.cuadra.debts.get(debt)).balanceMinor).toBe(500_000);
    expect(await due()).toEqual([['Internet', '2026-06-05', 'confirm']]);
    await clean();
  });

  it('omitir, de una en una o en bloque', async () => {
    const id = await make({ rule: { freq: 'month', startDate: '2026-05-05' } });
    const one = await S().skip(id, '2026-05-05');
    await S().undo(one.auditActionId!);
    const many = await S().skipMany(ws, [{ scheduleId: id, dueDate: '2026-05-05' }, { scheduleId: id, dueDate: '2026-06-05' }]);
    expect(await due()).toEqual([]);
    await S().undo(many.auditActionId!);
    expect(await due()).toHaveLength(2);
  });

  const two = (scheduleId: Id) => ['2026-05-05', '2026-06-05'].map((dueDate) => ({ scheduleId, dueDate }));
  const entryOf = async (actionId: Id, actions?: AuditAction[]) => (await h.cuadra.audit.list(ws, actions ? { actions } : {})).items.find((e) => e.id === actionId);

  it('deshacer otra vez no toca lo que se volvió a registrar después', async () => {
    const id = await make({ rule: { freq: 'month', startDate: '2026-05-05' } });
    const first = await S().postMany(ws, two(id));
    await S().undo(first.auditActionId!);
    await S().postMany(ws, two(id));
    expect(await S().undo(first.auditActionId!)).toMatchObject({ auditActionId: null, value: { done: [], failed: [] } });
    expect(await due()).toEqual([]);
    expect(await available(bank)).toBe(630_000);
    await clean();
  });

  it('lo anulado y vuelto a anotar a mano se queda, y consta que se deshizo en parte', async () => {
    const id = await make({ rule: { freq: 'month', startDate: '2026-05-05' } });
    const batch = await S().postMany(ws, two(id));
    await h.cuadra.transactions.void(batch.value.done[0]!.transaction.id);
    const mine = await S().post(id, '2026-05-05', { amountMinor: 750_000 });
    const back = await S().undo(batch.auditActionId!);
    expect(back.value).toMatchObject({ done: [{ dueDate: '2026-06-05' }], failed: [{ dueDate: '2026-05-05', reason: 'occurrence_resolved' }] });
    expect((await h.cuadra.transactions.get(mine.value.transaction.id)).status).toBe('active');
    expect(await entryOf(batch.auditActionId!)).toMatchObject({ reverted: 'part' });
    await clean();
  });

  it('una fecha omitida otra vez ya no es la que se deshizo', async () => {
    const id = await make();
    const first = await S().skip(id, '2026-06-05');
    await S().undo(first.auditActionId!);
    await S().skip(id, '2026-06-05');
    await S().undo(first.auditActionId!);
    expect(await due()).toEqual([]);
  });

  it('cambiar de cuenta el movimiento no impide deshacer su «Pagado», y la entrada queda marcada aunque se filtre', async () => {
    const id = await make();
    const m = await S().post(id, '2026-06-05');
    const moved = await h.cuadra.transactions.moveToAccount(m.value.transaction.id, savings);
    expect((await entryOf(m.auditActionId!))?.reverted).toBeUndefined();
    await S().undo(m.auditActionId!);
    expect((await h.cuadra.transactions.get(moved.value.id)).status).toBe('voided');
    expect(await entryOf(m.auditActionId!, ['post'])).toMatchObject({ reverted: 'all' });
    await clean();
  });

  it('no deshace otra cosa, ni lo de un periodo cerrado', async () => {
    const id = await make();
    // Cambiarlo se deshace con sus valores de antes (`update`), no por aquí.
    const edited = await S().update(id, { amountMinor: 7_000 });
    expect(await codeOf(S().undo(edited.auditActionId!))).toBe('not_found');
    const m = await S().post(id, '2026-06-05');
    await h.driver.run("INSERT INTO period_closings (id, workspace_id, through_date, snapshot, closed_at) VALUES ('c', ?, '2026-06-10', '{}', '2026-06-15T00:00:00.000Z')", [ws]);
    expect(await codeOf(S().undo(m.auditActionId!))).toBe('period_closed');
    expect((await S().get(id)).occurrences).toMatchObject([{ status: 'posted', voided: false }]);
  });
});

describe('volver a poner un fijo que se terminó', () => {
  it('sigue donde iba, sin reclamar lo que cayó mientras tanto', async () => {
    const id = await make({ rule: { freq: 'month', startDate: '2026-06-20' } });
    await S().end(id);
    h.clock.setToday('2026-08-01');
    const m = await S().reopen(id);
    expect(m.value).toMatchObject({ status: 'active', overdueCount: 0, next: { dueDate: '2026-08-20' } });
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]).toMatchObject({ action: 'resume', message: 'audit.schedule.reopen', params: { skipped: 2 } });
    expect((await S().reopen(id)).auditActionId).toBeNull();
  });
});

describe('lo que se propone', () => {
  it('a lo que se dijo que no, no se insiste; y se puede volver a mirar', async () => {
    for (const month of ['03', '04', '05', '06']) await spend(185_000, `2026-${month}-05`, 'Internet de la casa');
    const [idea] = await S().suggest(ws);
    expect(idea).toMatchObject({ pattern: 'monthly', draft: { description: 'Internet de la casa' } });
    await S().dismiss(ws, idea!.key);
    expect(await S().suggest(ws)).toEqual([]);
    await S().dismiss(ws, idea!.key, false);
    expect(await S().suggest(ws)).toHaveLength(1);
  });

  it('reconoce lo que ya está anotado, sin enlazarlo', async () => {
    const id = await make();
    const light = await make({ description: 'Luz', amountMinor: 230_000, amountIsEstimate: true, rule: { freq: 'month', startDate: '2026-06-10' } });
    const net = await spend(185_000, '2026-06-07', 'Pago internet');
    const power = await spend(251_000, '2026-06-09', 'Luz');
    await spend(240_000, '2026-06-09', 'Supermercado');
    expect(await S().noted(ws)).toEqual([
      { scheduleId: id, dueDate: '2026-06-05', transaction: { id: net.id, date: '2026-06-07', amountMinor: 185_000, description: 'Pago internet' } },
      { scheduleId: light, dueDate: '2026-06-10', transaction: { id: power.id, date: '2026-06-09', amountMinor: 251_000, description: 'Luz' } },
    ]);
    expect(await countRows(h.driver, 'schedule_occurrences')).toBe(0);
    await S().link(id, '2026-06-05', net.id);
    expect((await S().noted(ws)).map((n) => n.scheduleId)).toEqual([light]);
  });

  it('un movimiento no se ofrece para dos fechas, ni lo que podría ser de cualquiera', async () => {
    await make();
    await make({ description: 'Cable' });
    await spend(185_000, '2026-06-06', 'Pago');
    expect(await S().noted(ws)).toEqual([]);
  });
});

describe('probar un cambio antes de guardarlo', () => {
  it('mover de día y de monto cambia la proyección, y el libro sigue igual', async () => {
    await S().create({ workspaceId: ws, kind: 'income', accountId: bank, amountMinor: 500_000, description: 'Sueldo', rule: { freq: 'month', startDate: '2026-06-30' } });
    const rent = await make({ description: 'Alquiler', amountMinor: 900_000, rule: { freq: 'month', startDate: '2026-06-28' } });
    const now = await h.cuadra.forecast.get(ws, { days: 30 });
    expect(now.lowest).toEqual({ date: '2026-06-28', balanceMinor: 100_000 });
    const later = await h.cuadra.forecast.get(ws, { days: 30, trying: { scheduleId: rent, rule: { days: [1] } } });
    expect(later.lowest).toEqual({ date: '2026-07-01', balanceMinor: 600_000 });
    const less = await h.cuadra.forecast.get(ws, { days: 30, trying: { scheduleId: rent, amountMinor: 700_000 } });
    expect(less.lowest.balanceMinor).toBe(300_000);
    expect((await S().get(rent)).rule.days).toEqual([28]);
    // Lo que se probó es lo que sale al guardarlo.
    await S().update(rent, { rule: { days: [1] } });
    expect((await h.cuadra.forecast.get(ws, { days: 30 })).points).toEqual(later.points);
  });

  it('una regla que no vale se rechaza igual que al guardar; un fijo que no está, también', async () => {
    const id = await make();
    expect(await codeOf(h.cuadra.forecast.get(ws, { days: 30, trying: { scheduleId: id, rule: { days: [40] } } }))).toBe('schedule_invalid');
    expect(await codeOf(h.cuadra.forecast.get(ws, { days: 30, trying: { scheduleId: 'nada', amountMinor: 1 } }))).toBe('not_found');
  });

  it('lo ya pagado este mes no vuelve a salir al moverlo', async () => {
    const id = await make();
    await S().post(id, '2026-06-05');
    const f = await h.cuadra.forecast.get(ws, { days: 30, trying: { scheduleId: id, rule: { days: [20] } } });
    expect(f.items.map((i) => i.dueDate)).toEqual([]); // el siguiente es el 20 de julio
  });
});

describe('apartados de un vistazo', () => {
  it('el total es lo apartado del Inicio', async () => {
    const a = (await h.cuadra.goals.create({ workspaceId: ws, accountId: bank, name: 'Marbete', initialMinor: 30_000 })).value;
    await h.cuadra.goals.create({ workspaceId: ws, accountId: bank, name: 'Viaje', initialMinor: 50_000 });
    const view = await h.cuadra.goals.overview(ws);
    expect(view).toMatchObject({ savedMinor: 80_000, open: [{ name: 'Marbete' }, { name: 'Viaje' }], closed: [] });
    expect((await h.cuadra.queries.dashboard(ws)).balance.reservedMinor).toBe(80_000);
    await h.cuadra.goals.close(a.id);
    expect(await h.cuadra.goals.overview(ws)).toMatchObject({ savedMinor: 50_000, closed: [{ name: 'Marbete' }] });
  });
});

describe('repartir lo que llegó', () => {
  let salary: Id;
  let trip: Id;
  beforeEach(async () => {
    salary = await make({ kind: 'income', description: 'Sueldo', amountMinor: 4_200_000, rule: { freq: 'month', days: [15, 31], startDate: '2026-06-15' } });
    await make({ description: 'Alquiler', amountMinor: 1_830_000, rule: { freq: 'month', startDate: '2026-06-25' } });
    trip = (await h.cuadra.goals.create({ workspaceId: ws, accountId: bank, name: 'Viaje' })).value.id;
  });
  const A = () => h.cuadra.allocation;

  it('sin nada recién llegado no propone nada', async () => {
    expect((await A().propose(ws)).arrival).toBeNull();
  });

  it('parte de lo que llegó y de lo que había; la primera vez no se inventa montos', async () => {
    const m = await S().post(salary, '2026-06-15');
    const p = await A().propose(ws);
    expect(p).toMatchObject({
      arrival: { transactionId: m.value.transaction.id, amountMinor: 4_200_000, accountId: bank, description: 'Sueldo' },
      beforeMinor: 1_000_000, until: '2026-06-30', outMinor: 1_830_000, baseMinor: 3_370_000,
      goals: [{ goalId: trip, name: 'Viaje', amountMinor: 0 }],
      savings: [{ accountId: savings, name: 'Ahorros', amountMinor: 0 }],
    });
    // La misma cifra que «Hasta que cobres».
    expect((await h.cuadra.payday.get(ws)).leftMinor).toBe(p.baseMinor);
  });

  it('aparta y pasa a ahorros en una sola acción, y deshacer deja el disponible igual', async () => {
    const m = await S().post(salary, '2026-06-15');
    const before = [await available(bank), await available(savings)];
    const actions = await countRows(h.driver, 'audit_log');
    const done = await A().apply(ws, {
      transactionId: m.value.transaction.id, fromAccountId: bank, goals: [{ goalId: trip, amountMinor: 300_000 }],
      savings: [{ accountId: savings, amountMinor: 200_000, description: 'Para ahorros' }],
    });
    expect(await countRows(h.driver, 'audit_log')).toBe(actions + 1);
    expect([await available(bank), await available(savings)]).toEqual([before[0]! - 500_000, 200_000]);
    expect((await A().propose(ws)).arrival).toBeNull();
    expect((await h.cuadra.payday.get(ws)).leftMinor).toBe(3_370_000 - 500_000);
    await A().undo(done.auditActionId!);
    expect([await available(bank), await available(savings)]).toEqual(before);
    expect((await h.cuadra.goals.get(trip)).savedMinor).toBe(0);
    expect((await A().propose(ws)).arrival).not.toBeNull();
    expect((await A().undo(done.auditActionId!)).auditActionId).toBeNull();
    await clean();
  });

  it('la vez siguiente propone lo de la pasada', async () => {
    const first = await S().post(salary, '2026-06-15');
    await A().apply(ws, { transactionId: first.value.transaction.id, fromAccountId: bank, goals: [{ goalId: trip, amountMinor: 300_000 }], savings: [{ accountId: savings, amountMinor: 200_000, description: 'Para ahorros' }] });
    h.clock.setToday('2026-06-30');
    await S().post(salary, '2026-06-30');
    expect(await A().propose(ws)).toMatchObject({ goals: [{ amountMinor: 300_000 }], savings: [{ amountMinor: 200_000 }] });
  });

  it('un apartado con fecha propone lo que toca este mes', async () => {
    await h.cuadra.goals.update(trip, { targetMinor: 600_000, targetDate: '2026-08-31' });
    await S().post(salary, '2026-06-15');
    expect((await A().propose(ws)).goals).toMatchObject([{ goalId: trip, amountMinor: 200_000 }]);
  });

  it('no reparte más de lo que hay, y si algo falla no queda nada a medias', async () => {
    const m = await S().post(salary, '2026-06-15');
    const input = { transactionId: m.value.transaction.id, fromAccountId: bank, goals: [{ goalId: trip, amountMinor: 5_000_000 }], savings: [{ accountId: savings, amountMinor: 200_001, description: 'Para ahorros' }] };
    await expect(A().apply(ws, input)).rejects.toMatchObject({ code: 'goal_exceeds_balance', details: { accountId: bank, availableMinor: 5_200_000 } });
    expect(await available(savings)).toBe(0);
    expect(await codeOf(A().apply(ws, { ...input, goals: [], savings: [] }))).toBe('invalid_amount');
  });

  it('«Ahora no» no vuelve a preguntar por ese ingreso', async () => {
    const m = await S().post(salary, '2026-06-15');
    await A().dismiss(ws, m.value.transaction.id);
    expect((await A().propose(ws)).arrival).toBeNull();
    // Pero se puede abrir a mano.
    expect((await A().propose(ws, { transactionId: m.value.transaction.id })).arrival).not.toBeNull();
  });

  it('lo que llegó hace días ya no se ofrece', async () => {
    await S().post(salary, '2026-06-15');
    h.clock.setToday('2026-06-22');
    expect((await A().propose(ws)).arrival).toBeNull();
  });
});
