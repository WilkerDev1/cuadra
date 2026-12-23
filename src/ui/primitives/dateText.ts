// Escribir y recorrer fechas, sin pantalla: qué día quiere decir lo escrito, los atajos y las semanas de un mes.
import { addDays, addMonths, dateStyle, isIsoDate, monthRange, shiftMonth, type IsoDate } from '../../core/dates';
import { normalizeForSearch } from './text';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const pad = (n: number | string) => String(n).padStart(2, '0');

/** Como se escribe a mano: `23/12/2026`, o `2026-12-23` si así se eligieron las fechas en Ajustes. */
export function typedDate(iso: IsoDate): string {
  if (!isIsoDate(iso) || dateStyle() === 'iso') return iso;
  const [y, m, d] = iso.split('-');
  return `${d}/${m}/${y}`;
}

const make = (y: number, m: number, d: number): IsoDate | null => {
  const iso = `${String(y).padStart(4, '0')}-${pad(m)}-${pad(d)}`;
  return isIsoDate(iso) && y >= 1900 && y <= 2199 ? iso : null;
};
/** «26» es 2026. */
const fullYear = (text: string): number => (text.length <= 2 ? 2000 + Number(text) : Number(text));

/** La fecha escrita entera, con su año: se toma mientras se teclea. */
export function wholeDate(text: string): IsoDate | null {
  const clean = text.trim();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(clean);
  if (iso !== null) return make(Number(iso[1]), Number(iso[2]), Number(iso[3]));
  const dmy = /^(\d{1,2})[/\-. ](\d{1,2})[/\-. ](\d{4})$/.exec(clean) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(clean);
  return dmy === null ? null : make(Number(dmy[3]), Number(dmy[2]), Number(dmy[1]));
}

/** Lo que se quiso decir al dejar el campo: «15», «15/3», «15 mar», «ayer», «23/12/26». `null`: no es una fecha. */
export function readDate(text: string, today: IsoDate): IsoDate | null {
  const clean = normalizeForSearch(text).replace(/[/\-.\s]+$/, '');
  const whole = wholeDate(clean);
  if (whole !== null) return whole;
  const word = { hoy: 0, ayer: -1, anteayer: -2, antier: -2, manana: 1 }[clean];
  if (word !== undefined) return addDays(today, word);
  const [year = 0, month = 1] = today.split('-').map(Number);
  const named = /^(\d{1,2})(?: de)? ([a-z]{3,})(?:(?: del?)? (\d{2}|\d{4}))?$/.exec(clean);
  if (named !== null) {
    const m = MONTHS.indexOf((named[2] ?? '').slice(0, 3)) + 1;
    return m === 0 ? null : make(named[3] === undefined ? year : fullYear(named[3]), m, Number(named[1]));
  }
  const parts = /^(\d{1,2})(?:[/\-. ](\d{1,2})(?:[/\-. ](\d{2}))?)?$/.exec(clean);
  if (parts === null) return null;
  return make(parts[3] === undefined ? year : fullYear(parts[3]), parts[2] === undefined ? month : Number(parts[2]), Number(parts[1]));
}

/** Pone la barra sola al teclear el día y el mes. Al borrar no: no dejaría pasar de ella. */
export function maskDate(next: string, before: string): string {
  if (next.length <= before.length || dateStyle() === 'iso') return next;
  return /^\d{2}$/.test(next) || /^\d{2}\/\d{2}$/.test(next) ? `${next}/` : next;
}

export interface DateLimits {
  min?: IsoDate | undefined;
  max?: IsoDate | undefined;
  /** Hasta qué día está cerrado el libro, incluido. */
  closed?: IsoDate | null | undefined;
}
/** Por qué ese día no vale. */
export function dayProblem(iso: IsoDate, { min, max, closed }: DateLimits): 'closed' | 'min' | 'max' | null {
  if (closed != null && iso <= closed) return 'closed';
  if (min !== undefined && min !== '' && iso < min) return 'min';
  return max !== undefined && max !== '' && iso > max ? 'max' : null;
}

export type DateShortcut = { id: 'today' | 'yesterday' | 'lastMonthEnd' | 'in15' | 'in30' | 'monthEnd' | 'nextMonthEnd'; iso: IsoDate };
/** Lo que casi siempre se elige: hacia atrás en lo que ya pasó; hacia delante, contando desde `from`, en lo que vence. */
export function dateShortcuts(ahead: boolean, today: IsoDate, from: IsoDate, limits: DateLimits): DateShortcut[] {
  const endOf = (month: string) => monthRange(month).to;
  const month = from.slice(0, 7);
  const all: DateShortcut[] = ahead
    ? [
        { id: 'in15', iso: addDays(from, 15) },
        { id: 'in30', iso: addDays(from, 30) },
        endOf(month) > from ? { id: 'monthEnd', iso: endOf(month) } : { id: 'nextMonthEnd', iso: endOf(shiftMonth(month, 1)) },
      ]
    : [
        { id: 'today', iso: today },
        { id: 'yesterday', iso: addDays(today, -1) },
        { id: 'lastMonthEnd', iso: endOf(shiftMonth(today.slice(0, 7), -1)) },
      ];
  const seen = new Set<string>();
  return all.filter((s) => dayProblem(s.iso, limits) === null && !seen.has(s.iso) && seen.add(s.iso));
}

/** Las semanas de un mes 'YYYY-MM'. Los huecos de antes y después, `null`. */
export function monthWeeks(month: string, weekStart: 1 | 7): (IsoDate | null)[][] {
  const { from, to } = monthRange(month);
  const weekday = new Date(`${from}T12:00:00Z`).getUTCDay(); // 0: domingo
  const lead = weekStart === 7 ? weekday : (weekday + 6) % 7;
  const days: (IsoDate | null)[] = Array.from({ length: lead }, () => null);
  for (let d = from; d <= to; d = addDays(d, 1)) days.push(d);
  while (days.length % 7 !== 0) days.push(null);
  return Array.from({ length: days.length / 7 }, (_, i) => days.slice(i * 7, i * 7 + 7));
}

/** A qué día se va con una tecla dentro del calendario; `null` si la tecla no mueve. */
export function moveDay(iso: IsoDate, key: string, shift: boolean, weekStart: 1 | 7): IsoDate | null {
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[key];
  if (step !== undefined) return addDays(iso, step);
  if (key === 'PageUp') return addMonths(iso, shift ? -12 : -1);
  if (key === 'PageDown') return addMonths(iso, shift ? 12 : 1);
  if (key !== 'Home' && key !== 'End') return null;
  const weekday = new Date(`${iso}T12:00:00Z`).getUTCDay();
  const at = weekStart === 7 ? weekday : (weekday + 6) % 7;
  return addDays(iso, key === 'Home' ? -at : 6 - at);
}
