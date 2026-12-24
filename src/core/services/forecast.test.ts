// Proyección: cada cifra tiene que salir de sumar a mano lo que se ve en la agenda.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { addDays } from '../dates';
import { MAX_MINOR } from '../money';
import type { Forecast, Id } from '../types';
import { prng } from './ledger.fixture';
import { balanceOf, codeOf, seedAccount, seedField, seedWorkspace } from './movements.testkit';
import type { CreateScheduleInput } from './schedules';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
const F = () => h.cuadra.forecast;

beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 100_000, direction: 'in', date: '2026-01-01' });
});
afterEach(() => h.driver.close());

const fixed = async (over: Partial<CreateScheduleInput>) =>
  (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 1_000, description: 'Fijo', rule: { freq: 'month', startDate: '2026-07-01' }, ...over })).value.id;
const at = (f: Forecast, date: string) => f.points.find((p) => p.date === date)!;

describe('proyección', () => {
  it('sin nada por venir: una recta, un punto por día', async () => {
    const f = await F().get(ws, { days: 30 });
    expect(f).toMatchObject({ from: '2026-06-15', to: '2026-07-15', startMinor: 100_000, endMinor: 100_000, lowest: { date: '2026-06-15', balanceMinor: 100_000 }, firstNegative: null, items: [], approximate: false });
    expect(f.points.map((p) => p.date)).toEqual(Array.from({ length: 31 }, (_, i) => addDays('2026-06-15', i)));
    expect((await F().get(ws, { days: 90 })).points).toHaveLength(91);
  });

  it('lo anotado con fecha futura entra en su día, una sola vez, aunque venga de un fijo adelantado', async () => {
    const id = await fixed({ amountMinor: 30_000 });
    await h.cuadra.schedules.post(id, '2026-07-01');
    await h.cuadra.transactions.create({ accountId: cash, kind: 'income', amountMinor: 5_000, date: '2026-06-20', description: 'Cobro' });
    expect(await balanceOf(h.driver, cash)).toBe(75_000);
    const f = await F().get(ws, { days: 30 });
    expect([f.startMinor, at(f, '2026-06-19').balanceMinor, at(f, '2026-06-20').balanceMinor, at(f, '2026-07-01').balanceMinor, f.endMinor]).toEqual([100_000, 100_000, 105_000, 75_000, 75_000]);
    expect(at(f, '2026-07-01')).toMatchObject({ inMinor: 0, outMinor: 30_000 });
  });

  it('lo atrasado cuenta hoy; lo omitido, lo pausado y lo terminado, no', async () => {
    const late = await fixed({ amountMinor: 1_000, rule: { freq: 'month', startDate: '2026-05-01' } });
    const paused = await fixed({ amountMinor: 7, rule: { freq: 'month', startDate: '2026-06-01' } });
    const ended = await fixed({ amountMinor: 7, rule: { freq: 'month', startDate: '2026-06-01' } });
    await h.cuadra.schedules.pause(paused);
    await h.cuadra.schedules.end(ended);
    let f = await F().get(ws, { days: 30 });
    expect(f.points[0]).toEqual({ date: '2026-06-15', balanceMinor: 98_000, inMinor: 0, outMinor: 2_000 });
    expect(f.endMinor).toBe(97_000);
    await h.cuadra.schedules.skip(late, '2026-05-01');
    f = await F().get(ws, { days: 30 });
    expect(f.points[0]!.balanceMinor).toBe(99_000);
  });

  it('un atraso en pausa sigue sin contar al cerrar su mes: ni en la proyección, ni en lo que queda, ni en el presupuesto del día', async () => {
    const paused = await fixed({ amountMinor: 7_000, rule: { freq: 'month', startDate: '2026-05-01' } });
    await fixed({ kind: 'income', amountMinor: 50_000, description: 'Sueldo', rule: { freq: 'month', startDate: '2026-06-30' } });
    await h.cuadra.schedules.pause(paused);
    const seen = async () => ({
      balance: (await F().get(ws, { days: 30 })).points[0]!.balanceMinor,
      left: (await h.cuadra.payday.get(ws)).leftMinor,
      reasons: (await h.cuadra.schedules.agenda(ws, { from: '2026-06-15', to: '2026-06-20' })).map((i) => i.reason),
    });
    const before = await seen();
    expect(before).toEqual({ balance: 100_000, left: 100_000, reasons: ['paused', 'paused'] });
    await h.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await seen()).toEqual(before);
  });

  it('dice cuándo se pone en rojo y cuál es el peor día', async () => {
    await fixed({ amountMinor: 120_000, rule: { freq: 'month', startDate: '2026-06-28' } });
    await fixed({ kind: 'income', amountMinor: 200_000, amountIsEstimate: true, rule: { freq: 'month', startDate: '2026-06-30' } });
    const f = await F().get(ws, { days: 30 });
    expect(f).toMatchObject({ firstNegative: '2026-06-28', lowest: { date: '2026-06-28', balanceMinor: -20_000 }, endMinor: 180_000, approximate: true });
  });

  it('las transferencias no cambian el total pero sí cada cuenta', async () => {
    await fixed({ kind: 'transfer', toAccountId: bank, amountMinor: 40_000 });
    await h.cuadra.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 1_000, date: '2026-06-20', description: 'Retiro' });
    const all = await F().get(ws, { days: 30 });
    expect(new Set(all.points.map((p) => p.balanceMinor))).toEqual(new Set([100_000]));
    expect(all.points.every((p) => p.inMinor === 0 && p.outMinor === 0)).toBe(true);
    const c = await F().get(ws, { days: 30, accountIds: [cash] });
    const b = await F().get(ws, { days: 30, accountIds: [bank] });
    expect([c.endMinor, b.endMinor]).toEqual([61_000, 39_000]);
    expect(b.firstNegative).toBe('2026-06-20');
    expect((await F().get(ws, { days: 30, accountIds: [cash, bank] })).points).toEqual(all.points);
    expect((await F().get(ws, { days: 30, accountIds: [] })).endMinor).toBe(0);
    expect(await codeOf(F().get(ws, { days: 30, accountIds: ['otra'] }))).toBe('not_found');
  });

  it('una deuda con vencimiento cuenta por lo que no cubren sus fijos, y solo en el total', async () => {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', dueDate: '2026-07-10', initial: { amountMinor: 50_000 } })).value.id;
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Cliente', dueDate: '2026-06-01', initial: { amountMinor: 9_000 } });
    await fixed({ debtId: debt, amountMinor: 20_000 });
    const f = await F().get(ws, { days: 30 });
    expect(f.points[0]!.balanceMinor).toBe(109_000);
    expect([at(f, '2026-07-01').outMinor, at(f, '2026-07-10').outMinor, f.endMinor]).toEqual([20_000, 30_000, 59_000]);
    expect((await F().get(ws, { days: 30, accountIds: [cash] })).endMinor).toBe(80_000);
  });

  it('un fijo en pausa no cubre la deuda que paga: sigue contando entera', async () => {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Coop', dueDate: '2026-06-10', initial: { amountMinor: 5_000, date: '2026-05-01' } })).value.id;
    const id = await fixed({ debtId: debt, amountMinor: 5_000, rule: { freq: 'month', startDate: '2026-06-05', endDate: '2026-06-30' } });
    const items = async () => (await F().get(ws, { days: 30 })).items.map((i) => [i.source, i.amountMinor]);
    expect(await items()).toEqual([['schedule', 5_000]]);
    await h.cuadra.schedules.pause(id);
    expect(await items()).toEqual([['debt', 5_000]]);
    expect((await F().get(ws, { days: 30 })).endMinor).toBe(95_000);
  });

  it('un fijo con el monto máximo no revienta la proyección ni el resumen del mes', async () => {
    await fixed({ amountMinor: MAX_MINOR, rule: { freq: 'day', startDate: '2026-06-16' } });
    expect((await F().get(ws, { days: 90 })).endMinor).toBe(-MAX_MINOR);
    expect((await F().monthly(ws)).outMinor).toBe(MAX_MINOR);
  });

  it('identidad: cumplir lo proyectado da exactamente el saldo proyectado', async () => {
    const rnd = prng(11);
    const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
    for (let i = 0; i < 12; i += 1) {
      const kind = (['income', 'expense', 'transfer'] as const)[int(0, 2)]!;
      const freq = (['day', 'week', 'month'] as const)[int(0, 2)]!;
      await fixed({
        kind, accountId: cash, ...(kind === 'transfer' ? { toAccountId: bank } : {}), amountMinor: int(1, 9_000), description: `F${i}`,
        rule: { freq, every: freq === 'day' ? int(3, 9) : 1, weekend: (['keep', 'before', 'after'] as const)[int(0, 2)]!, startDate: addDays('2026-05-20', int(0, 60)) },
      });
    }
    const plan = await F().get(ws, { days: 60 });
    const planCash = await F().get(ws, { days: 60, accountIds: [cash] });
    const refs = plan.items.map((i) => ({ scheduleId: i.scheduleId!, dueDate: i.dueDate }));
    for (let i = 0; i < refs.length; i += 1) expect(plan.items[i]!.source).toBe('schedule');
    expect((await h.cuadra.schedules.postMany(ws, refs)).value.failed).toEqual([]);
    expect(await balanceOf(h.driver, cash)).toBe(planCash.endMinor);
    expect((await balanceOf(h.driver, cash)) + (await balanceOf(h.driver, bank))).toBe(plan.endMinor);
    // Ya anotado, la proyección es la misma salvo por lo atrasado, que ahora está en el saldo de hoy.
    const after = await F().get(ws, { days: 60 });
    expect(after.points.map((p) => p.balanceMinor)).toEqual(plan.points.map((p) => p.balanceMinor));
  });
});

describe('el mes de un vistazo', () => {
  it('prorratea cada frecuencia y separa lo que debo de lo que me deben', async () => {
    await fixed({ kind: 'income', amountMinor: 2_000_000, rule: { freq: 'month', days: [15, 31], startDate: '2026-06-15' } });
    await fixed({ amountMinor: 1_200_000, description: 'Seguro', rule: { freq: 'year', startDate: '2026-09-01' } });
    await fixed({ amountMinor: 10_000, description: 'Agua', amountIsEstimate: true, rule: { freq: 'week', startDate: '2026-06-20' } });
    await fixed({ kind: 'transfer', toAccountId: bank, amountMinor: 999 });
    await h.cuadra.schedules.pause(await fixed({ amountMinor: 999 }));
    await fixed({ amountMinor: 999, rule: { freq: 'month', startDate: '2026-05-01', maxTimes: 1 } });
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'A', initial: { amountMinor: 700 } });
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'B', initial: { amountMinor: 300 } });
    const paid = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'C', initial: { amountMinor: 10 } })).value.id;
    await h.cuadra.debts.addPayment(paid, { accountId: cash, amountMinor: 25 });
    const m = await F().monthly(ws);
    expect(m).toMatchObject({ inMinor: 4_000_000, outMinor: 143_452, outYearlyMinor: 1_721_429, netMinor: 3_856_548, oweMinor: 700, owedMinor: 300, approximate: true });
    expect(m.items.map((i) => [i.description, i.monthlyMinor])).toEqual([['Fijo', 4_000_000], ['Seguro', 100_000], ['Agua', 43_452]]);
  });
});

describe('estructura: fijos y campos', () => {
  it('archivar una cuenta con fijos en marcha avisa', async () => {
    await fixed({});
    await fixed({ kind: 'transfer', accountId: bank, toAccountId: cash });
    await h.cuadra.schedules.end(await fixed({}));
    expect((await h.cuadra.accounts.archive(cash)).warnings).toEqual([{ code: 'account_has_schedules', accountId: cash, count: 2 }]);
    expect((await h.cuadra.accounts.archive(await seedAccount(h, ws))).warnings).toEqual([]);
  });

  it('un campo u opción que usa un fijo no se borra; fusionar opciones cambia también los fijos', async () => {
    const f = await seedField(h, ws, { key: 'categoria', type: 'list', options: ['Luz', 'Electricidad', 'Otra'] });
    const [luz, elec] = [f.options['Luz']!, f.options['Electricidad']!];
    const id = await fixed({ values: { [f.id]: { type: 'list', optionId: luz } } });
    expect(await h.cuadra.fields.usage(f.id)).toEqual({ total: 0, active: 0, voided: 0, elsewhere: true });
    expect(await codeOf(h.cuadra.fields.delete(f.id))).toBe('field_in_use');
    expect(await codeOf(h.cuadra.fields.deleteOption(luz))).toBe('option_in_use');
    await h.cuadra.fields.deleteOption(f.options['Otra']!);
    await h.cuadra.fields.mergeOptions(luz, elec);
    expect(await h.cuadra.schedules.get(id)).toMatchObject({ values: { [f.id]: { type: 'list', optionId: elec } }, issue: null });
    expect((await h.cuadra.audit.forEntity('schedule', id))[0]).toMatchObject({ action: 'merge', changes: expect.arrayContaining([{ entityId: id, path: `field:${f.id}`, old: luz, new: elec }]) });
    expect((await h.cuadra.schedules.post(id, '2026-07-01')).value.transaction.values).toEqual({ [f.id]: { type: 'list', optionId: elec } });
  });
});

describe('lo que hace cada línea', () => {
  it('el saldo de cada día es el de antes más lo que dicen sus líneas; mover entre cuentas no cuenta y poner en un san sí', async () => {
    await fixed({ description: 'Alquiler', amountMinor: 9_000, rule: { freq: 'month', startDate: '2026-06-20' } });
    await fixed({ description: 'Venta', kind: 'income', amountMinor: 5_000, rule: { freq: 'month', startDate: '2026-06-20' } });
    await fixed({ description: 'Ahorro', kind: 'transfer', toAccountId: bank, amountMinor: 3_000, rule: { freq: 'month', startDate: '2026-06-20' } });
    await h.cuadra.sans.create({ workspaceId: ws, name: 'San', accountId: cash, quotaMinor: 1_000, numbers: 10, mine: [7], freq: 'month', startDate: '2026-06-21' });
    const f = await F().get(ws, { days: 30 });
    expect(Object.fromEntries(f.items.map((i) => [i.description, i.netMinor]))).toMatchObject({ Alquiler: -9_000, Venta: 5_000, Ahorro: 0, San: -1_000 });
    for (const [i, p] of f.points.entries()) {
      const net = f.items.filter((x) => (x.date < f.from ? f.from : x.date) === p.date).reduce((n, x) => n + x.netMinor, 0);
      expect(p.balanceMinor).toBe((i === 0 ? f.startMinor : f.points[i - 1]!.balanceMinor) + net);
    }
  });
});

describe('el día más cargado', () => {
  it('suma lo que sale ese día y no cuenta lo de hoy, que ya no se mueve', async () => {
    await fixed({ description: 'Alquiler', amountMinor: 9_000, rule: { freq: 'month', startDate: '2026-07-01' } });
    await fixed({ description: 'Nómina', amountMinor: 8_000, rule: { freq: 'month', startDate: '2026-07-10' } });
    await fixed({ description: 'Préstamo', amountMinor: 7_000, rule: { freq: 'month', startDate: '2026-07-10' } });
    await fixed({ description: 'Venta', kind: 'income', amountMinor: 50_000, rule: { freq: 'month', startDate: '2026-07-10' } });
    expect((await F().get(ws, { days: 30 })).crowded).toEqual({ date: '2026-07-10', outMinor: 15_000, count: 2 });
    await fixed({ description: 'Hoy uno', amountMinor: 20_000, rule: { freq: 'month', startDate: '2026-06-15' } });
    await fixed({ description: 'Hoy dos', amountMinor: 20_000, rule: { freq: 'month', startDate: '2026-06-15' } });
    expect((await F().get(ws, { days: 30 })).crowded).toBeNull(); // ahora pesa menos de la cuarta parte
  });
});
