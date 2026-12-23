// Cuánto ITBIS cuenta de verdad. Lo comparten Impuestos, los libros y la hoja del IT-1. Puro.
import { diffDays, isIsoDate } from '../../dates';
import { shareOut } from '../../split';
import type { IsoDate, Minor } from './types';

const NOTE_DAYS = 30;

/** Una nota de crédito de más de 30 días baja la venta y no el ITBIS (art. 338). Sin saber la fecha de la factura, cuenta. */
export const isLateNote = (originalDate: IsoDate | null, noteDate: IsoDate): boolean => originalDate !== null && isIsoDate(originalDate) && diffDays(originalDate, noteDate) > NOTE_DAYS;

/** Lo que va al costo de un comprobante, repartido entre los ITBIS que respalda. Nunca más de lo que hay. */
export function shareCost(costMinor: Minor, vatMinor: readonly Minor[]): Minor[] {
  const all = vatMinor.reduce((s, v) => s + v, 0);
  return all === 0 || costMinor === 0 ? vatMinor.map(() => 0) : shareOut(Math.min(costMinor, all), vatMinor);
}
