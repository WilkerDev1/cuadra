import { describe, expect, it } from 'vitest';
import type { BudgetRow } from '../../../core';
import { byNeed, shareOf, spentFilter, toneOf } from './budget';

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
  it('detrás de lo gastado están los movimientos hasta hoy; en un mes pasado, todos', () => {
    const b = { month: '2026-06', today: '2026-06-15', field: { id: 'cat', label: 'Categoría' } };
    expect(spentFilter(b, 'x', CAL)).toEqual({ period: { from: '2026-06-01', to: '2026-06-15' }, kinds: ['income', 'expense'], fields: [{ fieldId: 'cat', op: 'any_of', optionIds: ['x'] }] });
    expect(spentFilter({ ...b, month: '2026-05' }, 'x', CAL).period).toEqual({ from: '2026-05-01', to: '2026-05-31' });
    expect(spentFilter({ ...b, month: '2026-06' }, 'x', { monthStart: 25, weekStart: 1 }).period).toEqual({ from: '2026-05-25', to: '2026-06-15' });
  });
});
