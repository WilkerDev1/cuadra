// Lectura de facturas, cotizaciones y notas de crédito (ARCHITECTURE.md 3.14). Interno: la interfaz usa el servicio
// (invoices.ts).
//
// En qué está una factura no se guarda: sale de su deuda. `standings` es la única lectura de lo cobrado y lo que falta;
// la lista, la ficha, el papel, la agenda y la ficha del contacto dicen lo mismo porque preguntan ahí.
import { diffDays } from '../dates';
import { DomainError } from '../errors';
import { linesJsonSql } from '../invoice-copy';
import { invoiceState, type InvoiceState } from '../invoice-math';
import type { SqlExecutor } from '../ports';
import { selectColumns, type InvoiceRecord } from '../sql/rows';
import type { Id, Invoice, InvoiceKind, InvoiceLine, IsoDate, Minor } from '../types';
import { loadLedgers, type DebtLedger } from './debt-store';

/** Una factura con lo que hace falta para saber en qué está. */
export interface StoredInvoice extends Invoice {
  /** La deuda de su cargo (o de su abono, en una nota de crédito). */
  debtId: Id | null;
  /** De esta cotización salió una factura que sigue en pie. */
  accepted: boolean;
}

/**
 * Un borrador sin cliente ni líneas no es nada: así queda el que se descarta (la base no deja borrar documentos), y no
 * sale en ningún sitio.
 */
export const NOT_BLANK = "NOT (i.status = 'draft' AND i.contact_option_id IS NULL AND NOT EXISTS (SELECT 1 FROM invoice_lines b WHERE b.invoice_id = i.id))";

export const parseLines = (json: string): InvoiceLine[] =>
  (JSON.parse(json) as Array<[string, number, number, number, Id | null, number, number]>).map(([description, quantityMilli, unitPriceMinor, discountMinor, taxId, taxMinor, totalMinor]) => ({
    description, quantityMilli, unitPriceMinor, discountMinor, taxId, taxMinor, totalMinor,
  }));

export const loadInvoices = (tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<Map<Id, StoredInvoice>> => load(tx, ids, NOT_BLANK);

async function load(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[], which: string): Promise<Map<Id, StoredInvoice>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.all<InvoiceRecord & { lines: string; debt_id: Id | null; accepted: number }>(
    `SELECT ${selectColumns('invoices', 'i')}, ${linesJsonSql('i.id')} AS lines, e.debt_id,
       EXISTS (SELECT 1 FROM invoices n WHERE n.quote_id = i.id AND n.status = 'issued') AS accepted
     FROM invoices i LEFT JOIN debt_entries e ON e.id = i.debt_entry_id WHERE i.id IN (SELECT value FROM json_each(?)) AND ${which}`,
    [JSON.stringify(ids)],
  );
  return new Map(
    rows.map((r) => [
      r.id,
      {
        id: r.id,
        workspaceId: r.workspace_id,
        kind: r.kind as InvoiceKind,
        number: r.number === null ? null : Number(r.number),
        status: r.status as Invoice['status'],
        contactId: r.contact_option_id,
        issueDate: r.issue_date,
        dueDate: r.due_date,
        fiscalNumber: r.fiscal_number,
        categoryOptionId: r.category_option_id,
        notes: r.notes,
        lines: parseLines(r.lines),
        subtotalMinor: Number(r.subtotal_minor),
        discountMinor: Number(r.discount_minor),
        taxMinor: Number(r.tax_minor),
        totalMinor: Number(r.total_minor),
        quoteId: r.quote_id,
        relatedInvoiceId: r.related_invoice_id,
        debtEntryId: r.debt_entry_id,
        issuedAt: r.issued_at,
        voidedAt: r.voided_at,
        voidReason: r.void_reason,
        createdAt: r.created_at,
        updatedAt: r.updated_at,
        debtId: r.debt_id,
        accepted: Number(r.accepted) === 1,
      },
    ]),
  );
}

export async function requireInvoice(tx: Pick<SqlExecutor, 'all'>, id: Id): Promise<StoredInvoice> {
  const invoice = (await loadInvoices(tx, [id])).get(id);
  if (invoice === undefined) throw new DomainError('not_found', { entity: 'invoice', id });
  return invoice;
}

/** Un borrador tirado: vacío, pero todavía sabe de qué cotización o de qué factura salió. */
export async function requireDiscarded(tx: Pick<SqlExecutor, 'all'>, id: Id): Promise<StoredInvoice> {
  const invoice = (await load(tx, [id], `NOT (${NOT_BLANK})`)).get(id);
  if (invoice === undefined) throw new DomainError('not_found', { entity: 'invoice', id });
  return invoice;
}

export interface Standing {
  state: InvoiceState;
  /** Lo cobrado de verdad, con lo que se retuvo y las notas de crédito. En una nota de crédito, lo que ya se usó. */
  paidMinor: Minor;
  /** Lo que falta. Cero en lo que no se cobra (cotizaciones, borradores, anuladas). */
  pendingMinor: Minor;
  /** Días de atraso; cero si no está vencida. */
  daysLate: number;
  /** El día del cobro que la dejó en cero. null: aún falta, o la cerró una nota de crédito. */
  paidDate: IsoDate | null;
}

type Standable = Pick<StoredInvoice, 'id' | 'kind' | 'status' | 'dueDate' | 'totalMinor' | 'debtEntryId' | 'debtId' | 'accepted'>;

export function standingOf(i: Standable, ledger: DebtLedger | undefined, today: IsoDate): Standing {
  const issued = i.status === 'issued';
  let pendingMinor = 0;
  let paidMinor = 0;
  if (issued && i.kind === 'invoice') {
    pendingMinor = ledger?.settlement.pending.get(i.debtEntryId ?? '') ?? i.totalMinor;
    paidMinor = i.totalMinor - pendingMinor;
  } else if (issued && i.kind === 'credit_note') {
    paidMinor = (ledger?.settlement.applications ?? []).filter((a) => a.paymentId === i.debtEntryId).reduce((s, a) => s + a.amountMinor, 0);
  }
  const state = invoiceState({ ...i, pendingMinor, forgiven: ledger?.settledAs === 'forgiven' }, today);
  let paidDate: IsoDate | null = null;
  if (state === 'paid' && i.kind === 'invoice') {
    const onIt = new Set((ledger?.settlement.applications ?? []).filter((a) => a.chargeId === i.debtEntryId).map((a) => a.paymentId));
    const last = (ledger?.payments ?? []).filter((p) => onIt.has(p.id)).reduce<DebtLedger['payments'][number] | null>((l, p) => (l === null || p.date >= l.date ? p : l), null);
    if (last !== null && last.creditNote === null) paidDate = last.date;
  }
  return { state, paidMinor, pendingMinor, daysLate: state === 'overdue' && i.dueDate !== null ? diffDays(i.dueDate, today) : 0, paidDate };
}

/** En qué están unas facturas. Un viaje, y ninguno si no hay nada emitido entre ellas. */
export async function standings(tx: SqlExecutor, invoices: readonly Standable[], today: IsoDate): Promise<Map<Id, Standing>> {
  const debtIds = [...new Set(invoices.flatMap((i) => (i.status === 'issued' && i.debtId !== null ? [i.debtId] : [])))];
  const ledgers = debtIds.length === 0 ? new Map<Id, DebtLedger>() : await loadLedgers(tx, { debtIds });
  return new Map(invoices.map((i) => [i.id, standingOf(i, i.debtId === null ? undefined : ledgers.get(i.debtId), today)]));
}

/** «Cobrado de una factura»: la ÚNICA cifra. El reparto efectivo de los abonos que siguen activos en su deuda. */
export async function invoicePaid(tx: SqlExecutor, ids: readonly Id[], today: IsoDate): Promise<Map<Id, Pick<Standing, 'paidMinor' | 'pendingMinor'>>> {
  return standings(tx, [...(await loadInvoices(tx, ids)).values()], today);
}
