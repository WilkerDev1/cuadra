// Cómo se llama un cierre: por su mes si acaba con él; si no, por el día.
import type { IsoDate } from '../../core';
import { useToday } from '../../app/state/day';
import { useT } from '../../i18n';
import { formatDate, formatMonthOf } from '../../i18n/format';
import { isMonthEnd } from './logic';

export function useClosingName(): (throughDate: IsoDate) => string {
  const t = useT();
  const today = useToday();
  return (throughDate) => (isMonthEnd(throughDate) ? formatMonthOf(throughDate.slice(0, 7), today) : t('closing.until', { date: formatDate(throughDate) }));
}

/** El primer y el último día de `AAAA-MM`. */
export function monthSpan(month: string): { from: IsoDate; to: IsoDate } {
  const [y = 0, m = 1] = month.split('-').map(Number);
  return { from: `${month}-01`, to: new Date(Date.UTC(y, m, 0)).toISOString().slice(0, 10) };
}

const shift = (iso: IsoDate, days: number): IsoDate => new Date(Date.parse(`${iso}T12:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);
export const dayBefore = (iso: IsoDate): IsoDate => shift(iso, -1);
export const dayAfter = (iso: IsoDate): IsoDate => shift(iso, 1);
