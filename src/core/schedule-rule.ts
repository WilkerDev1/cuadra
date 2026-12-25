// Fechas de un fijo (docs/PLAN-0.2.md §2). Módulo puro: aritmética de calendario sobre 'YYYY-MM-DD', sin hora ni
// zona (los días se cuentan en UTC solo como numeración, nunca se convierte un instante).
//
// Dos fechas por ocurrencia:
// - dueDate, la de la regla. Identifica la ocurrencia y no cambia aunque caiga en domingo.
// - date, aquella con la que se registra: dueDate tras el ajuste de fin de semana. Puede caer en otro mes, y por
//   eso los rangos se piden por `date` y se buscan con margen: ninguna se pierde ni sale dos veces.
import { MAX_MINOR } from './money';
import type { IsoDate, Minor, ScheduleRule, WeekendRule } from './types';

export interface RuleOccurrence {
  dueDate: IsoDate;
  date: IsoDate;
}

/** Última fecha que admite el esquema (los CHECK aceptan años que empiezan por 1 o 2). */
export const MAX_DATE: IsoDate = '2999-12-31';
const DAY_MS = 86_400_000;
/** Lo más que mueve el ajuste de fin de semana, en días. */
const WEEKEND_SHIFT = 2;

// ── Días ─────────────────────────────────────────────────────────────────────────────

const toDay = (iso: IsoDate): number => Date.parse(`${iso}T00:00:00Z`) / DAY_MS;
const fromDay = (day: number): IsoDate => new Date(day * DAY_MS).toISOString().slice(0, 10);

const plusDays = (iso: IsoDate, n: number): IsoDate => fromDay(toDay(iso) + n);

/** Día ISO de la semana: 1 lunes … 7 domingo. (El día 0, 1-1-1970, fue jueves.) */
const isoWeekday = (day: number): number => ((((day + 3) % 7) + 7) % 7) + 1;

/** Meses desde el año 0, para saltar de n en n. */
const monthIndex = (iso: IsoDate): number => Number(iso.slice(0, 4)) * 12 + Number(iso.slice(5, 7)) - 1;
const lastDayOf = (month: number): number => new Date(Date.UTC(Math.floor(month / 12), (month % 12) + 1, 0)).getUTCDate();

/** Día `day` de ese mes, o el último si el mes es más corto. */
function inMonth(month: number, day: number): IsoDate {
  const d = Math.min(day, lastDayOf(month));
  return `${String(Math.floor(month / 12)).padStart(4, '0')}-${String((month % 12) + 1).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

export function dateWithWeekendRule(date: IsoDate, weekend: WeekendRule): IsoDate {
  if (weekend === 'keep') return date;
  const weekday = isoWeekday(toDay(date));
  if (weekday < 6) return date;
  return plusDays(date, weekend === 'before' ? 5 - weekday : 8 - weekday);
}

// ── Regla ────────────────────────────────────────────────────────────────────────────

/** Días de la regla, ordenados y sin repetir. Sin ellos manda startDate. */
export function ruleDays(rule: Pick<ScheduleRule, 'freq' | 'days' | 'startDate'>): number[] {
  if (rule.freq === 'day' || rule.freq === 'year') return [];
  if (rule.days !== null && rule.days.length > 0) return [...new Set(rule.days)].sort((a, b) => a - b);
  return [rule.freq === 'week' ? isoWeekday(toDay(rule.startDate)) : Number(rule.startDate.slice(8, 10))];
}

/** Campo incoherente de la regla, o null si vale. Las fechas ya deben ser reales. */
export function invalidRuleField(rule: ScheduleRule): keyof ScheduleRule | null {
  if (!['day', 'week', 'month', 'year'].includes(rule.freq)) return 'freq';
  if (!Number.isInteger(rule.every) || rule.every < 1 || rule.every > 366) return 'every';
  if (!['keep', 'before', 'after'].includes(rule.weekend)) return 'weekend';
  if (rule.days !== null) {
    const max = rule.freq === 'week' ? 7 : rule.freq === 'month' ? 31 : 0;
    if (!Array.isArray(rule.days) || rule.days.length === 0) return 'days';
    if (rule.days.some((d) => !Number.isInteger(d) || d < 1 || d > max)) return 'days';
  }
  if (rule.endDate !== null && rule.endDate < rule.startDate) return 'endDate';
  if (rule.maxTimes !== null && (!Number.isInteger(rule.maxTimes) || rule.maxTimes < 1 || rule.maxTimes > 1000)) return 'maxTimes';
  // Una regla que nunca cae («el 20», del 1 al 15 de junio) no es un fijo.
  if (nextOccurrence(rule, rule.startDate, 'dueDate') === null) return 'endDate';
  return null;
}

/** Fechas del periodo k (el k-ésimo día, semana, mes o año que toca), ordenadas. Puede haber anteriores a startDate. */
function datesOfPeriod(rule: ScheduleRule, days: readonly number[], k: number): IsoDate[] {
  const start = rule.startDate;
  switch (rule.freq) {
    case 'day':
      return [plusDays(start, k * rule.every)];
    case 'week': {
      const monday = toDay(start) - isoWeekday(toDay(start)) + 1 + 7 * k * rule.every;
      return days.map((d) => fromDay(monday + d - 1));
    }
    case 'month': {
      const month = monthIndex(start) + k * rule.every;
      // 30 y 31 son la misma fecha en un mes de 30: cuenta una vez.
      return [...new Set(days.map((d) => inMonth(month, d)))];
    }
    case 'year':
      return [inMonth(monthIndex(start) + 12 * k * rule.every, Number(start.slice(8, 10)))];
  }
}

/** Un periodo que no pasa de `date`, para empezar cerca sin recorrer todo desde startDate. */
function periodBefore(rule: ScheduleRule, date: IsoDate): number {
  const start = rule.startDate;
  if (date <= start) return 0;
  const days = toDay(date) - toDay(start);
  const months = monthIndex(date) - monthIndex(start);
  const elapsed = rule.freq === 'day' ? days : rule.freq === 'week' ? Math.floor(days / 7) : rule.freq === 'month' ? months : Math.floor(months / 12);
  return Math.max(0, Math.floor(elapsed / rule.every) - 1);
}

/** Fechas de la regla desde `from`, en orden, hasta que se acaba (o al fin del calendario). */
function* dueDatesFrom(rule: ScheduleRule, from: IsoDate): Generator<IsoDate> {
  const days = ruleDays(rule);
  // Con número de veces hay que contar desde el principio; son como mucho 1000.
  let left = rule.maxTimes ?? Infinity;
  const end = rule.endDate !== null && rule.endDate < MAX_DATE ? rule.endDate : MAX_DATE;
  for (let k = rule.maxTimes === null ? periodBefore(rule, from) : 0; ; k += 1) {
    for (const due of datesOfPeriod(rule, days, k)) {
      if (due < rule.startDate) continue;
      if (due > end || left <= 0) return;
      left -= 1;
      if (due >= from) yield due;
    }
  }
}

const occurrenceOf = (rule: ScheduleRule, dueDate: IsoDate): RuleOccurrence => ({ dueDate, date: dateWithWeekendRule(dueDate, rule.weekend) });

/** Todas, en orden y de una en una: para quien sabe cuándo parar. */
export function* occurrencesOf(rule: ScheduleRule): Generator<RuleOccurrence> {
  for (const due of dueDatesFrom(rule, rule.startDate)) yield occurrenceOf(rule, due);
}

/** Ocurrencias cuya fecha de registro cae entre `from` y `to` (incluidos), en orden. */
export function occurrencesBetween(rule: ScheduleRule, from: IsoDate, to: IsoDate): RuleOccurrence[] {
  const out: RuleOccurrence[] = [];
  if (from > to) return out;
  const last = plusDays(to, WEEKEND_SHIFT);
  for (const due of dueDatesFrom(rule, plusDays(from, -WEEKEND_SHIFT))) {
    if (due > last) break;
    const o = occurrenceOf(rule, due);
    if (o.date >= from && o.date <= to) out.push(o);
  }
  return out;
}

/** Primera ocurrencia en `onOrAfter` o después (por su fecha de registro o, si se pide, por la de la regla). */
export function nextOccurrence(rule: ScheduleRule, onOrAfter: IsoDate, by: 'date' | 'dueDate' = 'date'): RuleOccurrence | null {
  const from = by === 'date' ? plusDays(onOrAfter, -WEEKEND_SHIFT) : onOrAfter;
  for (const due of dueDatesFrom(rule, from)) {
    const o = occurrenceOf(rule, due);
    if (o[by] >= onOrAfter) return o;
  }
  return null;
}

/** La ocurrencia de esa fecha de regla, o null si no le toca. */
export function occurrenceOn(rule: ScheduleRule, dueDate: IsoDate): RuleOccurrence | null {
  const next = nextOccurrence(rule, dueDate, 'dueDate');
  return next !== null && next.dueDate === dueDate ? next : null;
}

/** Última fecha de la regla, o null si no tiene fin. */
export function lastDueDate(rule: ScheduleRule): IsoDate | null {
  if (rule.endDate === null && rule.maxTimes === null) return null;
  let last: IsoDate | null = null;
  for (const due of dueDatesFrom(rule, rule.startDate)) last = due;
  return last;
}

// ── Descripción (datos, no texto) ────────────────────────────────────────────────────

export interface RuleDescription {
  /** Nombre corto de la cadencia; 'custom' si no tiene uno (cada 5 días, cada 2 meses…). */
  pattern: 'daily' | 'weekly' | 'biweekly' | 'semimonthly' | 'monthly' | 'quarterly' | 'semiannual' | 'yearly' | 'custom';
  freq: ScheduleRule['freq'];
  every: number;
  /** Días ISO de la semana (1 lunes … 7 domingo); vacío si la regla no es semanal. */
  weekdays: number[];
  /** Días del mes, sin contar «el último»; vacío si la regla no es mensual. */
  monthDays: number[];
  /** Incluye el último día del mes (día 31). */
  lastDayOfMonth: boolean;
  /** Solo en reglas anuales. */
  yearly: { month: number; day: number } | null;
  weekend: WeekendRule;
  ends: { by: 'date'; date: IsoDate } | { by: 'times'; times: number; lastDate: IsoDate } | null;
}

export function describeRule(rule: ScheduleRule): RuleDescription {
  const days = ruleDays(rule);
  const { freq, every } = rule;
  let pattern: RuleDescription['pattern'] = 'custom';
  if (freq === 'day' && every === 1) pattern = 'daily';
  else if (freq === 'week' && every === 1) pattern = 'weekly';
  else if (freq === 'week' && every === 2) pattern = 'biweekly';
  else if (freq === 'month' && every === 1 && days.length === 2) pattern = 'semimonthly';
  else if (freq === 'month' && days.length === 1) pattern = every === 1 ? 'monthly' : every === 3 ? 'quarterly' : every === 6 ? 'semiannual' : every === 12 ? 'yearly' : 'custom';
  else if (freq === 'year' && every === 1) pattern = 'yearly';
  const lastDue = rule.maxTimes === null ? null : lastDueDate(rule);
  return {
    pattern,
    freq,
    every,
    weekdays: freq === 'week' ? days : [],
    monthDays: freq === 'month' ? days.filter((d) => d !== 31) : [],
    lastDayOfMonth: freq === 'month' && days.includes(31),
    yearly: freq === 'year' ? { month: Number(rule.startDate.slice(5, 7)), day: Number(rule.startDate.slice(8, 10)) } : null,
    weekend: rule.weekend,
    ends:
      rule.maxTimes !== null && lastDue !== null && (rule.endDate === null || lastDue < rule.endDate)
        ? { by: 'times', times: rule.maxTimes, lastDate: dateWithWeekendRule(lastDue, rule.weekend) }
        : rule.endDate !== null
          ? { by: 'date', date: rule.endDate }
          : null,
  };
}

/** El día en que pasa lo que no se repite (el cobro de un san, algo de una vez), ya corrido si cae en fin de semana. `null`: se repite. */
export function onceOn(rule: ScheduleRule): IsoDate | null {
  const due = rule.endDate === rule.startDate ? rule.startDate : rule.maxTimes === 1 ? lastDueDate(rule) : null;
  return due === null ? null : dateWithWeekendRule(due, rule.weekend);
}

// ── Equivalente al mes ───────────────────────────────────────────────────────────────

/** Veces que cae la regla en un año de 365 días, como fracción. Lo que pasa una sola vez no pesa al mes ni al año. */
function timesPerYear(rule: ScheduleRule): { num: number; den: number } {
  if (onceOn(rule) !== null) return { num: 0, den: 1 };
  switch (rule.freq) {
    case 'day':
      return { num: 365, den: rule.every };
    case 'week':
      return { num: 365 * ruleDays(rule).length, den: 7 * rule.every };
    case 'month': {
      // Fechas distintas de un año normal: [30, 31] son dos en enero y una en abril o en febrero.
      const days = ruleDays(rule);
      let dates = 0;
      for (let m = 0; m < 12; m += 1) dates += new Set(days.map((d) => inMonth(2001 * 12 + m, d))).size;
      return { num: dates, den: rule.every };
    }
    case 'year':
      return { num: 1, den: rule.every };
  }
}

/** Suma de monto × fracción, redondeada una sola vez a la unidad menor (la mitad exacta sube). */
function roundedSum(parts: ReadonlyArray<{ amountMinor: Minor; num: number; den: number }>): Minor {
  let top = 0n;
  let bottom = 1n;
  for (const p of parts) {
    top = top * BigInt(p.den) + BigInt(p.amountMinor) * BigInt(p.num) * bottom;
    bottom *= BigInt(p.den);
  }
  const total = (2n * top + bottom) / (2n * bottom);
  return total > BigInt(MAX_MINOR) ? MAX_MINOR : Number(total);
}

/**
 * Lo que un fijo supone al mes: monto × veces al año ÷ 12, con año de 365 días. Un solo redondeo, al final, a la
 * unidad menor más cercana (la mitad exacta sube). Semanal de RD$100 → 100 × 365 ÷ 7 ÷ 12 = RD$434.52.
 */
export function monthlyEquivalent(rule: ScheduleRule, amountMinor: Minor): Minor {
  return equivalents([{ rule, amountMinor }]).monthlyMinor;
}

/** Lo mismo al año. Mensual de RD$695 → RD$8,340 justos, no doce veces un mes redondeado. */
export function yearlyEquivalent(rule: ScheduleRule, amountMinor: Minor): Minor {
  return equivalents([{ rule, amountMinor }]).yearlyMinor;
}

/**
 * Varios juntos, al mes y al año. Se suman las fracciones y se redondea una vez: doce anuales de RD$100 son
 * RD$100 al mes, no doce veces RD$8.33.
 */
export function equivalents(items: ReadonlyArray<{ rule: ScheduleRule; amountMinor: Minor }>): { monthlyMinor: Minor; yearlyMinor: Minor } {
  const parts = items.map(({ rule, amountMinor }) => ({ amountMinor, ...timesPerYear(rule) }));
  return { monthlyMinor: roundedSum(parts.map((p) => ({ ...p, den: p.den * 12 }))), yearlyMinor: roundedSum(parts) };
}

// ── Cambiar la regla sin tocar lo resuelto ───────────────────────────────────────────

/** Primer día del periodo de la regla (semana o mes) en que cae la fecha. En días y años, la propia fecha. */
function periodStart(freq: ScheduleRule['freq'], date: IsoDate): IsoDate {
  if (freq === 'month') return `${date.slice(0, 8)}01`;
  if (freq === 'week') return plusDays(date, 1 - isoWeekday(toDay(date)));
  return date;
}
const samePeriod = (freq: ScheduleRule['freq'], a: IsoDate, b: IsoDate): boolean => periodStart(freq, a) === periodStart(freq, b);

export interface Rebased {
  rule: ScheduleRule;
  /** Fechas de la regla nueva que ya cubre algo resuelto con la vieja: hay que darlas por omitidas. */
  covered: IsoDate[];
}

/**
 * La regla nueva de un fijo que ya tiene fechas resueltas. Si cambia cada cuánto o qué días, calcularla desde el
 * startDate original resucitaría el pasado (pagado el 1 de junio, pasa al día 5 → «5 de junio» sin pagar). Por eso
 * la regla nueva empieza en el periodo de la primera fecha sin resolver:
 *   - pagado el 1 de junio, cambia al 5  → sigue el 5 de julio;
 *   - pagado el 5 de junio, cambia al 1  → sigue el 1 de julio;
 *   - junio sin pagar, cambia al 5       → el 5 de junio queda pendiente.
 * maxTimes se entiende contado desde el startDate original y se guarda lo que falta. Si quien edita cambia
 * startDate a propósito, se respeta tal cual.
 */
export function rebaseRule(old: ScheduleRule, next: ScheduleRule, resolved: ReadonlySet<IsoDate>, today: IsoDate): Rebased {
  const sameDays = ruleDays(old).join() === ruleDays(next).join();
  const sameStep = old.freq === next.freq && old.every === next.every;
  if ((sameStep && sameDays) || next.startDate !== old.startDate || resolved.size === 0) return { rule: next, covered: [] };

  let firstOpen: IsoDate | null = null;
  let used = 0;
  const before: IsoDate[] = [];
  const later: IsoDate[] = [];
  const lastResolved = [...resolved].sort().at(-1) as IsoDate;
  // Sin fin: la regla vieja se recorre como si no lo tuviera, para saber dónde seguiría.
  for (const due of dueDatesFrom({ ...old, endDate: null, maxTimes: null }, old.startDate)) {
    if (firstOpen !== null && due > lastResolved) break;
    if (resolved.has(due)) (firstOpen === null ? before : later).push(due);
    else firstOpen ??= due;
    if (firstOpen === null) used += 1;
  }
  firstOpen ??= today;

  const after = before.length > 0 ? plusDays(before.at(-1) as IsoDate, 1) : old.startDate;
  let from = periodStart(old.freq, firstOpen);
  // Otra cadencia no tiene por qué esperar al periodo siguiente de la vieja: puede empezar ya.
  if (!sameStep && old.freq !== 'day' && today < from) from = today;
  if (from < after) from = after;

  // Las anuales conservan su día y mes; las demás se cuentan desde el nuevo comienzo.
  const anchored: ScheduleRule = { ...next, endDate: null, maxTimes: null, startDate: next.freq === 'year' ? next.startDate : from };
  const start = nextOccurrence(anchored, from, 'dueDate')?.dueDate ?? from;
  const rule: ScheduleRule = { ...next, startDate: start, maxTimes: next.maxTimes === null ? null : next.maxTimes - used };

  // Lo resuelto por adelantado o a saltos (pagó julio sin haber pagado junio) cubre la fecha nueva de su periodo.
  const covered: IsoDate[] = [];
  for (const done of later) {
    for (const due of dueDatesFrom({ ...rule, endDate: null, maxTimes: null }, periodStart(old.freq, done))) {
      if (!samePeriod(old.freq, due, done)) break;
      if (resolved.has(due) || covered.includes(due)) continue;
      covered.push(due);
      break;
    }
  }
  return { rule, covered };
}
