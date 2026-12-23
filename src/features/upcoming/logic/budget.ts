// Presupuesto: cómo se lee cada categoría y qué movimientos hay detrás de su cifra.
import { monthRange, type BudgetMonth, type BudgetRow, type Id, type PeriodRules, type TxFilter } from '../../../core';

/** Qué parte del tope se fue y qué parte ya tiene dueño. */
export function shareOf(r: Pick<BudgetRow, 'amountMinor' | 'usedMinor' | 'committedMinor'>): { value: number; pending: number } {
  if (r.amountMinor <= 0) return { value: 0, pending: 0 };
  return { value: Math.max(0, r.usedMinor) / r.amountMinor, pending: Math.max(0, r.committedMinor) / r.amountMinor };
}

export const toneOf = (r: Pick<BudgetRow, 'state'>): 'ok' | 'warn' | 'over' => (r.state === 'over' ? 'over' : r.state === 'committed_over' || r.state === 'at_risk' ? 'warn' : 'ok');

/** Lo que más pide mirarse, primero: lo pasado, lo que no alcanza, lo que va justo. */
const RANK = ['over', 'committed_over', 'at_risk', 'behind', 'on_track', 'reached'];
export const byNeed = (rows: readonly BudgetRow[]): BudgetRow[] => [...rows].sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state) || shareOf(b).value - shareOf(a).value);

/** Los movimientos que suman lo gastado: los del mes hasta hoy, que es lo que cuenta `usedMinor`. */
export function spentFilter(b: Pick<BudgetMonth, 'month' | 'today' | 'field'>, optionId: Id | null, rules: PeriodRules): TxFilter {
  const { from, to } = monthRange(b.month, rules);
  const upTo = from <= b.today && b.today < to ? b.today : to;
  return {
    period: { from, to: upTo },
    kinds: ['income', 'expense'],
    ...(b.field === null ? {} : { fields: [optionId === null ? { fieldId: b.field.id, op: 'empty' as const } : { fieldId: b.field.id, op: 'any_of' as const, optionIds: [optionId] }] }),
  };
}
