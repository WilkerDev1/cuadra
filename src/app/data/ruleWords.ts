// Cómo se dice cada cuánto pasa algo. Lo usan Por venir y el Historial: la misma regla se lee igual en todas partes.
import { describeRule, type ScheduleRule } from '../../core';
import { formatDate, getLocale } from '../../i18n/format';

type T = (key: string, params?: Record<string, string | number>) => string;

const weekdayName = (iso: number): string => new Intl.DateTimeFormat(getLocale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, iso)));
const monthName = (month: number): string => new Intl.DateTimeFormat(getLocale(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 15)));
const list = (items: string[]): string => new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(items);

/** Con una sola fecha no hay nada que se repita (la ronda que toca cobrar de un san). */
const isOnce = (rule: ScheduleRule): boolean => rule.maxTimes === 1 || rule.endDate === rule.startDate;

/** «Cada 15 y último día», «Cada lunes y jueves», «Cada 3 meses, el 5», «Cada 14 de febrero». */
export function ruleWords(rule: ScheduleRule, t: T): string {
  if (isOnce(rule)) return t('upcoming.rule.once');
  const d = describeRule(rule);
  if (d.yearly !== null && d.every === 1) return t('upcoming.rule.yearly', { day: d.yearly.day, month: monthName(d.yearly.month) });
  const last = d.lastDayOfMonth ? [t('upcoming.rule.last')] : [];
  const monthDays = list([...d.monthDays.map(String), ...last]);
  const weekdays = list(d.weekdays.map(weekdayName));
  if (d.every === 1) {
    if (d.freq === 'day') return t('upcoming.rule.daily');
    if (d.freq === 'week') return d.weekdays.length === 7 ? t('upcoming.rule.daily') : t('upcoming.rule.weekly', { days: weekdays });
    if (d.monthDays.length === 0) return t('upcoming.rule.monthEnd');
    return t(d.monthDays.length + last.length === 1 ? 'upcoming.rule.monthlyOne' : 'upcoming.rule.monthly', { days: monthDays });
  }
  if (d.freq === 'year') return t('upcoming.rule.years', { n: d.every, day: d.yearly?.day ?? 1, month: monthName(d.yearly?.month ?? 1) });
  if (d.freq === 'day') return t('upcoming.rule.days', { n: d.every });
  if (d.freq === 'week') return t('upcoming.rule.weeks', { n: d.every, days: weekdays });
  return t('upcoming.rule.months', { n: d.every, days: monthDays });
}

/** Cuándo acaba, si acaba: «hasta el 5 jun 2027». */
export function endWords(rule: ScheduleRule, t: T): string | null {
  const ends = describeRule(rule).ends;
  if (ends === null || isOnce(rule)) return null;
  return ends.by === 'date' ? t('upcoming.rule.until', { date: formatDate(ends.date) }) : t('upcoming.rule.times', { n: ends.times, date: formatDate(ends.lastDate) });
}
