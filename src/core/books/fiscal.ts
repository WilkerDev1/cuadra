// Año fiscal: empieza el día 1 del mes que diga `books.fiscalYearStart`. Puro.
import { addDays, addMonths, monthKey, monthRange } from '../dates';
import type { IsoDate } from '../types';

export const isFiscalMonth = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 1 && v <= 12;

export interface FiscalYear {
  from: IsoDate;
  to: IsoDate;
  /** '2026', o '2026-2027' si cruza dos años. */
  label: string;
}

export function fiscalYearOf(date: IsoDate, startMonth: number): FiscalYear {
  const year = Number(date.slice(0, 4)) - (Number(date.slice(5, 7)) < startMonth ? 1 : 0);
  const from = `${String(year).padStart(4, '0')}-${String(startMonth).padStart(2, '0')}-01`;
  return { from, to: addDays(addMonths(from, 12), -1), label: startMonth === 1 ? String(year) : `${year}-${year + 1}` };
}

/**
 * El mismo tramo un año antes. Un fin de mes sigue siendo fin de mes (29 de febrero incluido), salvo que `to` sea solo
 * hasta donde se ha llegado (`cut`): entonces se comparan los mismos días, y el 28 de febrero va contra el 28.
 */
export function lastYearRange(from: IsoDate, to: IsoDate, cut = false): { from: IsoDate; to: IsoDate } {
  const shifted = addMonths(to, -12);
  return { from: addMonths(from, -12), to: !cut && monthRange(monthKey(to)).to === to ? monthRange(monthKey(shifted)).to : shifted };
}
