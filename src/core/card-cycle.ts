// Tarjeta de crédito: día de corte y día límite. Módulo puro. Los dos son días del mes; en un mes más corto valen el
// último, así que un corte el 31 cae el 28 de febrero y vuelve al 31 en marzo.
import { addDays, addMonths, diffDays, monthKey, monthRange } from './dates';
import type { IsoDate, Minor } from './types';

export interface CardTerms {
  /** 1 a 31. */
  closingDay: number;
  dueDay: number;
}
export interface CardCycle {
  /** El último corte ya cerrado. El propio día de corte todavía entran compras. */
  closedOn: IsoDate;
  /** Hasta cuándo se paga ese corte. */
  dueOn: IsoDate;
  nextClosing: IsoDate;
}

/** El día `day` de un mes 'YYYY-MM', o el último si no llega. */
export function closingOn(month: string, day: number): IsoDate {
  const { to } = monthRange(month);
  const wanted = `${month}-${String(day).padStart(2, '0')}`;
  return wanted < to ? wanted : to;
}
const monthAfter = (month: string, n: number): string => monthKey(addMonths(`${month}-01`, n));

/** Hasta cuándo se paga lo que se cortó el día `closedOn`. */
export function dueOf(terms: CardTerms, closedOn: IsoDate): IsoDate {
  const month = monthKey(closedOn);
  if (terms.dueDay <= terms.closingDay) return closingOn(monthAfter(month, 1), terms.dueDay);
  const due = closingOn(month, terms.dueDay);
  // Corte el 28 y límite el 30, en febrero: los mismos dos días después.
  return due > closedOn ? due : addDays(closedOn, terms.dueDay - terms.closingDay);
}

export function cardCycle(terms: CardTerms, today: IsoDate): CardCycle {
  const month = monthKey(today);
  const here = closingOn(month, terms.closingDay);
  const [closedOn, nextClosing] = here < today ? [here, closingOn(monthAfter(month, 1), terms.closingDay)] : [closingOn(monthAfter(month, -1), terms.closingDay), here];
  return { closedOn, dueOn: dueOf(terms, closedOn), nextClosing };
}

/** none: no se debía nada al cortar. open, soon (última semana) y late: falta algo por pagar. */
export type CardBillState = 'none' | 'open' | 'soon' | 'late' | 'paid';
export interface CardBill extends CardCycle {
  /** Lo que se debía al cortar. */
  billMinor: Minor;
  /** Lo que falta para dejarlo en cero. */
  leftMinor: Minor;
  state: CardBillState;
  /** Días hasta el límite; negativo si ya pasó. */
  daysLeft: number;
}

/** Con cuántos días de adelanto se dice que un corte está por vencer. */
export const CARD_SOON_DAYS = 7;

/** `balanceAtClosingMinor`: saldo de la tarjeta al final del día de corte (en negativo se debe). `paidSinceMinor`: lo transferido a ella después. */
export function cardBill(input: { terms: CardTerms; today: IsoDate; balanceAtClosingMinor: Minor; paidSinceMinor: Minor }): CardBill {
  const cycle = cardCycle(input.terms, input.today);
  const billMinor = Math.max(0, -input.balanceAtClosingMinor);
  const leftMinor = Math.max(0, billMinor - input.paidSinceMinor);
  const daysLeft = diffDays(input.today, cycle.dueOn);
  const state: CardBillState = billMinor === 0 ? 'none' : leftMinor === 0 ? 'paid' : daysLeft < 0 ? 'late' : daysLeft <= CARD_SOON_DAYS ? 'soon' : 'open';
  return { ...cycle, billMinor, leftMinor, state, daysLeft };
}

/** Compra en cuotas: todas iguales y la última con lo que sobra. Se anota como un fijo con fin. */
export function installments(totalMinor: Minor, times: number): { amountMinor: Minor; lastMinor: Minor; times: number } {
  if (!Number.isInteger(times) || times < 1 || totalMinor < times) throw new RangeError(`cuotas imposibles: ${totalMinor} en ${times}`);
  const amountMinor = Math.floor(totalMinor / times);
  return { amountMinor, lastMinor: totalMinor - amountMinor * (times - 1), times };
}
