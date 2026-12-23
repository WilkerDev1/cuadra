// Cada cuánto: lo que se contesta en el formulario, la regla que sale de ello y cómo se dice con palabras.
import { describeRule, type IsoDate, type ScheduleRule } from '../../../core';
import { formatDate, getLocale } from '../../../i18n/format';

export type Cadence = 'week' | 'half' | 'month' | 'year' | 'other';
export type Unit = ScheduleRule['freq'];

export interface RuleDraft {
  cadence: Cadence;
  /** Semana: días ISO, 1 lunes a 7 domingo. */
  weekdays: number[];
  /** Quincena: los dos días del mes; 31 es siempre el último. */
  pair: [number, number];
  /** Mes: el día; 31, el último. */
  day: number;
  /** Año y «otro»: la próxima fecha, desde la que se cuenta. */
  on: IsoDate;
  every: string;
  unit: Unit;
  weekend: ScheduleRule['weekend'];
  ends: 'never' | 'date' | 'times';
  endDate: IsoDate;
  times: string;
}

export const LAST_DAY = 31;

const parts = (iso: IsoDate): [number, number, number] => iso.split('-').map(Number) as [number, number, number];
const isoWeekday = (iso: IsoDate): number => new Date(`${iso}T12:00:00Z`).getUTCDay() || 7;
const daysIn = (year: number, month: number): number => new Date(Date.UTC(year, month, 0)).getUTCDate();

/** El día del mes que dice una fecha: el 30 de abril es «el último», no «el 30». */
export function dayOfMonth(iso: IsoDate): number {
  const [y, m, d] = parts(iso);
  return d === daysIn(y, m) ? LAST_DAY : d;
}

export function emptyRule(today: IsoDate, cadence: Cadence = 'month'): RuleDraft {
  return { cadence, weekdays: [isoWeekday(today)], pair: [15, LAST_DAY], day: dayOfMonth(today), on: today, every: '1', unit: 'month', weekend: 'keep', ends: 'never', endDate: '', times: '' };
}

/** La regla guardada, tal como se contestaría. `next`: la próxima fecha pendiente. */
export function draftOf(rule: ScheduleRule, next: IsoDate): RuleDraft {
  const days = rule.days ?? [];
  const base: RuleDraft = {
    ...emptyRule(next),
    every: String(rule.every),
    unit: rule.freq,
    weekend: rule.weekend,
    ends: rule.endDate !== null ? 'date' : rule.maxTimes !== null ? 'times' : 'never',
    endDate: rule.endDate ?? '',
    times: rule.maxTimes === null ? '' : String(rule.maxTimes),
  };
  if (rule.every === 1 && rule.freq === 'week') return { ...base, cadence: 'week', weekdays: days };
  if (rule.every === 1 && rule.freq === 'month' && days.length === 2) return { ...base, cadence: 'half', pair: [days[0]!, days[1]!] };
  if (rule.every === 1 && rule.freq === 'month' && days.length === 1) return { ...base, cadence: 'month', day: days[0]! };
  if (rule.every === 1 && rule.freq === 'year') return { ...base, cadence: 'year' };
  return { ...base, cadence: 'other' };
}

type Shape = Pick<ScheduleRule, 'freq' | 'every' | 'days'>;

function shapeOf(d: RuleDraft): Shape {
  switch (d.cadence) {
    case 'week':
      return { freq: 'week', every: 1, days: [...d.weekdays].sort((a, b) => a - b) };
    case 'half':
      return { freq: 'month', every: 1, days: [...new Set(d.pair)].sort((a, b) => a - b) };
    case 'month':
      return { freq: 'month', every: 1, days: [d.day] };
    case 'year':
      return { freq: 'year', every: 1, days: null };
    case 'other':
      return { freq: d.unit, every: Number(d.every), days: d.unit === 'week' ? [isoWeekday(d.on)] : d.unit === 'month' ? [dayOfMonth(d.on)] : null };
  }
}
const anchored = (d: RuleDraft): boolean => d.cadence === 'year' || d.cadence === 'other';

export type RuleError = 'weekdays' | 'pair' | 'every' | 'on' | 'endDate' | 'times';

export function ruleErrors(d: RuleDraft, today: IsoDate): RuleError[] {
  const whole = (s: string, max: number) => /^\d+$/.test(s.trim()) && Number(s) >= 1 && Number(s) <= max;
  return [
    ...(d.cadence === 'week' && d.weekdays.length === 0 ? (['weekdays'] as const) : []),
    ...(d.cadence === 'half' && d.pair[0] === d.pair[1] ? (['pair'] as const) : []),
    ...(d.cadence === 'other' && !whole(d.every, 366) ? (['every'] as const) : []),
    ...(anchored(d) && d.on === '' ? (['on'] as const) : []),
    ...(d.ends === 'date' && (d.endDate === '' || d.endDate < today) ? (['endDate'] as const) : []),
    ...(d.ends === 'times' && !whole(d.times, 999) ? (['times'] as const) : []),
  ];
}

const endOf = (d: RuleDraft): Pick<ScheduleRule, 'endDate' | 'maxTimes'> => ({ endDate: d.ends === 'date' ? d.endDate : null, maxTimes: d.ends === 'times' ? Number(d.times) : null });

/** Una regla nueva: empieza a contar hoy o en la fecha que se dijo. */
export function ruleOf(d: RuleDraft, today: IsoDate): ScheduleRule {
  return { ...shapeOf(d), weekend: d.weekend, startDate: anchored(d) ? d.on : today, ...endOf(d) };
}

/** Lo que cambia de una regla guardada; vacío si nada. Tocar solo la fecha mueve desde cuándo se cuenta. */
export function rulePatch(old: ScheduleRule, before: RuleDraft, d: RuleDraft): Partial<ScheduleRule> {
  const shape = shapeOf(d);
  const was = shapeOf(before);
  const moved = anchored(d) && d.on !== before.on;
  const patch: Partial<ScheduleRule> = {};
  if (shape.freq !== was.freq || shape.every !== was.every || (shape.days ?? []).join() !== (was.days ?? []).join()) Object.assign(patch, shape);
  if (moved || (anchored(d) && d.cadence !== before.cadence)) patch.startDate = d.on;
  if (d.weekend !== old.weekend) patch.weekend = d.weekend;
  const end = endOf(d);
  if (end.endDate !== old.endDate) patch.endDate = end.endDate;
  if (end.maxTimes !== old.maxTimes) patch.maxTimes = end.maxTimes;
  return patch;
}

// ── Con palabras ─────────────────────────────────────────────────────────────────────────

type T = (key: string, params?: Record<string, string | number>) => string;

const weekdayName = (iso: number): string => new Intl.DateTimeFormat(getLocale(), { weekday: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, 0, iso)));
const monthName = (month: number): string => new Intl.DateTimeFormat(getLocale(), { month: 'long', timeZone: 'UTC' }).format(new Date(Date.UTC(2024, month - 1, 15)));
const list = (items: string[]): string => new Intl.ListFormat(getLocale(), { type: 'conjunction' }).format(items);

/** «Cada 15 y último día», «Cada lunes y jueves», «Cada 3 meses, el 5», «Cada 14 de febrero». */
export function ruleWords(rule: ScheduleRule, t: T): string {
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
  if (ends === null) return null;
  return ends.by === 'date' ? t('upcoming.rule.until', { date: formatDate(ends.date) }) : t('upcoming.rule.times', { n: ends.times, date: formatDate(ends.lastDate) });
}
