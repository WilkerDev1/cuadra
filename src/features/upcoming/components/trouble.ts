import { blockText } from '../../../app/data/blockText';
import type { ScheduleView } from '../../../core';
import { useT } from '../../../i18n';
import { resting } from '../logic/fixed';

/** Qué le pasa a este fijo, si le pasa algo: lo que impide registrarlo o cuántas fechas esperan. */
export function useTrouble(): (s: ScheduleView) => string | null {
  const t = useT();
  return (s) => (resting(s) ? null : s.issue !== null ? blockText(t, s.issue) : s.overdueCount > 0 ? t('upcoming.late', { n: s.overdueCount }) : null);
}
