// Feriados dominicanos y días laborables. Los años con lista oficial van copiados de ella; los demás se derivan de la
// Ley 139-97 y salen sin confirmar, porque cada año el Ministerio de Trabajo publica la suya y puede cambiar.
//
// Traslado (Ley 139-97): martes o miércoles, al lunes anterior; jueves o viernes, al lunes siguiente. Los sábados no se
// mueven. El 1 de mayo en domingo pasa al lunes. El 16 de agosto no se mueve cuando empieza un periodo presidencial.
import { addDays, addMonths, fromIsoDate, isIsoDate, monthRange } from '../../dates';
import type { IsoDate } from './types';

export type HolidayKey =
  | 'new_year' // 1 ene
  | 'kings' // 6 ene
  | 'altagracia' // 21 ene
  | 'duarte' // 26 ene
  | 'independence' // 27 feb
  | 'good_friday'
  | 'labor' // 1 may
  | 'corpus_christi'
  | 'restoration' // 16 ago
  | 'mercedes' // 24 sep
  | 'constitution' // 6 nov
  | 'christmas'; // 25 dic

export interface Holiday {
  key: HolidayKey;
  /** El día que no se trabaja. */
  date: IsoDate;
}
export interface HolidayYear {
  holidays: readonly Holiday[];
  source: string;
  confirmed: boolean;
}

const year = (list: Record<HolidayKey, string>, y: number): Holiday[] => Object.entries(list).map(([key, day]) => ({ key: key as HolidayKey, date: `${y}-${day}` }));

/** Listas publicadas. Para añadir un año: copiarla aquí con su fuente. La prueba la compara con la regla. */
export const OFFICIAL_HOLIDAYS: Readonly<Record<number, HolidayYear>> = {
  2026: {
    holidays: year(
      {
        new_year: '01-01',
        kings: '01-05',
        altagracia: '01-21',
        duarte: '01-26',
        independence: '02-27',
        good_friday: '04-03',
        labor: '05-04',
        corpus_christi: '06-04',
        restoration: '08-16',
        mercedes: '09-24',
        constitution: '11-09',
        christmas: '12-25',
      },
      2026,
    ),
    source: 'Calendario del contribuyente 2026, DGII',
    confirmed: true,
  },
  2027: {
    holidays: year(
      {
        new_year: '01-01',
        kings: '01-04',
        altagracia: '01-21',
        duarte: '01-25',
        independence: '02-27',
        good_friday: '03-26',
        labor: '05-01',
        corpus_christi: '05-27',
        restoration: '08-16',
        mercedes: '09-24',
        constitution: '11-06',
        christmas: '12-25',
      },
      2027,
    ),
    source: 'Feriados de 2027, Ministerio de Trabajo',
    confirmed: true,
  },
};

/** Domingo de Pascua (cálculo gregoriano de Meeus). */
export function easterSunday(y: number): IsoDate {
  const a = y % 19;
  const b = Math.floor(y / 100);
  const c = y % 100;
  const h = (19 * a + b - Math.floor(b / 4) - Math.floor((b - Math.floor((b + 8) / 25) + 1) / 3) + 15) % 30;
  const l = (32 + 2 * (b % 4) + 2 * Math.floor(c / 4) - h - (c % 4)) % 7;
  const m = Math.floor((a + 11 * h + 22 * l) / 451);
  const n = h + l - 7 * m + 114;
  return `${String(y).padStart(4, '0')}-${String(Math.floor(n / 31)).padStart(2, '0')}-${String((n % 31) + 1).padStart(2, '0')}`;
}

/** 0 domingo … 6 sábado. */
const weekday = (date: IsoDate): number => fromIsoDate(date).getDay();
const SHIFT = [0, 0, -1, -2, 4, 3, 0]; // por día de la semana

/** La lista según la ley, sin mirar la publicada. */
export function deriveHolidays(y: number): Holiday[] {
  const on = (day: string): IsoDate => `${String(y).padStart(4, '0')}-${day}`;
  const moved = (day: string): IsoDate => addDays(on(day), SHIFT[weekday(on(day))]!);
  const labor = weekday(on('05-01')) === 0 ? on('05-02') : moved('05-01');
  const easter = easterSunday(y);
  return [
    { key: 'new_year', date: on('01-01') },
    { key: 'kings', date: moved('01-06') },
    { key: 'altagracia', date: on('01-21') },
    { key: 'duarte', date: moved('01-26') },
    { key: 'independence', date: on('02-27') },
    { key: 'good_friday', date: addDays(easter, -2) },
    { key: 'labor', date: labor },
    { key: 'corpus_christi', date: addDays(easter, 60) },
    { key: 'restoration', date: y % 4 === 0 ? on('08-16') : moved('08-16') },
    { key: 'mercedes', date: on('09-24') },
    { key: 'constitution', date: moved('11-06') },
    { key: 'christmas', date: on('12-25') },
  ];
}

const cache = new Map<number, HolidayYear>();
export function holidaysOf(y: number): HolidayYear {
  const known = OFFICIAL_HOLIDAYS[y] ?? cache.get(y);
  if (known !== undefined) return known;
  const derived: HolidayYear = { holidays: deriveHolidays(y), source: 'Calculado con la Ley 139-97; falta la lista oficial del año', confirmed: false };
  cache.set(y, derived);
  return derived;
}

export function holidayOn(date: IsoDate): Holiday | null {
  if (!isIsoDate(date)) throw new RangeError(`fecha inválida: ${String(date)}`);
  return holidaysOf(Number(date.slice(0, 4))).holidays.find((h) => h.date === date) ?? null;
}

export function isBusinessDay(date: IsoDate): boolean {
  const day = weekday(date);
  return day !== 0 && day !== 6 && holidayOn(date) === null;
}

/** El mismo día si se trabaja; si no, el siguiente en que se trabaje. */
export function onOrNextBusinessDay(date: IsoDate): IsoDate {
  let d = date;
  while (!isBusinessDay(d)) d = addDays(d, 1);
  return d;
}

/** El último día laborable del mes 'AAAA-MM'. */
export function lastBusinessDay(month: string): IsoDate {
  let d = monthRange(month).to;
  while (!isBusinessDay(d)) d = addDays(d, -1);
  return d;
}

/** El enésimo día laborable del mes, contando desde 1. */
export function nthBusinessDay(month: string, n: number): IsoDate {
  let d = onOrNextBusinessDay(`${month}-01`);
  for (let i = 1; i < n; i += 1) d = onOrNextBusinessDay(addDays(d, 1));
  return d;
}

/** 'AAAA-MM' más n meses. */
export const shiftMonth = (month: string, n: number): string => addMonths(`${month}-01`, n).slice(0, 7);
