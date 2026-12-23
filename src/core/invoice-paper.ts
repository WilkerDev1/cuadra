// El papel de una factura, cotización o nota de crédito, sin forma (ARCHITECTURE.md 3.14). Puro: lo arman el servicio con
// lo guardado y el formulario con lo que se está escribiendo, y dicen lo mismo.
import { parseVoucher } from './fiscal/voucher';
import { invoiceTotals, type InvoiceState, type InvoiceTotals } from './invoice-math';
import { Money } from './money';
import type { Contact, Currency, Id, InvoiceKind, InvoiceLine, IsoDate, Minor, Tax, TaxIdKind, Timestamp } from './types';

/** Quién factura, en un solo sitio. */
export interface Issuer {
  name: string;
  legalName: string;
  taxId: string;
  address: string;
  phone: string;
  email: string;
  footer: string;
  logoDataUrl: string | null;
  /** Emite e-CF en otro sistema: el comprobante es ese, y este papel lo acompaña. */
  electronic: boolean;
}

/** El papel, sin forma: lo pintan la vista, el PDF y la impresión con los mismos datos. */
export interface InvoiceDocument {
  id: Id;
  kind: InvoiceKind;
  number: number | null;
  state: InvoiceState;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  issuer: Issuer;
  customer: { name: string; legalName: string; taxId: { kind: TaxIdKind; value: string } | null; address: string; phone: string; email: string } | null;
  currency: Currency;
  lines: Array<InvoiceLine & { taxName: string | null; rateBp: number | null }>;
  totals: InvoiceTotals;
  /** El ITBIS por tasa: sobre cuánto y cuánto. */
  taxes: Array<{ taxId: Id; name: string; rateBp: number; baseMinor: Minor; amountMinor: Minor }>;
  paidMinor: Minor;
  pendingMinor: Minor;
  payments: Array<{ date: IsoDate; amountMinor: Minor; creditNote: number | null }>;
  /**
   * El comprobante fiscal que lleva. null: el papel NO es un comprobante fiscal y no puede decir que lo es. `code` es su
   * tipo ('01', '32'…); `modifies`, el que corrige una nota de crédito.
   */
  fiscal: { number: string; code: string; electronic: boolean; modifies: string | null } | null;
  related: { kind: InvoiceKind; number: number | null } | null;
  notes: string;
  voided: { at: Timestamp; reason: string } | null;
}

export interface PaperInput {
  id: Id;
  kind: InvoiceKind;
  number: number | null;
  state: InvoiceState;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  issuer: Issuer;
  contact: Contact | null;
  currency: Currency;
  lines: readonly InvoiceLine[];
  /** Todos los impuestos del espacio, también los que ya no se ofrecen. */
  taxes: ReadonlyMap<Id, Pick<Tax, 'name' | 'rateBp' | 'sortOrder'>>;
  fiscalNumber: string | null;
  notes: string;
  /** Lo que solo tiene un documento emitido. */
  paidMinor?: Minor;
  pendingMinor?: Minor;
  payments?: InvoiceDocument['payments'];
  /** En una nota de crédito, la factura que corrige. */
  original?: { kind: InvoiceKind; number: number | null; fiscalNumber: string | null } | null;
  voided?: InvoiceDocument['voided'];
}

export function paperOf(i: PaperInput): InvoiceDocument {
  const sums = new Map<Id, InvoiceDocument['taxes'][number]>();
  for (const l of i.lines) {
    const tax = l.taxId === null ? undefined : i.taxes.get(l.taxId);
    if (l.taxId === null || tax === undefined) continue;
    const sum = sums.get(l.taxId) ?? { taxId: l.taxId, name: tax.name, rateBp: tax.rateBp, baseMinor: 0, amountMinor: 0 };
    sums.set(l.taxId, { ...sum, baseMinor: Money.add(sum.baseMinor, l.totalMinor - l.taxMinor), amountMinor: Money.add(sum.amountMinor, l.taxMinor) });
  }
  const totals = invoiceTotals(i.lines);
  const parsed = i.fiscalNumber === null ? null : parseVoucher(i.fiscalNumber);
  const original = i.original ?? null;
  const c = i.contact;
  return {
    id: i.id, kind: i.kind, number: i.number, state: i.state, issueDate: i.issueDate, dueDate: i.dueDate, issuer: i.issuer,
    customer: c === null ? null : { name: c.name, legalName: c.legalName, taxId: c.taxId, address: c.address, phone: c.phone, email: c.email },
    currency: i.currency,
    lines: i.lines.map((l) => {
      const tax = l.taxId === null ? undefined : i.taxes.get(l.taxId);
      return { ...l, taxName: tax?.name ?? null, rateBp: tax?.rateBp ?? null };
    }),
    totals,
    taxes: [...sums.values()].sort((a, b) => i.taxes.get(a.taxId)!.sortOrder - i.taxes.get(b.taxId)!.sortOrder),
    paidMinor: i.paidMinor ?? 0,
    pendingMinor: i.pendingMinor ?? 0,
    payments: i.payments ?? [],
    fiscal: parsed === null || !parsed.ok ? null : { number: parsed.value.value, code: parsed.value.type.code, electronic: parsed.value.type.series === 'E', modifies: original?.fiscalNumber ?? null },
    related: original === null ? null : { kind: original.kind, number: original.number },
    notes: i.notes,
    voided: i.voided ?? null,
  };
}
