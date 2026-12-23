// La cuenta de las facturas (ARCHITECTURE.md 3.14). Puro: lo usan el servicio y la vista previa del formulario, y dan
// lo mismo. Todo en enteros de unidad menor.
//
// Redondeo:
// - importe de la línea = cantidad × precio, al centavo más cercano (la mitad hacia arriba);
// - el ITBIS se redondea por línea, sobre el importe menos su descuento, y el de la factura es la suma. Así cada línea
//   se puede comprobar sola y el total siempre es la suma de lo que se ve;
// - con precios que ya traen el ITBIS, el total de la línea es exactamente cantidad × precio: el céntimo que sobra al
//   sacar el impuesto se queda en el impuesto y, si son muchas unidades, en el descuento.
import { diffDays } from './dates';
import { DomainError } from './errors';
import { applyRate, baseWithin } from './fiscal/do/rounding';
import { MAX_MINOR, Money } from './money';
import { computeTaxes, isVatWithholding, taxRejected, type TaxRules } from './tax-math';
import type { Id, InvoiceKind, InvoiceLine, IsoDate, Minor, TaxAmount } from './types';

export const MAX_QUANTITY_MILLI = 1_000_000_000_000;
const RATE = 10_000;

export interface InvoiceLineInput {
  description: string;
  /** Milésimas: 1.5 = 1500. Por defecto, 1. */
  quantityMilli?: number;
  unitPriceMinor: Minor;
  /** El precio (y el descuento en dinero) ya trae el impuesto dentro. */
  priceIncludesTax?: boolean;
  /** En dinero o en porcentaje (puntos básicos), uno de los dos. */
  discountMinor?: Minor;
  discountBp?: number;
  taxId?: Id | null;
  /** El impuesto ya calculado, al volver a guardar una línea. Se respeta si es el suyo, céntimo arriba o abajo. */
  taxMinor?: Minor;
}

const invalid = (field: string, value: unknown, more: Record<string, unknown> = {}) => new DomainError('invalid_amount', { field, amount: value, ...more });

/** Cuánto puede separarse el impuesto escrito del calculado: un céntimo por unidad, con tope de un peso. */
const slack = (quantityMilli: number): Minor => Math.min(100, Math.max(2, Math.ceil(quantityMilli / 1000)));

/** Una línea con su importe. `rateBp`: la tasa de su impuesto; null si no lleva. */
export function computeLine(input: InvoiceLineInput, rateBp: number | null): InvoiceLine {
  const quantityMilli = input.quantityMilli ?? 1000;
  if (!Number.isInteger(quantityMilli) || quantityMilli < 1 || quantityMilli > MAX_QUANTITY_MILLI) throw invalid('quantityMilli', quantityMilli);
  if (!Money.isValidAmount(input.unitPriceMinor)) throw invalid('unitPriceMinor', input.unitPriceMinor);
  if (input.discountMinor !== undefined && !Money.isValidAmount(input.discountMinor)) throw invalid('discountMinor', input.discountMinor);
  const bp = input.discountBp;
  if (bp !== undefined && (!Number.isInteger(bp) || bp < 0 || bp > RATE)) throw invalid('discountBp', bp);

  const rate = rateBp ?? 0;
  const line = (unitPriceMinor: Minor, discountMinor: Minor, taxMinor: Minor): InvoiceLine => {
    const totalMinor = Money.add(Money.sub(Money.mulDiv(quantityMilli, unitPriceMinor, 1000), discountMinor), taxMinor);
    if (totalMinor > MAX_MINOR) throw invalid('totalMinor', totalMinor);
    return { description: input.description.trim(), quantityMilli, unitPriceMinor, discountMinor, taxId: input.taxId ?? null, taxMinor, totalMinor };
  };
  const amount = Money.mulDiv(quantityMilli, input.unitPriceMinor, 1000);
  const discount = input.discountMinor ?? (bp === undefined ? 0 : applyRate(amount, bp));
  if (discount > amount) throw invalid('discountMinor', discount, { reason: 'discount_too_large', max: amount });

  if (input.priceIncludesTax !== true || rate === 0) {
    const expected = applyRate(amount - discount, rate);
    if (input.taxMinor === undefined) return line(input.unitPriceMinor, discount, expected);
    if (!Money.isValidAmount(input.taxMinor) || Math.abs(input.taxMinor - expected) > (rate === 0 ? 0 : slack(quantityMilli))) throw invalid('taxMinor', input.taxMinor, { reason: 'tax_mismatch', expected });
    return line(input.unitPriceMinor, discount, input.taxMinor);
  }

  // Con el impuesto dentro, lo que se cobra es sagrado: se busca un precio sin impuesto que lo explique.
  const total = amount - discount;
  const base = baseWithin(total, rate);
  const price = baseWithin(input.unitPriceMinor, rate);
  if (discount === 0) {
    const net = Money.mulDiv(quantityMilli, price, 1000);
    const tax = total - net;
    if (tax >= 0 && Math.abs(tax - applyRate(net, rate)) <= slack(quantityMilli)) return line(price, 0, tax);
  }
  for (let p = price; ; p += 1) {
    const net = Money.mulDiv(quantityMilli, p, 1000);
    if (net >= base) return line(p, net - base, total - base);
  }
}

export interface InvoiceTotals {
  /** Suma de cantidad × precio, antes de descuentos y sin impuestos. */
  subtotalMinor: Minor;
  discountMinor: Minor;
  taxMinor: Minor;
  /** subtotal − descuento + impuesto. */
  totalMinor: Minor;
}

export function invoiceTotals(lines: readonly InvoiceLine[]): InvoiceTotals {
  let discountMinor = 0;
  let taxMinor = 0;
  let totalMinor = 0;
  for (const l of lines) {
    discountMinor = Money.add(discountMinor, l.discountMinor);
    taxMinor = Money.add(taxMinor, l.taxMinor);
    totalMinor = Money.add(totalMinor, l.totalMinor);
  }
  return { subtotalMinor: Money.add(Money.sub(totalMinor, taxMinor), discountMinor), discountMinor, taxMinor, totalMinor };
}

// ── Cobrar cuando el cliente retiene ─────────────────────────────────────────────────

export interface Collection {
  /** Lo que baja la deuda: lo que entra más lo que se retuvo. */
  grossMinor: Minor;
  withheldMinor: Minor;
  /** Lo que entra de verdad. */
  totalMinor: Minor;
  /** Los impuestos del cobro. Si se retiene ITBIS van también las líneas de ITBIS, que solo sirven de base. */
  taxes: TaxAmount[];
}

/**
 * Cobrar `grossMinor` de una factura reteniendo `withhold`: la base y el ITBIS son la parte que le toca a este cobro de
 * los de la factura, no lo que saldría de partir el monto por la tasa (una factura puede tener líneas exentas).
 */
export function collectionOf(lines: readonly InvoiceLine[], grossMinor: Minor, withhold: readonly Id[], rules: TaxRules): Collection {
  if (withhold.length === 0) return { grossMinor, withheldMinor: 0, totalMinor: grossMinor, taxes: [] };
  const { totalMinor, taxMinor } = invoiceTotals(lines);
  const part = (minor: Minor): Minor => (totalMinor === 0 ? 0 : Money.mulDiv(minor, Math.min(grossMinor, totalMinor), totalMinor));
  const vats = new Map<Id, { base: Minor; amount: Minor }>();
  for (const l of lines) {
    if (l.taxId === null) continue;
    const v = vats.get(l.taxId) ?? { base: 0, amount: 0 };
    vats.set(l.taxId, { base: Money.add(v.base, l.totalMinor - l.taxMinor), amount: Money.add(v.amount, l.taxMinor) });
  }
  const onVat = withhold.some((id) => rules.has(id) && isVatWithholding(rules.get(id)!));
  if (onVat && taxMinor === 0) throw taxRejected('needs_vat');
  // Sin líneas de ITBIS en el cobro, la base de la retención de ISR se dice aparte.
  const base = Math.min(part(totalMinor - taxMinor), grossMinor);
  let left = grossMinor;
  const lent = !onVat
    ? []
    : [...vats].map(([taxId, v]) => {
        const amountMinor = Math.min(part(v.amount), left);
        const baseMinor = Math.min(part(v.base), left - amountMinor);
        left -= baseMinor + amountMinor;
        return { taxId, baseMinor, amountMinor };
      });
  const b = computeTaxes('gross', grossMinor, [...lent, ...withhold.map((taxId) => (onVat ? { taxId } : { taxId, baseMinor: base }))], rules);
  return { grossMinor, withheldMinor: b.withheldMinor, totalMinor: b.totalMinor, taxes: b.lines };
}

// ── Qué pagó cada abono ──────────────────────────────────────────────────────────────

/** Un cargo activo de una deuda: una factura o un fiado. */
export interface LedgerCharge {
  id: Id;
  date: IsoDate;
  createdAt: string;
  amountMinor: Minor;
  invoiceId: Id | null;
}
/** Un abono activo, por lo que de verdad baja la deuda. Una nota de crédito es un abono sin dinero. */
export interface LedgerPayment {
  id: Id;
  date: IsoDate;
  createdAt: string;
  amountMinor: Minor;
  /** A qué facturas se dijo que iba, y cuánto como mucho. */
  links: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }>;
}
export interface Application {
  paymentId: Id;
  chargeId: Id;
  invoiceId: Id | null;
  amountMinor: Minor;
  /** Se dijo a qué factura iba. Si no, cubrió lo más viejo. */
  explicit: boolean;
}
export interface Settlement {
  applications: Application[];
  /** Lo que falta de cada cargo. */
  pending: Map<Id, Minor>;
  /** Lo abonado de más. Si es mayor que cero, no falta nada. */
  creditMinor: Minor;
}

const byAge = (a: { date: IsoDate; createdAt: string; id: Id }, b: { date: IsoDate; createdAt: string; id: Id }): number =>
  a.date < b.date ? -1 : a.date > b.date ? 1 : a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : 1;

/**
 * El reparto efectivo de una deuda. Primero lo que se asignó a una factura, hasta donde alcance el abono y falte en
 * ella; después, lo que sobre de cada abono cubre lo más viejo que quede, sea factura o fiado; el resto es a favor.
 * Por construcción, lo pendiente menos lo que hay a favor es el saldo de la deuda: no pueden decir cosas distintas.
 */
export function settleLedger(charges: readonly LedgerCharge[], payments: readonly LedgerPayment[]): Settlement {
  const due = [...charges].sort(byAge);
  const paid = [...payments].sort(byAge);
  const pending = new Map(due.map((c) => [c.id, c.amountMinor]));
  const left = new Map(paid.map((p) => [p.id, p.amountMinor]));
  const applications: Application[] = [];
  const apply = (p: LedgerPayment, c: LedgerCharge, cap: Minor, explicit: boolean): void => {
    const amountMinor = Math.min(cap, left.get(p.id)!, pending.get(c.id)!);
    if (amountMinor <= 0) return;
    left.set(p.id, left.get(p.id)! - amountMinor);
    pending.set(c.id, pending.get(c.id)! - amountMinor);
    applications.push({ paymentId: p.id, chargeId: c.id, invoiceId: c.invoiceId, amountMinor, explicit });
  };
  for (const p of paid) {
    if (p.links.length === 0) continue;
    const caps = new Map(p.links.map((l) => [l.invoiceId, l.amountMinor]));
    for (const c of due) if (c.invoiceId !== null && caps.has(c.invoiceId)) apply(p, c, caps.get(c.invoiceId)!, true);
  }
  let next = 0;
  for (const p of paid) {
    while (next < due.length && left.get(p.id)! > 0) {
      apply(p, due[next]!, MAX_MINOR, false);
      if (pending.get(due[next]!.id)! === 0) next += 1;
    }
  }
  return { applications, pending, creditMinor: paid.reduce((s, p) => Money.add(s, left.get(p.id)!), 0) };
}

/**
 * A qué facturas va un abono que se acaba de anotar: a las que se pidan, y si no a las más viejas que falten. Se guarda
 * para que un fiado con fecha anterior, anotado después, no cambie qué factura quedó cobrada.
 */
export function planLinks(charges: readonly LedgerCharge[], payments: readonly LedgerPayment[], paymentId: Id): Array<{ invoiceId: Id; amountMinor: Minor }> {
  return settleLedger(charges, payments)
    .applications.filter((a) => a.paymentId === paymentId && a.invoiceId !== null)
    .map((a) => ({ invoiceId: a.invoiceId!, amountMinor: a.amountMinor }));
}

// ── En qué está ──────────────────────────────────────────────────────────────────────

export type InvoiceState =
  | 'draft'
  | 'open' // por cobrar; una cotización, enviada; una nota de crédito, aplicada
  | 'overdue'
  | 'partial'
  | 'paid'
  | 'voided'
  | 'uncollectible' // se perdonó la deuda con algo pendiente
  | 'accepted' // cotización que ya es factura
  | 'expired'; // cotización cuya fecha pasó

/** La ÚNICA definición del estado. Vencida gana a cobrada en parte: es lo que pide atención. */
export function invoiceState(
  i: {
    kind: InvoiceKind;
    status: 'draft' | 'issued' | 'voided';
    dueDate: IsoDate | null;
    totalMinor: Minor;
    pendingMinor: Minor;
    /** La deuda se cerró perdonándola. */
    forgiven?: boolean;
    /** De la cotización salió una factura que sigue en pie. */
    accepted?: boolean;
  },
  today: IsoDate,
): InvoiceState {
  if (i.status !== 'issued') return i.status;
  const late = i.dueDate !== null && i.dueDate < today;
  if (i.kind === 'quote') return i.accepted === true ? 'accepted' : late ? 'expired' : 'open';
  if (i.kind === 'credit_note') return 'open';
  if (i.pendingMinor === 0) return 'paid';
  if (i.forgiven === true) return 'uncollectible';
  if (late) return 'overdue';
  return i.pendingMinor < i.totalMinor ? 'partial' : 'open';
}

export const AGING_BUCKETS = ['current', 'd30', 'd60', 'd90', 'older'] as const;
export type AgingBucket = (typeof AGING_BUCKETS)[number];
/** Días de atraso: sin vencer, 1 a 30, 31 a 60, 61 a 90 y más. Sin vencimiento no hay atraso. */
export function agingBucket(dueDate: IsoDate | null, today: IsoDate): AgingBucket {
  const days = dueDate === null ? 0 : diffDays(dueDate, today);
  return days <= 0 ? 'current' : days <= 30 ? 'd30' : days <= 60 ? 'd60' : days <= 90 ? 'd90' : 'older';
}
