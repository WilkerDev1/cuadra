// Cuándo empieza el mes y la semana en un espacio (Ajustes → Períodos): lo mismo en cada consulta.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Cuadra } from '../index';
import type { Id } from '../types';
import { codeOf } from './movements.testkit';

let h: TestCuadra; // hoy es lunes 2026-06-15
let c: Cuadra;
let ws: Id;
let bank: Id;
let category: Id;
let food: Id;

beforeEach(async () => {
  h = await createTestCuadra();
  c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Casa', currency: { code: 'DOP', minorDigits: 2 } })).value.id;
  bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
  const field = (await c.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', role: 'category', options: [{ label: 'Comida', appliesTo: 'out' }] })).value;
  category = field.id;
  food = field.options[0]!.id;
  // Del 25 de mayo al 24 de junio caen las de 200 y 400; en junio de calendario, las de 400 y 800.
  for (const [date, amountMinor] of [['2026-05-24', 100_00], ['2026-05-25', 200_00], ['2026-06-10', 400_00]] as const) {
    await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor, date, description: 'Súper', values: { [category]: { type: 'list', optionId: food } } });
  }
});
afterEach(async () => {
  await h.driver.close();
});

const thisMonth = { filter: { period: { preset: 'this_month' } } } as const;
const out = async () => (await c.queries.listTransactions(ws, thisMonth)).totals.outMinor;

describe('el mes de un espacio', () => {
  it('sin tocar nada, el del calendario', async () => {
    expect(await out()).toBe(400_00);
    expect((await c.queries.home(ws)).month.outMinor).toBe(400_00);
  });

  it('del 25 al 24, en todas las consultas', async () => {
    await c.settings.setWs(ws, 'period.monthStart', 25);
    expect(await out()).toBe(600_00);
    expect((await c.queries.totals(ws, thisMonth.filter)).outMinor).toBe(600_00);
    expect((await c.queries.listByDay(ws, thisMonth)).items.map((d) => d.date)).toEqual(['2026-06-10', '2026-05-25']);
    const home = await c.queries.home(ws);
    expect([home.month.outMinor, home.previousMonth.outMinor]).toEqual([600_00, 100_00]);
    const dash = await c.queries.dashboard(ws);
    expect(dash.period).toMatchObject({ from: '2026-05-25', to: '2026-06-24' });
    expect(dash.period.totals.outMinor).toBe(600_00);
    // Va por el día 22 del mes: se compara con los 22 primeros del anterior, y lo del 20 de mayo cayó después.
    expect(dash.previousPeriod).toMatchObject({ from: '2026-04-25', to: '2026-05-24', through: '2026-05-16', totals: { outMinor: 0 } });
    const before = await c.queries.dashboard(ws, { period: { preset: 'last_month' } });
    expect([before.period.from, before.period.to, before.period.totals.outMinor]).toEqual(['2026-04-25', '2026-05-24', 100_00]);
    const byMonth = await c.queries.summarize(ws, { filter: {}, groupBy: { by: 'period', unit: 'month' } });
    expect(byMonth.groups.map((g) => [g.key, g.outMinor])).toEqual([['2026-05', 100_00], ['2026-06', 600_00]]);
    const series = await c.queries.balanceSeries(ws, { period: { preset: 'all' }, unit: 'month' });
    expect(series).toEqual([{ key: '2026-05', balanceMinor: -100_00 }, { key: '2026-06', balanceMinor: -700_00 }]);
  });

  it('el presupuesto cuenta el mismo mes, y el día del mes va desde que empezó', async () => {
    await c.settings.setWs(ws, 'period.monthStart', 25);
    await c.budgets.set(ws, { optionId: food, amountMinor: 1_000_00 });
    const month = await c.budgets.month(ws);
    expect(month).toMatchObject({ month: '2026-06', daysLeft: 10 });
    expect(month.out.rows[0]).toMatchObject({ usedMinor: 600_00, remainingMinor: 400_00 });
    // Quedan 400 para diez días.
    expect(month.out.rows[0]?.perDayMinor).toBe(40_00);
    expect((await c.budgets.month(ws, '2026-05')).out.unbudgeted[0]?.usedMinor).toBe(100_00);
  });

  it('cambiar por lotes lo de «este mes» toca lo que se ve en «este mes»', async () => {
    await c.settings.setWs(ws, 'period.monthStart', 25);
    const { value } = await c.bulk.reclassify({ workspaceId: ws, select: thisMonth, set: { [category]: null } });
    expect(value.changed).toBe(2);
  });

  it('otro espacio sigue con el suyo', async () => {
    const other = (await c.workspaces.create({ name: 'Negocio', currency: { code: 'DOP', minorDigits: 2 } })).value.id;
    await c.settings.setWs(ws, 'period.monthStart', 25);
    expect((await c.queries.dashboard(other)).period).toMatchObject({ from: '2026-06-01', to: '2026-06-30' });
  });

  it('la semana desde el domingo', async () => {
    const week = { period: { preset: 'this_week' } } as const;
    await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 50_00, date: '2026-06-14', description: 'Pan', values: {} });
    expect((await c.queries.totals(ws, week)).outMinor).toBe(0);
    await c.settings.setWs(ws, 'period.weekStart', 7);
    expect((await c.queries.totals(ws, week)).outMinor).toBe(50_00);
  });
});

describe('cambiarlo', () => {
  it('queda en el historial, una vez y solo si cambia', async () => {
    await c.settings.setWs(ws, 'period.monthStart', 1);
    await c.settings.setWs(ws, 'period.monthStart', 25);
    await c.settings.setWs(ws, 'period.monthStart', 25);
    await c.settings.setWs(ws, 'nav.bar', ['home', 'movements']);
    const log = (await c.audit.list(ws, {})).items.filter((e) => e.message === 'audit.workspace.periods');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ params: { name: 'Casa' }, changes: [{ path: 'setting:period.monthStart', old: 1, new: 25 }] });
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('cambiar desde qué monto avisa una señal queda en el historial, con lo de antes', async () => {
    await c.settings.setWs(ws, 'signals.minMinor', 50_000);
    await c.settings.setWs(ws, 'signals.minMinor', 50_000);
    const log = (await c.audit.list(ws, {})).items.filter((e) => e.message === 'audit.workspace.signals');
    expect(log).toHaveLength(1);
    expect(log[0]).toMatchObject({ params: { name: 'Casa' }, changes: [{ path: 'setting:signals.minMinor', old: 0, new: 50_000 }] });
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('un día que no todos los meses tienen no vale', async () => {
    for (const bad of [0, 29, 1.5]) expect(await codeOf(c.settings.setWs(ws, 'period.monthStart', bad))).toBe('invalid_setting');
    expect(await codeOf(c.settings.setWs(ws, 'period.weekStart', 3 as 1))).toBe('invalid_setting');
  });
});
