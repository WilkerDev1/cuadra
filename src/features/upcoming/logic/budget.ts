// Presupuesto: cómo se lee cada categoría y qué movimientos hay detrás de su cifra.
import { monthRange, paceOf, type BudgetMonth, type BudgetProposal, type BudgetRow, type FieldOption, type Id, type PeriodRules, type TxFilter, type UnbudgetedRow } from '../../../core';

/** Qué parte del tope se fue y qué parte ya tiene dueño. */
export function shareOf(r: Pick<BudgetRow, 'amountMinor' | 'usedMinor' | 'committedMinor'>): { value: number; pending: number } {
  if (r.amountMinor <= 0) return { value: 0, pending: 0 };
  return { value: Math.max(0, r.usedMinor) / r.amountMinor, pending: Math.max(0, r.committedMinor) / r.amountMinor };
}

export const toneOf = (r: Pick<BudgetRow, 'state'>): 'ok' | 'warn' | 'over' => (r.state === 'over' ? 'over' : r.state === 'committed_over' || r.state === 'at_risk' ? 'warn' : 'ok');

/** Lo que más pide mirarse, primero: lo pasado, lo que no alcanza, lo que va justo. */
const RANK = ['over', 'committed_over', 'at_risk', 'behind', 'on_track', 'reached'];
export const byNeed = (rows: readonly BudgetRow[]): BudgetRow[] => [...rows].sort((a, b) => RANK.indexOf(a.state) - RANK.indexOf(b.state) || shareOf(b).value - shareOf(a).value);

/**
 * Los topes propuestos, dichos como si ya estuvieran puestos: las mismas filas y la misma cuenta que después de ponerlos.
 * `caps` es lo retocado. Sin ritmo: eso lo dice el mes cuando el tope existe.
 */
export function proposedRows(b: Pick<BudgetMonth, 'month' | 'out'>, items: BudgetProposal['items'], caps: Readonly<Record<Id, number>>): BudgetRow[] {
  const spent = new Map(b.out.unbudgeted.map((r) => [r.optionId, r]));
  return items.map(({ optionId, label, direction, amountMinor: proposed }) => {
    const r = spent.get(optionId);
    const amountMinor = caps[optionId] ?? proposed;
    const usedMinor = r?.usedMinor ?? 0;
    const committedMinor = r?.committedMinor ?? 0;
    const pace = paceOf({ direction, amountMinor, usedMinor, committedMinor, looseMinor: 0, looseCount: 0, dayOfMonth: null, daysInMonth: 30 });
    return { ...pace, optionId, label, direction, amountMinor, usedMinor, committedMinor, color: r?.color ?? null, active: true, fromMonth: b.month, remainingMinor: amountMinor - usedMinor - committedMinor };
  });
}

/** Las categorías de gasto que no salen en ninguna lista del mes: sin esto, solo se le pondría tope a lo ya gastado. */
export function untouched(options: readonly FieldOption[], shown: readonly { optionId: Id | null }[]): UnbudgetedRow[] {
  const has = new Set(shown.map((r) => r.optionId));
  return options
    .filter((o) => o.active && o.appliesTo !== 'in' && !has.has(o.id))
    .map((o) => ({ optionId: o.id, label: o.label, color: o.color, active: true, usedMinor: 0, committedMinor: 0 }));
}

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
