// Qué facturas salen en su lista, en qué grupo, y dónde cae cada una en el dibujo de la espera. El dinero y los días llegan
// contados del núcleo (`invoices.outlook`).
import type { InvoiceFilter, InvoiceOutlook, InvoiceState, InvoiceSummary, IsoDate, WaitingInvoice } from '../../../core';
import { dayDiff } from '../../../i18n/format';

/** Lo que se está mirando: `?ver=`. `waiting` es toda la cifra de «Por cobrar». */
export const INVOICE_VIEWS = { all: null, waiting: 'pendientes', overdue: 'vencidas', onTime: 'a-tiempo', paid: 'cobradas', quotes: 'cotizaciones' } as const;
export type InvoiceView = keyof typeof INVOICE_VIEWS;
export const viewOf = (ver: string | null): InvoiceView => (Object.keys(INVOICE_VIEWS) as InvoiceView[]).find((v) => ver !== null && INVOICE_VIEWS[v] === ver) ?? 'all';

/** El filtro del núcleo que suma justo la cifra que se tocó. */
export function filterOf(view: InvoiceView, since: IsoDate | null): InvoiceFilter {
  if (view === 'quotes') return { kinds: ['quote'] };
  if (view === 'all') return { kinds: ['invoice', 'credit_note'] };
  if (view === 'paid') return { kinds: ['invoice'], states: ['paid'], ...(since === null ? {} : { from: since }) };
  return { kinds: ['invoice'], states: view === 'overdue' ? ['overdue'] : view === 'onTime' ? ['open', 'partial'] : ['overdue', 'open', 'partial'] };
}

export type InvoiceGroupId = 'draft' | 'overdue' | 'waiting' | 'paid' | 'rest' | 'valid' | 'accepted' | 'expired';
const GROUP: Record<InvoiceState, InvoiceGroupId> = { draft: 'draft', overdue: 'overdue', open: 'waiting', partial: 'waiting', paid: 'paid', uncollectible: 'rest', voided: 'rest', accepted: 'accepted', expired: 'expired' };
const ORDER: readonly InvoiceGroupId[] = ['draft', 'overdue', 'waiting', 'valid', 'paid', 'accepted', 'expired', 'rest'];

export function groupInvoice(i: Pick<InvoiceSummary, 'kind' | 'state'>): InvoiceGroupId {
  if (i.state === 'open' && i.kind !== 'invoice') return i.kind === 'quote' ? 'valid' : 'rest';
  return GROUP[i.state];
}
/** Lo que vence antes, delante; lo que no tiene fecha, al final. */
export const byDue = (a: { dueDate: IsoDate | null }, b: { dueDate: IsoDate | null }): number => (a.dueDate ?? '9999').localeCompare(b.dueDate ?? '9999');
/** Primero lo que hay que hacer. Lo que se espera, por lo que vence antes; lo demás, de lo nuevo a lo viejo. */
export function groupInvoices(items: readonly InvoiceSummary[]): { id: InvoiceGroupId; items: InvoiceSummary[] }[] {
  return ORDER.map((id) => {
    const own = items.filter((i) => groupInvoice(i) === id);
    if (id === 'overdue' || id === 'waiting') own.sort(byDue);
    return { id, items: own };
  }).filter((g) => g.items.length > 0);
}

/** Días que se tardó en cobrarla entera. `null`: aún falta, o la cerró una nota de crédito. */
export const daysToPay = (i: Pick<InvoiceSummary, 'issueDate' | 'paidDate'>): number | null => (i.paidDate === null ? null : Math.max(dayDiff(i.paidDate, i.issueDate), 0));

/** Los tramos del dibujo: doce, de cinco, diez, quince o treinta días. En el último cabe todo lo que se pase. */
export const WAIT_BINS = 12;
const STEPS = [5, 10, 15, 30] as const;

export interface WaitBin {
  /** Días desde que se dio, del primero del tramo. */
  from: number;
  /** Las que siguen esperando, de más a menos vieja. */
  waiting: WaitingInvoice[];
  /** Cuántas se cobraron a esos días. */
  paid: number;
}
export interface WaitLine {
  step: number;
  bins: WaitBin[];
  /** En qué tramo cae lo que suelen tardar. */
  typical: number | null;
}

export function waitLine({ waiting, paid }: Pick<InvoiceOutlook, 'waiting' | 'paid'>): WaitLine {
  const most = Math.max(0, ...waiting.map((w) => w.days), ...paid.days);
  const step = STEPS.find((s) => most < s * WAIT_BINS) ?? STEPS.at(-1)!;
  const at = (days: number) => Math.min(Math.floor(days / step), WAIT_BINS - 1);
  const bins = Array.from({ length: WAIT_BINS }, (_, i): WaitBin => ({ from: i * step, waiting: [], paid: 0 }));
  for (const w of waiting) bins[at(w.days)]!.waiting.push(w);
  for (const d of paid.days) bins[at(d)]!.paid += 1;
  return { step, bins, typical: paid.typicalDays === null ? null : at(paid.typicalDays) };
}
