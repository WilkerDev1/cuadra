// La lista de Fijos: en qué grupo va cada uno y en qué orden.
import type { ScheduleView } from '../../../core';

export type FixedGroupId = 'expense' | 'income' | 'transfer' | 'paused' | 'ended';
export interface FixedGroup {
  id: FixedGroupId;
  items: ScheduleView[];
}

const groupOf = (s: ScheduleView): FixedGroupId => (s.status === 'paused' ? 'paused' : s.status === 'active' ? s.kind : 'ended');
/** Lo atrasado primero; luego, por su próxima fecha y su nombre. */
const order = (a: ScheduleView, b: ScheduleView): number =>
  Number(b.overdueCount > 0) - Number(a.overdueCount > 0) || (a.next?.date ?? '9').localeCompare(b.next?.date ?? '9') || a.description.localeCompare(b.description, 'es');

export function groupFixed(list: readonly ScheduleView[]): FixedGroup[] {
  return (['expense', 'income', 'transfer', 'paused', 'ended'] as const).flatMap((id) => {
    const items = list.filter((s) => groupOf(s) === id).sort(order);
    return items.length === 0 ? [] : [{ id, items }];
  });
}

/** Una vez al mes: lo que cuesta y lo que pesa al mes son lo mismo, y no se dice dos veces. */
export const isMonthly = (s: Pick<ScheduleView, 'amountMinor' | 'monthlyMinor'>): boolean => s.amountMinor === s.monthlyMinor;

/** En pausa o terminado: ya no le toca nada. */
export const resting = (s: Pick<ScheduleView, 'status'>): boolean => s.status !== 'active';

/** Los días del mes en que cae, si es de los que se dicen por su día («cada 15 y último»). */
export const monthDays = (rule: Pick<ScheduleView['rule'], 'freq' | 'every' | 'days'>): readonly number[] | null => (rule.freq === 'month' && rule.every === 1 && rule.days !== null && rule.days.length > 0 ? rule.days : null);
