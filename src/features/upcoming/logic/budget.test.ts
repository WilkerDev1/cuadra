import { describe, expect, it } from 'vitest';
import type { BudgetMonth, BudgetProposal, BudgetRow, FieldOption } from '../../../core';
import { byNeed, proposedRows, shareOf, spentFilter, toneOf, untouched } from './budget';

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
