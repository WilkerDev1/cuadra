// Fechas de calendario (ARCHITECTURE.md 2.1, 3.4): `IsoDate` 'YYYY-MM-DD' sin hora ni zona; las marcas
// del sistema son ISO-8601 UTC. Toda la aritmética es de calendario local (date-fns).
import {
  addDays as dfAddDays,
  addMonths as dfAddMonths,
  differenceInCalendarDays,
  endOfMonth,
  endOfQuarter,
  endOfYear,
  startOfMonth,
  startOfQuarter,
  startOfWeek,
  startOfYear,
} from 'date-fns';
import type { Clock } from './ports';
import type { IsoDate, PeriodPreset, Timestamp } from './types';

export type { IsoDate, PeriodPreset, Timestamp } from './types';
export type PeriodUnit = 'day' | 'week' | 'month' | 'quarter' | 'year';

const DAYS_IN_MONTH = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

/** ¿Es una fecha 'YYYY-MM-DD' que existe en el calendario? */
export function isIsoDate(value: unknown): value is IsoDate {
  if (typeof value !== 'string' || value.length !== 10) return false;
  if (value.charCodeAt(4) !== 45 || value.charCodeAt(7) !== 45) return false;
  const d0 = value.charCodeAt(0) - 48;
  const d1 = value.charCodeAt(1) - 48;
  const d2 = value.charCodeAt(2) - 48;
  const d3 = value.charCodeAt(3) - 48;
  const m0 = value.charCodeAt(5) - 48;
  const m1 = value.charCodeAt(6) - 48;
  const day0 = value.charCodeAt(8) - 48;
  const day1 = value.charCodeAt(9) - 48;
  if ((d0 | d1 | d2 | d3 | m0 | m1 | day0 | day1) < 0 || d0 > 9 || d1 > 9 || d2 > 9 || d3 > 9 || m0 > 9 || m1 > 9 || day0 > 9 || day1 > 9) {
    return false;
  }
  const y = d0 * 1000 + d1 * 100 + d2 * 10 + d3;
  const mo = m0 * 10 + m1;
  const d = day0 * 10 + day1;
  if (mo < 1 || mo > 12 || d < 1) return false;
  const max = mo === 2 && y % 4 === 0 && (y % 100 !== 0 || y % 400 === 0) ? 29 : DAYS_IN_MONTH[mo]!;
  return d <= max;
}

/** Fecha local de un Date ('YYYY-MM-DD'). */
export function toIsoDate(date: Date): IsoDate {
  const y = String(date.getFullYear()).padStart(4, '0');
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

/** Medianoche local de una IsoDate. Lanza RangeError si no es válida. */
export function fromIsoDate(iso: IsoDate): Date {
  if (!isIsoDate(iso)) throw new RangeError(`fecha inválida: ${iso}`);
  const [y, m, d] = iso.split('-').map(Number) as [number, number, number];
  const date = new Date(y, m - 1, d);
  if (y < 100) date.setFullYear(y);
  return date;
}

/** Marca del sistema ISO-8601 UTC con milisegundos. */
export function toTimestamp(date: Date): Timestamp {
  return date.toISOString();
}

export function addDays(iso: IsoDate, n: number): IsoDate {
  return toIsoDate(dfAddDays(fromIsoDate(iso), n));
}

/** Suma meses; si el día no existe se queda en el último del mes (31 ene + 1 → 28 feb). */
export function addMonths(iso: IsoDate, n: number): IsoDate {
  return toIsoDate(dfAddMonths(fromIsoDate(iso), n));
}

/** Días de calendario de `a` a `b` (positivo si b es posterior). */
export function diffDays(a: IsoDate, b: IsoDate): number {
  return differenceInCalendarDays(fromIsoDate(b), fromIsoDate(a));
}

export function compareIsoDate(a: IsoDate, b: IsoDate): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

// ── Desde cuándo se cuenta un mes ───────────────────────────────────────────────────────

/**
 * Cómo cuenta un espacio sus meses y semanas (Ajustes → Períodos). Trimestre y año son tres y doce de sus meses, así que
 * siempre suman lo mismo. Lo fiscal, los cierres y los estados de cuenta van por el calendario y no lo miran.
 */
export interface PeriodRules {
  /** Día en que empieza el mes, 1 a 28. */
  monthStart: number;
  /** 1: lunes; 7: domingo. */
  weekStart: 1 | 7;
}
export const CALENDAR: PeriodRules = { monthStart: 1, weekStart: 1 };
/** El último día en que puede empezar un mes: todos lo tienen. */
export const LAST_MONTH_START = 28;

/**
 * Un mes corrido lleva el nombre del que tiene más días suyos: del 25 de noviembre al 24 de diciembre es diciembre; del 5
 * de noviembre al 4 de diciembre, noviembre.
 */
const namedByEnd = (r: PeriodRules): boolean => r.monthStart > 15;
const MONTH = /^(\d{4})-(\d{2})$/;

/** `n` meses después de 'YYYY-MM'. */
export function shiftMonth(month: string, n: number): string {
  const [, y, m] = MONTH.exec(month) ?? [];
  const at = Number(y) * 12 + Number(m) - 1 + n;
  return `${String(Math.floor(at / 12)).padStart(4, '0')}-${String((((at % 12) + 12) % 12) + 1).padStart(2, '0')}`;
}

/** El mes al que pertenece un día, 'YYYY-MM'. */
export function monthKey(iso: IsoDate, rules: PeriodRules = CALENDAR): string {
  const own = iso.slice(0, 7);
  if (rules.monthStart === 1) return own;
  return shiftMonth(own, (Number(iso.slice(8)) >= rules.monthStart ? 0 : -1) + (namedByEnd(rules) ? 1 : 0));
}

/** Primer y último día de un mes 'YYYY-MM'. */
export function monthRange(month: string, rules: PeriodRules = CALENDAR): { from: IsoDate; to: IsoDate } {
  if (rules.monthStart === 1) {
    const from = `${month}-01`;
    return { from, to: toIsoDate(endOfMonth(fromIsoDate(from))) };
  }
  const start = shiftMonth(month, namedByEnd(rules) ? -1 : 0);
  const day = String(rules.monthStart).padStart(2, '0');
  return { from: `${start}-${day}`, to: addDays(`${shiftMonth(start, 1)}-${day}`, -1) };
}

/** Las dos quincenas de un mes: los primeros quince días y lo que queda. */
export function halfRange(iso: IsoDate, rules: PeriodRules = CALENDAR): { from: IsoDate; to: IsoDate } {
  const { from, to } = monthRange(monthKey(iso, rules), rules);
  const second = addDays(from, 15);
  return iso < second ? { from, to: addDays(second, -1) } : { from: second, to };
}

export function weekRange(iso: IsoDate, rules: PeriodRules = CALENDAR): { from: IsoDate; to: IsoDate } {
  const from = toIsoDate(startOfWeek(fromIsoDate(iso), { weekStartsOn: rules.weekStart === 7 ? 0 : 1 }));
  return { from, to: addDays(from, 6) };
}

const quarterOf = (month: string): string => `${month.slice(0, 4)}-Q${Math.floor((Number(month.slice(5, 7)) - 1) / 3) + 1}`;
/** Primer y último mes de una clave de mes, trimestre o año. */
function monthsOf(key: string, unit: 'month' | 'quarter' | 'year'): [first: string, last: string] {
  if (unit === 'month') return [key, key];
  if (unit === 'year') return [`${key}-01`, `${key}-12`];
  const first = `${key.slice(0, 4)}-${String((Number(key.slice(6)) - 1) * 3 + 1).padStart(2, '0')}`;
  return [first, shiftMonth(first, 2)];
}

/**
 * Clave estable y ordenable del periodo que contiene la fecha:
 * día 'YYYY-MM-DD', semana = su primer día 'YYYY-MM-DD', mes 'YYYY-MM', trimestre 'YYYY-Qn', año 'YYYY'.
 */
export function periodKey(iso: IsoDate, unit: PeriodUnit, rules: PeriodRules = CALENDAR): string {
  switch (unit) {
    case 'day':
      return iso;
    case 'week':
      return weekRange(iso, rules).from;
    case 'month':
      return monthKey(iso, rules);
    case 'quarter':
      return quarterOf(monthKey(iso, rules));
    case 'year':
      return monthKey(iso, rules).slice(0, 4);
  }
}

/** Primer día del periodo de una clave. */
export function periodKeyStart(key: string, unit: PeriodUnit, rules: PeriodRules = CALENDAR): IsoDate {
  return unit === 'day' || unit === 'week' ? key : monthRange(monthsOf(key, unit)[0], rules).from;
}

/** Último día del periodo de una clave. */
export function periodKeyEnd(key: string, unit: PeriodUnit, rules: PeriodRules = CALENDAR): IsoDate {
  if (unit === 'day') return key;
  return unit === 'week' ? addDays(key, 6) : monthRange(monthsOf(key, unit)[1], rules).to;
}

/** Todas las claves de periodo entre dos fechas (inclusive), para rellenar huecos con cero. */
export function enumeratePeriodKeys(from: IsoDate, to: IsoDate, unit: PeriodUnit, rules: PeriodRules = CALENDAR): string[] {
  if (from > to) return [];
  const last = periodKey(to, unit, rules);
  const keys = [periodKey(from, unit, rules)];
  while (keys.at(-1)! < last) {
    const key = keys.at(-1)!;
    if (unit === 'day' || unit === 'week') keys.push(addDays(key, unit === 'day' ? 1 : 7));
    else {
      const next = shiftMonth(monthsOf(key, unit)[1], 1);
      keys.push(unit === 'month' ? next : unit === 'quarter' ? quarterOf(next) : next.slice(0, 4));
    }
  }
  return keys;
}

/** Expresión SQL de la clave de mes, trimestre o año de una columna de fecha: lo mismo que `periodKey`. */
export function periodKeySql(column: string, unit: 'month' | 'quarter' | 'year', rules: PeriodRules = CALENDAR): string {
  const month =
    rules.monthStart === 1
      ? `substr(${column}, 1, 7)`
      : `strftime('%Y-%m', ${column}, '-${rules.monthStart - 1} days'${namedByEnd(rules) ? ", 'start of month', '+1 month'" : ''})`;
  if (unit === 'month') return month;
  const year = rules.monthStart === 1 ? `substr(${column}, 1, 4)` : `substr(${month}, 1, 4)`;
  if (unit === 'year') return year;
  const number = rules.monthStart === 1 ? `substr(${column}, 6, 2)` : `substr(${month}, 6, 2)`;
  return `${year} || '-Q' || ((CAST(${number} AS INTEGER) + 2) / 3)`;
}

/** Rango [from, to] (inclusive) de un preset relativo a `today`. 'all' → sin límites. */
export function presetRange(preset: PeriodPreset, today: IsoDate, rules: PeriodRules = CALENDAR): { from: IsoDate | null; to: IsoDate | null } {
  const month = monthKey(today, rules);
  const months = (first: string, last: string) => ({ from: monthRange(first, rules).from, to: monthRange(last, rules).to });
  switch (preset) {
    case 'today':
      return { from: today, to: today };
    case 'this_week':
      return weekRange(today, rules);
    case 'this_month':
      return monthRange(month, rules);
    case 'last_month':
      return monthRange(shiftMonth(month, -1), rules);
    case 'this_quarter':
      return months(...monthsOf(quarterOf(month), 'quarter'));
    case 'last_quarter':
      return months(...monthsOf(quarterOf(shiftMonth(month, -3)), 'quarter'));
    case 'this_year':
      return months(...monthsOf(month.slice(0, 4), 'year'));
    case 'last_year':
      return months(...monthsOf(shiftMonth(month, -12).slice(0, 4), 'year'));
    case 'last_30_days':
      return { from: addDays(today, -29), to: today };
    case 'last_12_months':
      return months(shiftMonth(month, -11), month);
    case 'all':
      return { from: null, to: null };
  }
}

/** Meses de calendario entre los dos meses de las fechas, sin mirar el día. */
const diffMonths = (a: IsoDate, b: IsoDate): number => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5, 7)) - Number(a.slice(5, 7));

/**
 * Periodo anterior equivalente: si el rango son meses completos, los mismos meses justo antes (mes → mes anterior,
 * trimestre → trimestre anterior, año → año anterior); si es una quincena, la de antes; si no, el mismo número de días
 * justo antes. Sin límites (todo el historial) no hay periodo anterior.
 */
export function previousRange(from: IsoDate | null, to: IsoDate | null, rules: PeriodRules = CALENDAR): { from: IsoDate; to: IsoDate } | null {
  if (from === null || to === null || from > to) return null;
  const [first, last] = [monthKey(from, rules), monthKey(to, rules)];
  if (monthRange(first, rules).from === from && monthRange(last, rules).to === to) {
    const span = enumeratePeriodKeys(from, to, 'month', rules).length;
    return { from: monthRange(shiftMonth(first, -span), rules).from, to: addDays(from, -1) };
  }
  const half = halfRange(from, rules);
  if (half.from === from && half.to === to) return halfRange(addDays(from, -1), rules);
  return { from: addDays(from, -(diffDays(from, to) + 1)), to: addDays(from, -1) };
}

/**
 * Los mismos días del periodo anterior: del 1 al 15 de mayo si hoy es 15 de junio. Un periodo entero se compara con otro
 * entero, aunque uno tenga más días. Un mes a medias contra uno completo siempre parece que gastó menos. Con años enteros
 * manda la fecha y no la cuenta de días, que tras un año bisiesto se corre uno.
 */
export function sameDaysBefore(range: { from: IsoDate; to: IsoDate }, end: IsoDate, rules: PeriodRules = CALENDAR): { from: IsoDate; to: IsoDate } {
  const before = previousRange(range.from, range.to, rules)!;
  if (end >= range.to || end < range.from) return before;
  const months = diffMonths(before.from, range.from);
  const years = months > 0 && months % 12 === 0 && addMonths(before.from, months) === range.from && before.to === addDays(range.from, -1);
  const to = years ? addMonths(end, -months) : addDays(before.from, diffDays(range.from, end));
  return { from: before.from, to: to < before.to ? to : before.to };
}

// ── Etiquetas en español (informes y resúmenes; la UI tiene además i18n/format) ─────────

const MONTHS = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
] as const;
const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'] as const;

/** Cómo se escribe una fecha: «26 nov 2026», «26/11/2026» o «2026-11-26». La elige la persona en Ajustes. */
export type DateStyle = 'words' | 'numbers' | 'iso';
let style: DateStyle = 'words';
export function setDateStyle(next: DateStyle): void {
  style = next;
}
export const dateStyle = (): DateStyle => style;

/** «26 nov 2026», en el formato elegido. */
export function dayLabel(iso: IsoDate): string {
  const [y, m, d] = iso.split('-');
  if (style === 'iso') return iso;
  if (style === 'numbers') return `${d}/${m}/${y}`;
  return `${Number(d)} ${MONTHS_SHORT[Number(m) - 1] ?? m} ${y}`;
}

/** Sin el año: «26 nov», «26/11» o «11-26». */
export function dayMonthLabel(iso: IsoDate): string {
  const [, m, d] = iso.split('-');
  if (style === 'iso') return `${m}-${d}`;
  if (style === 'numbers') return `${d}/${m}`;
  return `${Number(d)} ${MONTHS_SHORT[Number(m) - 1] ?? m}`;
}

/** "noviembre 2026". */
export function monthLabel(month: string): string {
  const [y, m] = month.split('-');
  return `${MONTHS[Number(m) - 1] ?? m} ${y}`;
}

/** Etiqueta legible de un rango: mes, trimestre, año, día o "a – b". */
export function periodLabel(from: IsoDate | null, to: IsoDate | null): string {
  if (from === null && to === null) return 'Todo el historial';
  if (from === null) return `Hasta ${dayLabel(to as IsoDate)}`;
  if (to === null) return `Desde ${dayLabel(from)}`;
  if (from === to) return dayLabel(from);
  const f = fromIsoDate(from);
  if (toIsoDate(startOfMonth(f)) === from && toIsoDate(endOfMonth(f)) === to) return monthLabel(from.slice(0, 7));
  if (toIsoDate(startOfQuarter(f)) === from && toIsoDate(endOfQuarter(f)) === to) {
    return `T${Math.floor(f.getMonth() / 3) + 1} ${f.getFullYear()}`;
  }
  if (toIsoDate(startOfYear(f)) === from && toIsoDate(endOfYear(f)) === to) {
    return String(f.getFullYear());
  }
  return `${dayLabel(from)} – ${dayLabel(to)}`;
}

// ── Relojes ──────────────────────────────────────────────────────────────────────────

/** Reloj del sistema: `today()` es la fecha local del usuario, no la UTC. */
export const systemClock: Clock = {
  now: () => new Date(),
  today: () => toIsoDate(new Date()),
};

/** Reloj fijo para pruebas y datos de ejemplo. */
export class FixedClock implements Clock {
  private ms: number;

  constructor(iso: string | Date = '2026-06-15T12:00:00Z') {
    this.ms = typeof iso === 'string' ? Date.parse(iso) : iso.getTime();
    if (Number.isNaN(this.ms)) throw new RangeError(`instante inválido: ${String(iso)}`);
  }

  now(): Date {
    return new Date(this.ms);
  }

  today(): IsoDate {
    return toIsoDate(new Date(this.ms));
  }

  set(iso: string | Date): void {
    const ms = typeof iso === 'string' ? Date.parse(iso) : iso.getTime();
    if (Number.isNaN(ms)) throw new RangeError(`instante inválido: ${String(iso)}`);
    this.ms = ms;
  }

  /** Mueve el reloj al mediodía local de esa fecha. */
  setToday(iso: IsoDate): void {
    const d = fromIsoDate(iso);
    d.setHours(12, 0, 0, 0);
    this.ms = d.getTime();
  }

  advance(ms: number): void {
    this.ms += ms;
  }
}
