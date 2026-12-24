import { describe, expect, it } from 'vitest';
import type { AgendaItem, BudgetMonth, BudgetProposal, BudgetRow, FieldOption } from '../../../core';
import { aDay, barOf, byNeed, dayMarks, lenders, proposedRows, roughly, shareOf, shortOf, spentFilter, stillDue, toneOf, untouched } from './budget';

const row = (label: string, state: BudgetRow['state'], used: number, committed = 0): BudgetRow => ({ label, state, amountMinor: 1000, usedMinor: used, committedMinor: committed }) as BudgetRow;
const CAL = { monthStart: 1, weekStart: 1 } as const;

describe('presupuesto', () => {
  it('lo pasado va antes que lo justo, y lo justo antes que lo que va bien', () => {
    expect(byNeed([row('a', 'on_track', 900), row('b', 'over', 1200), row('c', 'at_risk', 500), row('d', 'on_track', 950)]).map((r) => r.label)).toEqual(['b', 'c', 'd', 'a']);
  });
  it('las devoluciones no pintan una barra al revés', () => {
    expect(shareOf(row('a', 'on_track', -200, 300))).toEqual({ value: 0, pending: 0.3 });
  });
  it('el color dice si se pasó o si va camino', () => {
    expect([row('a', 'over', 1), row('b', 'committed_over', 1), row('c', 'behind', 1)].map(toneOf)).toEqual(['over', 'warn', 'ok']);
  });
  it('a lo que aún no se ha gastado también se le puede poner tope: ni lo de entrada, ni lo retirado, ni lo que ya sale', () => {
    const option = (id: string, more: Partial<FieldOption> = {}): FieldOption => ({ id, label: id, color: null, active: true, appliesTo: 'out', ...more }) as FieldOption;
    const list = [option('super'), option('ropa'), option('sueldo', { appliesTo: 'in' }), option('vieja', { active: false }), option('regalos', { appliesTo: 'both' })];
    expect(untouched(list, [{ optionId: 'super' }, { optionId: null }]).map((r) => r.optionId)).toEqual(['ropa', 'regalos']);
  });
  it('lo propuesto se dice como si ya estuviera puesto, con lo gastado este mes y lo retocado', () => {
    const b = { month: '2026-06', out: { unbudgeted: [{ optionId: 'super', label: 'Supermercado', color: null, active: true, usedMinor: 30_000, committedMinor: 0 }, { optionId: 'casa', label: 'Alquiler', color: null, active: true, usedMinor: 0, committedMinor: 18_000 }] } } as unknown as BudgetMonth;
    const item = (optionId: string, amountMinor: number): BudgetProposal['items'][number] => ({ optionId, label: optionId, direction: 'out', amountMinor, currentMinor: 0 });
    const items = [item('super', 25_000), item('casa', 18_000), item('ropa', 5_000)];
    expect(proposedRows(b, items, {}).map((r) => [r.optionId, r.state, r.usedMinor, r.remainingMinor])).toEqual([['super', 'over', 30_000, -5_000], ['casa', 'on_track', 0, 0], ['ropa', 'on_track', 0, 5_000]]);
    expect(proposedRows(b, items, { super: 40_000, casa: 17_000 }).map((r) => [r.state, r.amountMinor, r.remainingMinor])).toEqual([['on_track', 40_000, 10_000], ['committed_over', 17_000, -1_000], ['on_track', 5_000, 5_000]]);
  });
  it('detrás de lo gastado están los movimientos hasta hoy; en un mes pasado, todos', () => {
    const b = { month: '2026-06', today: '2026-06-15', field: { id: 'cat', label: 'Categoría' } };
    expect(spentFilter(b, 'x', CAL)).toEqual({ period: { from: '2026-06-01', to: '2026-06-15' }, kinds: ['income', 'expense'], fields: [{ fieldId: 'cat', op: 'any_of', optionIds: ['x'] }] });
    expect(spentFilter({ ...b, month: '2026-05' }, 'x', CAL).period).toEqual({ from: '2026-05-01', to: '2026-05-31' });
    expect(spentFilter({ ...b, month: '2026-06' }, 'x', { monthStart: 25, weekStart: 1 }).period).toEqual({ from: '2026-05-25', to: '2026-06-15' });
  });
});

describe('la barra con su ritmo', () => {
  const bar = (usedMinor: number, committedMinor = 0, evenMinor: number | null = null) => barOf({ amountMinor: 1_000, usedMinor, committedMinor, evenMinor });
  it('lo gastado, lo que está por salir y a qué altura iría hoy', () => {
    expect(bar(400, 200, 500)).toEqual({ parts: [{ from: 0, to: 0.4, kind: 'used', over: false }, { from: 0.4, to: 0.6, kind: 'committed', over: false }], cap: 1, even: 0.5 });
  });
  it('lo que se pasa del tope se ve pasado', () => {
    expect(bar(1_250, 0, 800)).toEqual({ parts: [{ from: 0, to: 0.8, kind: 'used', over: false }, { from: 0.8, to: 1, kind: 'used', over: true }], cap: 0.8, even: 0.64 });
    expect(bar(900, 350).parts.map((p) => [p.kind, p.over])).toEqual([['used', false], ['committed', false], ['committed', true]]);
  });
  it('sin tope o con más devoluciones que gasto, vacía', () => {
    expect(barOf({ amountMinor: 0, usedMinor: 5, committedMinor: 0, evenMinor: null })).toEqual({ parts: [], cap: 1, even: null });
    expect(bar(-50).parts).toEqual([]);
  });
});

describe('los días bajo la barra', () => {
  it('van a la altura de lo que tocaría llevar ese día, con lo fijo por delante', () => {
    // 300 fijos y 700 repartidos en 30 días: el 15 tocarían 650.
    const marks = dayMarks({ amountMinor: 1_000, usedMinor: 500, committedMinor: 0, evenMinor: 650 }, 15, 30);
    expect(marks.map((m) => m.day)).toEqual([1, 8, 15, 22, 30]);
    expect(marks[0]!.at).toBeCloseTo(0.3 + 0.7 / 30, 6);
    expect(marks.at(-1)!.at).toBeCloseTo(1, 6);
    expect(marks.find((m) => m.today)).toEqual({ day: 15, at: 0.65, today: true });
  });
  it('los que pisan a hoy se quitan; el último día solo queda hoy', () => {
    expect(dayMarks({ amountMinor: 1_000, usedMinor: 0, committedMinor: 0, evenMinor: 700 }, 21, 30).map((m) => m.day)).toEqual([1, 8, 15, 21, 30]);
    expect(dayMarks({ amountMinor: 1_000, usedMinor: 0, committedMinor: 0, evenMinor: 1_000 }, 30, 30)).toEqual([{ day: 30, at: 1, today: true }]);
    expect(dayMarks({ amountMinor: 1_000, usedMinor: 0, committedMinor: 0, evenMinor: null }, null, 30)).toEqual([]);
  });
});

describe('lo que falta por salir', () => {
  const b = { field: { id: 'cat' }, out: { rows: [{ optionId: 'luz' }, { optionId: 'casa' }] } } as unknown as BudgetMonth;
  const of = (id: string, optionId: string) => ({ id, values: { cat: { type: 'list' as const, optionId } } });
  const due = (scheduleId: string | null, amountMinor: number, more: Partial<AgendaItem> = {}) => ({ source: 'schedule', kind: 'expense', scheduleId, amountMinor, ...more }) as AgendaItem;
  it('solo lo de las categorías con tope, de más a menos', () => {
    const items = [due('a', 50), due('b', 900), due('c', 700), due('a', 60, { kind: 'transfer' }), due('a', 70, { kind: 'income' }), due(null, 80, { source: 'debt' })];
    expect(stillDue(items, [of('a', 'luz'), of('b', 'casa'), of('c', 'cine')], b).map((i) => i.amountMinor)).toEqual([900, 50]);
    expect(stillDue(items, [of('a', 'luz')], { ...b, field: null })).toEqual([]);
  });
});

describe('la que no va a alcanzar', () => {
  const r = { amountMinor: 100, usedMinor: 90, committedMinor: 0, evenMinor: 60 };
  it('lo que se adelantó al ritmo va aparte; si alcanza, no se señala', () => {
    expect(barOf({ ...r, state: 'at_risk' }).parts).toEqual([{ from: 0, to: 0.6, kind: 'used', over: false }, { from: 0.6, to: 0.9, kind: 'used', over: false, ahead: true }]);
    expect(barOf({ ...r, state: 'on_track' }).parts).toEqual([{ from: 0, to: 0.9, kind: 'used', over: false }]);
  });
  it('con lo que está por salir se pasa: cada tramo con lo suyo', () => {
    expect(barOf({ ...r, committedMinor: 35, state: 'committed_over' }).parts.map((p) => [p.kind, p.over, p.ahead ?? false])).toEqual([['used', false, false], ['used', false, true], ['committed', false, true], ['committed', true, false]]);
  });
});

describe('lo que se calcula a futuro', () => {
  it('se dice en redondo', () => {
    expect([619_917, 1_360_083, 84_530, 7_750, 50, 123_456_789].map((n) => roughly(n, 2))).toEqual([620_000, 1_360_000, 84_500, 7_800, 50, 123_000_000]);
    expect(roughly(6_199, 0)).toBe(6_200);
    expect(roughly(0, 2)).toBe(0);
  });
  it('lo que toca al día se redondea hacia abajo: quien se atiene a eso no se pasa', () => {
    expect([255_250, 7_750, 18_750, 50_000, 101_000_000, 60, 0, -500].map((n) => aDay(n, 2))).toEqual([250_000, 7_700, 18_000, 50_000, 100_000_000, 60, 0, 0]);
    expect(aDay(2_552, 0)).toBe(2_500);
  });
});

describe('de dónde sacar lo que falta', () => {
  const full = (label: string, amountMinor: number, usedMinor: number, more: Partial<BudgetRow> = {}): BudgetRow => ({ optionId: label, label, direction: 'out', active: true, state: 'on_track', amountMinor, usedMinor, committedMinor: 0, projectedMinor: null, evenMinor: null, ...more }) as BudgetRow;
  const food = full('comida', 1_000, 1_130, { state: 'over' });
  it('lo que falta: lo que se pasó o lo que se pasaría a este paso', () => {
    expect(shortOf(food)).toBe(130);
    expect(shortOf(full('x', 1_000, 800, { projectedMinor: 1_200, state: 'at_risk' }))).toBe(200);
    expect(shortOf(full('x', 1_000, 800))).toBe(0);
    expect(shortOf(full('x', 1_000, 1_800, { direction: 'in' }))).toBe(0);
  });
  it('en redondo, primero las que lo cubren enteras; nunca de otra que va justa', () => {
    const rows = [food, full('ropa', 500, 0), full('gasolina', 2_000, 700, { projectedMinor: 1_950 }), full('salidas', 900, 850, { state: 'at_risk' }), full('regalos', 300, 295), full('salud', 800, 100)];
    expect(lenders(rows, food, 100).map((l) => [l.row.label, l.giveMinor])).toEqual([['salud', 200], ['ropa', 200]]);
    expect(lenders(rows, food, 50).map((l) => [l.row.label, l.giveMinor])).toEqual([['salud', 150], ['ropa', 150], ['gasolina', 50]]);
    expect(lenders(rows, full('ropa', 500, 0), 100)).toEqual([]);
  });
});
