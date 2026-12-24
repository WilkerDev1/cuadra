// Las facturas contadas (ARCHITECTURE.md 3.14): qué falta por cobrar, cuánto lleva esperando cada una y cuánto suele tardar la
// gente en pagar. Puro; lo trae `invoices.outlook`.
import { diffDays } from './dates';
import type { InvoiceState } from './invoice-math';
import { Money } from './money';
import { HABIT_MONTHS, middle } from './people';
import type { Id, IsoDate, Minor } from './types';

/** Con una sola no se sabe cuánto suelen tardar. */
export const PAID_MIN = 2;

export interface OutlookInvoice {
  id: Id;
  number: number | null;
  contact: { id: Id; name: string } | null;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  totalMinor: Minor;
  pendingMinor: Minor;
  state: InvoiceState;
  paidDate: IsoDate | null;
}
/** Una factura sin cobrar del todo. */
export interface WaitingInvoice extends Pick<OutlookInvoice, 'id' | 'number' | 'contact' | 'dueDate' | 'pendingMinor'> {
  /** Desde que se dio. */
  days: number;
  overdue: boolean;
}
export interface InvoiceOutlook {
  date: IsoDate;
  /** Lo que falta de las facturas: lo vencido y lo que aún está a tiempo. */
  pendingMinor: Minor;
  overdueMinor: Minor;
  onTimeMinor: Minor;
  /** La que más lleva esperando, primero. */
  waiting: WaitingInvoice[];
  paid: {
    /** Se cuentan las que se dieron desde este día. */
    since: IsoDate;
    count: number;
    /** Lo que decían: la suma de sus totales. */
    totalMinor: Minor;
    /** De cada una, los días que pasaron hasta cobrarla entera, de menos a más. Sin las que cerró una nota de crédito. */
    days: number[];
    /** Lo de en medio de esos días. null: aún no hay costumbre. */
    typicalDays: number | null;
  };
}

/** Desde cuándo se cuenta lo cobrado: el primer día del mes, hace un año menos uno. */
export function paidSince(today: IsoDate): IsoDate {
  const at = Number(today.slice(0, 4)) * 12 + Number(today.slice(5, 7)) - HABIT_MONTHS;
  return `${Math.floor(at / 12)}-${String((at % 12) + 1).padStart(2, '0')}-01`;
}

/** `invoices`: las de un espacio o las de una persona, solo facturas (ni cotizaciones ni notas de crédito). */
export function invoiceOutlook(invoices: readonly OutlookInvoice[], today: IsoDate): InvoiceOutlook {
  const since = paidSince(today);
  const waiting = invoices
    .filter((i) => i.state === 'open' || i.state === 'partial' || i.state === 'overdue')
    .map((i): WaitingInvoice => ({ id: i.id, number: i.number, contact: i.contact, dueDate: i.dueDate, pendingMinor: i.pendingMinor, days: Math.max(diffDays(i.issueDate, today), 0), overdue: i.state === 'overdue' }))
    .sort((a, b) => b.days - a.days || b.pendingMinor - a.pendingMinor);
  const paid = invoices.filter((i) => i.state === 'paid' && i.issueDate >= since);
  const days = paid.flatMap((i) => (i.paidDate === null ? [] : [Math.max(diffDays(i.issueDate, i.paidDate), 0)])).sort((a, b) => a - b);
  const sum = (list: readonly WaitingInvoice[]): Minor => Money.sum(list.map((i) => i.pendingMinor));
  return {
    date: today,
    pendingMinor: sum(waiting),
    overdueMinor: sum(waiting.filter((i) => i.overdue)),
    onTimeMinor: sum(waiting.filter((i) => !i.overdue)),
    waiting,
    paid: { since, count: paid.length, totalMinor: Money.sum(paid.map((i) => i.totalMinor)), days, typicalDays: days.length < PAID_MIN ? null : middle(days) },
  };
}
