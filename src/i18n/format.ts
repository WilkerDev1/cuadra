// Formato regional con Intl cacheado por locale. Locale por defecto es-DO; moneda por defecto DOP.
import { dateStyle, dayLabel, dayMonthLabel } from '../core/dates';
import type { IsoDate, Minor } from '../core/types';

export type { IsoDate, Minor };

export const DEFAULT_LOCALE = 'es-DO';
export const DEFAULT_CURRENCY = 'DOP';
const MINUS = '−';
/** El menos de Cuadra es el tipográfico, también en una frase: lo que `Intl` escribe con guion se cambia. */
export const typographicMinus = (text: string): string => text.replace('-', MINUS);

let activeLocale = DEFAULT_LOCALE;
export function setLocale(locale: string): void {
  activeLocale = locale;
}
export function getLocale(): string {
  return activeLocale;
}

const cache = new Map<string, Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>();
function cached<T extends Intl.NumberFormat | Intl.DateTimeFormat | Intl.RelativeTimeFormat>(
  key: string,
  make: () => T,
): T {
  let hit = cache.get(key) as T | undefined;
  if (hit === undefined) {
    hit = make();
    cache.set(key, hit);
  }
  return hit;
}

/** Cuántos hay, con el separador de miles de la app. */
export const formatCount = (n: number): string => new Intl.NumberFormat(activeLocale).format(n);

export interface MoneyFormatOptions {
  locale?: string;
  currency?: string;
  /** Decimales de la unidad menor (2 para DOP). */
  decimals?: number;
  /** 'auto': solo el signo menos; 'always': también `+` en positivos. */
  sign?: 'auto' | 'always';
  compact?: boolean;
  /** Sin símbolo de moneda (para tablas con la moneda en la cabecera). */
  hideSymbol?: boolean;
}

/** Texto decimal exacto (sin pasar por flotantes) de un entero en unidad menor. */
export function minorToDecimalString(minor: Minor, decimals: number): string {
  const negative = minor < 0;
  const digits = BigInt(Math.abs(minor)).toString().padStart(decimals + 1, '0');
  const int = digits.slice(0, digits.length - decimals);
  const frac = digits.slice(digits.length - decimals);
  return `${negative ? '-' : ''}${int}${decimals > 0 ? `.${frac}` : ''}`;
}

/** Un monto de ejemplo escrito como lo vuelve a leer un campo, con los separadores elegidos. */
export const amountExample = (decimals = 2): string => formatMoney(1500 * 10 ** decimals, { decimals, hideSymbol: true });

export function formatMoney(minor: Minor, options: MoneyFormatOptions = {}): string {
  if (!Number.isSafeInteger(minor)) throw new RangeError('formatMoney espera un entero en unidad menor');
  const { locale = activeLocale, currency = DEFAULT_CURRENCY, decimals = 2, sign = 'auto', compact = false } = options;
  const hideSymbol = options.hideSymbol === true;
  const formatter = cached(`n|${locale}|${currency}|${decimals}|${compact}|${hideSymbol}`, () =>
    new Intl.NumberFormat(locale, {
      ...(hideSymbol ? { style: 'decimal' as const } : { style: 'currency' as const, currency }),
      minimumFractionDigits: compact ? 0 : decimals,
      maximumFractionDigits: compact ? 1 : decimals,
      ...(compact ? { notation: 'compact' as const } : {}),
    }),
  );
  const absolute = minorToDecimalString(Math.abs(minor), decimals);
  // Intl admite cadenas decimales exactas (ES2023); los tipos de lib aún no lo reflejan.
  const body = (formatter as { format(value: string): string }).format(absolute);
  if (minor < 0) return `${MINUS}${body}`;
  if (minor > 0 && sign === 'always') return `+${body}`;
  return body;
}

function parseIso(iso: IsoDate): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (match === null) throw new RangeError(`Fecha ISO inválida: ${iso}`);
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]) };
}

/** Fecha de calendario como instante UTC al mediodía: inmune a la zona horaria al formatear con UTC. */
function utcNoon(iso: IsoDate): Date {
  const { year, month, day } = parseIso(iso);
  return new Date(Date.UTC(year, month - 1, day, 12));
}

function dateFormatter(locale: string, key: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  return cached(`d|${locale}|${key}`, () => new Intl.DateTimeFormat(locale, { ...options, timeZone: 'UTC' }));
}

function cleanMonth(text: string): string {
  return text.replace(/\./g, '');
}

/** `26 nov 2026`, o en números si así se eligió en Ajustes. */
export function formatDate(iso: IsoDate, locale: string = activeLocale): string {
  if (dateStyle() !== 'words') return dayLabel(iso);
  return cleanMonth(
    dateFormatter(locale, 'date', { day: 'numeric', month: 'short', year: 'numeric' }).format(utcNoon(iso)),
  ).replace(/ de /g, ' ');
}

/** `26 nov`, `26/11` o `11-26`. */
export function formatDayMonth(iso: IsoDate, locale: string = activeLocale): string {
  if (dateStyle() !== 'words') return dayMonthLabel(iso);
  return cleanMonth(dateFormatter(locale, 'dayMonth', { day: 'numeric', month: 'short' }).format(utcNoon(iso))).replace(/ de /g, ' ');
}

/** ¿Se entiende sin el año? El de hoy, o a menos de medio año: en diciembre, «5 ene» solo puede ser el que viene. */
export const isNearDate = (iso: IsoDate, today: IsoDate): boolean => iso.slice(0, 4) === today.slice(0, 4) || Math.abs(dayDiff(iso, today)) < 183;

/** `26 nov`, y con el año si hace falta: `26 nov 2024`. */
export const formatShortDate = (iso: IsoDate, today: IsoDate): string => (isNearDate(iso, today) ? formatDayMonth(iso) : formatDate(iso));

/** `lunes`: qué día de la semana cae. */
export function formatWeekday(iso: IsoDate, locale: string = activeLocale): string {
  return dateFormatter(locale, 'weekday', { weekday: 'long' }).format(utcNoon(iso));
}

/** `martes 26 nov`, y con `year`, `martes 26 nov 2026`. */
export function formatLongDay(iso: IsoDate, options: { year?: boolean } = {}, locale: string = activeLocale): string {
  return `${formatWeekday(iso, locale)} ${options.year === true ? formatDate(iso, locale) : formatDayMonth(iso, locale)}`;
}

/** `miércoles`. */
export const formatWeekdayOf = (iso: IsoDate, locale: string = activeLocale): string => dateFormatter(locale, 'weekday', { weekday: 'long' }).format(utcNoon(iso));
/** `mié`. */
export const formatWeekdayShort = (iso: IsoDate, locale: string = activeLocale): string => cleanMonth(dateFormatter(locale, 'weekdayShort', { weekday: 'short' }).format(utcNoon(iso)));

export function dayDiff(a: IsoDate, b: IsoDate): number {
  return Math.round((utcNoon(a).getTime() - utcNoon(b).getTime()) / 86_400_000);
}

/** `Hoy`, `Ayer` o `jueves 26`. */
export function formatDayHeader(iso: IsoDate, today: IsoDate, locale: string = activeLocale): string {
  const diff = dayDiff(iso, today);
  if (diff === 0) return 'Hoy';
  if (diff === -1) return 'Ayer';
  return dateFormatter(locale, 'day', { weekday: 'long', day: 'numeric' }).format(utcNoon(iso)).replace(',', '');
}

/** La cabecera de un día en una lista: `Hoy`, `Ayer` o `Jueves 26 nov`, con su año si no es este. */
export function formatDayTitle(iso: IsoDate, today: IsoDate, locale: string = activeLocale): string {
  const diff = dayDiff(iso, today);
  if (diff === 0) return 'Hoy';
  if (diff === -1) return 'Ayer';
  const text = formatLongDay(iso, { year: iso.slice(0, 4) !== today.slice(0, 4) }, locale);
  return text.charAt(0).toLocaleUpperCase(locale) + text.slice(1);
}

/** `hoy`, `ayer`, `hace 3 días`, `en 2 días`. */
export function formatRelativeDay(iso: IsoDate, today: IsoDate, locale: string = activeLocale): string {
  const formatter = cached(`r|${locale}`, () => new Intl.RelativeTimeFormat(locale, { numeric: 'auto' }));
  return formatter.format(dayDiff(iso, today), 'day');
}

/** `enero` … `diciembre`: `month` de 1 a 12. */
export function formatMonthName(month: number, locale: string = activeLocale): string {
  return dateFormatter(locale, 'monthName', { month: 'long' }).format(new Date(Date.UTC(2026, month - 1, 15, 12)));
}

/** Un mes suelto, `2027-03`: `marzo`, y `marzo de 2028` si no es de este año. Corto: `mar`, `mar 2028`. */
export function formatMonthOf(month: string, today: IsoDate, options: { short?: boolean } = {}, locale: string = activeLocale): string {
  const short = options.short === true;
  const name = dateFormatter(locale, short ? 'monthShort' : 'monthName', { month: short ? 'short' : 'long' }).format(utcNoon(`${month}-01`));
  const year = month.slice(0, 4);
  return year === today.slice(0, 4) ? cleanMonth(name) : `${cleanMonth(name)}${short ? ' ' : ' de '}${year}`;
}

/** Mes corto para ejes: «nov», y «ene 26» con el año. Vale con «2026-11» o con un día de ese mes. */
export function shortMonth(key: string, withYear = false, locale: string = activeLocale): string {
  const month = formatMonthOf(key.slice(0, 7), key, { short: true }, locale);
  return withYear ? `${month} ${key.slice(2, 4)}` : month;
}

/** `lunes` … `domingo`: `day` de 1 a 7. */
export function formatWeekdayName(day: number, locale: string = activeLocale): string {
  // El 1 de junio de 2026 es lunes.
  return dateFormatter(locale, 'weekday', { weekday: 'long' }).format(new Date(Date.UTC(2026, 5, day, 12)));
}

export type PeriodKind = 'month' | 'quarter' | 'year';

/** `noviembre 2026`, `T4 2026`, `2026`. `iso` es cualquier día del periodo. */
export function formatPeriod(iso: IsoDate, kind: PeriodKind, locale: string = activeLocale): string {
  const { year, month } = parseIso(iso);
  if (kind === 'year') return String(year);
  if (kind === 'quarter') return `T${Math.ceil(month / 3)} ${year}`;
  return dateFormatter(locale, 'month', { month: 'long', year: 'numeric' }).format(utcNoon(iso)).replace(' de ', ' ');
}
