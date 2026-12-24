// Facturas, cotizaciones y notas de crédito (ARCHITECTURE.md 3.14).
//
// - Se escribe en borrador y se emite una vez. Emitir le da número (seguido, sin huecos, uno por tipo) y desde ahí no
//   cambia: para corregirla se anula y se hace otra (`correct` hace las dos cosas).
// - Emitir una factura no mueve dinero: suma un cargo a la libreta de ese contacto en «Me deben». Es una libreta por
//   contacto con todas sus facturas dentro; si no tiene, se abre. Cobrar es abonar esa libreta, desde aquí o desde la
//   deuda, y da lo mismo. Una nota de crédito es un abono sin dinero.
// - Lo cobrado no se guarda en la factura: sale del reparto de los abonos activos (invoice-math.settleLedger). Anular
//   un cobro la devuelve sola a «por cobrar».
// - Cuadra no emite comprobantes fiscales: el NCF o e-NCF se pega, y sin él el papel no dice que lo sea.
import { addDays, diffDays } from '../dates';
import { DomainError } from '../errors';
import { parseVoucher } from '../fiscal/voucher';
import { invoiceCopy } from '../invoice-copy';
import { paperOf, type InvoiceDocument, type Issuer } from '../invoice-paper';
import { AGING_BUCKETS, agingBucket, collectionOf, computeLine, invoiceTotals, type AgingBucket, type InvoiceLineInput, type InvoiceState } from '../invoice-math';
import { invoiceOutlook, type InvoiceOutlook } from '../invoice-outlook';
import { MAX_MINOR, Money } from '../money';
import { assertOpenDates } from '../integrity/period';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, toCurrency, type InvoiceLineRecord, type InvoiceRecord, type WorkspaceRecord } from '../sql/rows';
import { computeTaxes, taxInForce, taxRejected, type TaxInput } from '../tax-math';
import { normalizeSearch } from '../text';
import type { Contact, DebtSide, FieldValues, Id, Invoice, InvoiceKind, InvoiceLine, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { loadContact, sameContactSql } from './contact-store';
import { profileOn } from './fiscal-profile';
import { loadSequences, nextVoucher, usualPrefix } from './fiscal-sequences';
import { insertDebtEntries, loadLedgers, noteDebtCleared, reopenDebt, requireDebt } from './debt-store';
import { addEntry, assertDebtCapacity, assertOption, currentOption, debtTotals, insertDebt, openDebtOf, warnCreditLimit } from './debts';
import { loadInvoices, NOT_BLANK, requireDiscarded, requireInvoice, standingOf, type Standing, type StoredInvoice } from './invoice-store';
import { readWsSetting } from './settings';
import { defaultTaxes } from './taxes';
import { assertDate, assertMaxLength, loadWorkspaceContext, MAX_DESCRIPTION_LENGTH, MAX_NOTES_LENGTH, type WorkspaceContext } from './validation';
import { assertIssuedFree, insertVouchers, releaseVouchers, requireVoucherNumber } from './voucher-store';
import { requireWorkspace } from './workspaces';

export { invoicePaid, type Standing } from './invoice-store';
export type { InvoiceDocument, Issuer } from '../invoice-paper';

export const MAX_INVOICE_LINES = 500;

// ── Formas públicas ──────────────────────────────────────────────────────────────────

export interface InvoiceContent {
  contactId?: Id | null;
  /** Por defecto, hoy. */
  issueDate?: IsoDate;
  /** Sin darlo, sale de los días de crédito del contacto. null: no vence. */
  dueDate?: IsoDate | null;
  /** De qué es la venta: con esto los libros y los informes saben dónde sumarla. */
  categoryOptionId?: Id | null;
  /** El NCF o e-NCF que dio el sistema autorizado. */
  fiscalNumber?: string | null;
  notes?: string;
  lines?: readonly InvoiceLineInput[];
}
export interface CreateInvoiceInput extends InvoiceContent {
  workspaceId: Id;
  /** Por defecto, factura. La nota de crédito sale de una factura: `creditNote`. */
  kind?: 'quote' | 'invoice';
}

/** Cobrar. Sin monto, todo lo que falta. */
export interface InvoicePaymentInput {
  /** A qué cuenta entró. O `transactionId`, si el cobro ya está anotado. */
  accountId?: Id;
  transactionId?: Id;
  /** Lo que entró de verdad, sin lo retenido. */
  amountMinor?: Minor;
  /** Las retenciones que hizo el cliente: se calculan solas sobre la base y el ITBIS de la factura. */
  withhold?: readonly Id[];
  /** Las mismas, corregidas a mano con lo que diga su certificación. */
  taxes?: readonly TaxInput[];
  date?: IsoDate; // por defecto, hoy
  description?: string;
  values?: FieldValues;
  note?: string;
}

export interface InvoiceRef {
  id: Id;
  kind: InvoiceKind;
  number: number | null;
  status: Invoice['status'];
  issueDate: IsoDate;
  totalMinor: Minor;
}
export interface InvoicePayment {
  /** La línea de la deuda. Con ella se corrige a qué factura fue (`applyPayment`). */
  entryId: Id;
  date: IsoDate;
  /** Lo que puso en ESTA factura. */
  amountMinor: Minor;
  /** Lo que abonó en total. */
  entryMinor: Minor;
  /** false: no se dijo a qué factura iba y cubrió lo más viejo. */
  explicit: boolean;
  /** El cobro; null si es una nota de crédito. */
  transactionId: Id | null;
  creditNote: InvoiceRef | null;
}
export interface InvoiceDetail extends Invoice, Standing {
  /** El que manda, si se fundió en otro. */
  contact: Contact | null;
  debtId: Id | null;
  payments: InvoicePayment[];
  /** La cotización de la que salió. */
  quote: InvoiceRef | null;
  /** Las facturas que salieron de esta cotización. */
  invoices: InvoiceRef[];
  /** En una nota de crédito, la factura que corrige. */
  related: InvoiceRef | null;
  creditNotes: InvoiceRef[];
}
export interface InvoiceSummary extends InvoiceRef, Standing {
  contact: { id: Id; name: string } | null;
  dueDate: IsoDate | null;
  fiscalNumber: string | null;
  /** Lo que dice su primera línea. */
  description: string;
  lineCount: number;
  taxMinor: Minor;
  debtId: Id | null;
}

export interface InvoiceFilter {
  kinds?: readonly InvoiceKind[];
  states?: readonly InvoiceState[];
  contactId?: Id;
  from?: IsoDate;
  to?: IsoDate;
  /** Nombre, número, comprobante o lo que dicen sus líneas. Sin acentos. */
  text?: string;
  /** Su número o su comprobante, entero: el 12 no trae el 120. */
  code?: string;
  limit?: number;
  offset?: number;
}
export interface InvoicePage {
  /** Los borradores primero; luego, de la más nueva a la más vieja. */
  items: InvoiceSummary[];
  /** Todas las que cumplen, no solo las de esta página. */
  count: number;
  /** De las emitidas que cumplen. Las notas de crédito restan de lo facturado. */
  totals: { billedMinor: Minor; taxMinor: Minor; pendingMinor: Minor; overdueMinor: Minor };
}

export type AgingAmounts = Record<AgingBucket, Minor>;
export interface AgingRow extends AgingAmounts {
  /** null: una deuda sin contacto, por su nombre. */
  contactId: Id | null;
  debtId: Id;
  name: string;
  totalMinor: Minor;
  /** El vencimiento más viejo de lo que falta. */
  oldestDueDate: IsoDate | null;
}
export interface Aging {
  date: IsoDate;
  rows: AgingRow[];
  /** `totalMinor` es «Te deben» (o «Debes»): la misma cifra que `debts.totals`. */
  totals: AgingAmounts & { totalMinor: Minor };
}

/** Con qué empieza un documento nuevo: nada de esto hay que buscarlo ni calcularlo. */
export interface InvoiceDefaults {
  /** El número que tendrá al emitirlo, si nadie emite otro antes. */
  nextNumber: number;
  /** El comprobante que tomará de su rango. null: no hay rangos de ese tipo, o los que hay se acabaron o vencieron. */
  fiscalNumber: string | null;
  issueDate: IsoDate;
  dueDate: IsoDate | null;
  categoryOptionId: Id | null;
  /** El ITBIS de las líneas nuevas. */
  taxId: Id | null;
  /** Lo que ya debe ese contacto y hasta cuánto se le deja deber. */
  owedMinor: Minor;
  creditLimitMinor: Minor | null;
  /** Quién factura ese día: con esto y `paperOf` se ve el papel mientras se escribe. */
  issuer: Issuer;
}
export interface LineSuggestion {
  description: string;
  unitPriceMinor: Minor;
  /** El que vale hoy. */
  taxId: Id | null;
  uses: number;
  /** Ya se le facturó a este contacto. */
  forContact: boolean;
  lastDate: IsoDate;
}

export interface InvoicesService {
  list(workspaceId: Id, filter?: InvoiceFilter): Promise<InvoicePage>;
  get(id: Id): Promise<InvoiceDetail>;
  /** El papel, listo para pintar o imprimir. Un borrador también se puede ver. */
  document(id: Id): Promise<InvoiceDocument>;
  defaults(workspaceId: Id, input?: { kind?: InvoiceKind; contactId?: Id | null; date?: IsoDate; categoryOptionId?: Id | null }): Promise<InvoiceDefaults>;
  /** Lo que ya se facturó antes y se parece a lo escrito, con su último precio. */
  suggestLines(workspaceId: Id, input: { text?: string; contactId?: Id | null; limit?: number }): Promise<LineSuggestion[]>;
  /** Lo que falta de las facturas, cuánto lleva esperando cada una y cuánto suelen tardar en pagarlas: todas, o las de una persona. */
  outlook(workspaceId: Id, opts?: { contactId?: Id }): Promise<InvoiceOutlook>;
  /** Lo que falta por cobrar (o por pagar) según lo atrasado que esté. Entra todo: facturas y fiados. */
  aging(workspaceId: Id, opts?: { side?: DebtSide }): Promise<Aging>;

  /** Un borrador. Hace falta el cliente o alguna línea. */
  create(input: CreateInvoiceInput): Promise<Mutation<InvoiceDetail>>;
  /** Solo en borrador. Las líneas se dan completas. Cambiar la fecha mueve el vencimiento con ella. */
  update(id: Id, patch: InvoiceContent): Promise<Mutation<InvoiceDetail>>;
  /** Tira un borrador. */
  discard(id: Id): Promise<Mutation<void>>;
  /** Recupera uno tirado con lo que tenía escrito. Sigue siendo el mismo: conserva su cotización o la factura que corrige. */
  restoreDraft(id: Id, content: InvoiceContent): Promise<Mutation<InvoiceDetail>>;
  /**
   * Le da número y la fija. `patch`: los últimos cambios. `paid`: de contado, con su cobro en el mismo paso. Sin comprobante
   * escrito toma el siguiente de su rango; `voucher` elige el tipo ('B14') y con null sale sin él.
   */
  issue(id: Id, opts?: { patch?: InvoiceContent; paid?: InvoicePaymentInput; voucher?: string | null }): Promise<Mutation<InvoiceDetail>>;
  /** Cobra una factura, entera o en parte. Lo que pase de lo que falta va a la más vieja y luego queda a favor. */
  collect(id: Id, input: InvoicePaymentInput): Promise<Mutation<InvoiceDetail>>;
  /** Corrige a qué facturas de esa libreta fue un cobro. Lo que no se reparta cubre lo más viejo. */
  applyPayment(entryId: Id, invoices: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }>): Promise<Mutation<void>>;
  /**
   * Anula con motivo y deshace su cargo. Con cobros o notas de crédito encima no se puede: `invoice_has_payments` dice
   * cuáles. `code`: el motivo de la DGII para el 608, si lleva comprobante.
   */
  void(id: Id, input: { reason: string; code?: number | null }): Promise<Mutation<InvoiceDetail>>;
  /** Anula y abre un borrador igual, en un solo paso. Devuelve el borrador. */
  correct(id: Id, input: { reason: string; code?: number | null }): Promise<Mutation<InvoiceDetail>>;
  /** Un borrador de factura con lo que decía la cotización, con los precios de entonces y las tasas de hoy. */
  fromQuote(quoteId: Id): Promise<Mutation<InvoiceDetail>>;
  /** Otro borrador igual, con fecha de hoy. */
  duplicate(id: Id, opts?: { kind?: 'quote' | 'invoice' }): Promise<Mutation<InvoiceDetail>>;
  /** Un borrador que devuelve la factura entera, o solo las líneas que se den. */
  creditNote(invoiceId: Id, input?: { lines?: readonly InvoiceLineInput[]; notes?: string }): Promise<Mutation<InvoiceDetail>>;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

const refOf = (i: Invoice): InvoiceRef => ({ id: i.id, kind: i.kind, number: i.number, status: i.status, issueDate: i.issueDate, totalMinor: i.totalMinor });

/** Recibe el espacio ya leído: quien pide el papel lo tiene siempre delante. */
export async function loadIssuer(tx: Pick<SqlExecutor, 'all' | 'get'>, ws: WorkspaceRecord, date: IsoDate): Promise<Issuer> {
  const typed = await readWsSetting(tx, ws.id, 'invoices.issuer');
  const profile = await profileOn(tx, ws.id, date);
  return {
    ...typed,
    name: ws.owner_name.trim() || ws.name,
    legalName: profile?.legalName.trim() || typed.legalName,
    taxId: profile?.taxId?.value ?? typed.taxId,
    logoDataUrl: ws.logo_data_url,
    electronic: profile?.billing === 'electronic',
  };
}

export async function nextInvoiceNumber(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id, kind: InvoiceKind): Promise<number> {
  const r = await tx.get<{ n: number | null }>('SELECT MAX(number) AS n FROM invoices WHERE workspace_id = ? AND kind = ?', [workspaceId, kind]);
  return r?.n == null ? ((await readWsSetting(tx, workspaceId, 'invoices.start'))[kind] ?? 1) : Number(r.n) + 1;
}

async function detailOf(tx: SqlExecutor, id: Id, today: IsoDate): Promise<InvoiceDetail> {
  const invoice = await requireInvoice(tx, id);
  const near = await tx.all<{ id: Id }>(
    `SELECT id FROM invoices WHERE id IN (SELECT value FROM json_each(?)) OR quote_id = ? OR related_invoice_id = ? ORDER BY created_at, id`,
    [JSON.stringify([invoice.quoteId, invoice.relatedInvoiceId].filter((x) => x !== null)), id, id],
  );
  const ledger = invoice.debtId === null || invoice.status !== 'issued' ? undefined : (await loadLedgers(tx, { debtIds: [invoice.debtId] })).get(invoice.debtId);
  const applied = invoice.kind !== 'invoice' ? [] : (ledger?.settlement.applications ?? []).filter((a) => a.chargeId === invoice.debtEntryId);
  const others = await loadInvoices(tx, near.map((n) => n.id));
  const notes = [...others.values()].filter((i) => i.relatedInvoiceId === id);
  const noteOf = new Map<Id, InvoiceRef>();
  if (applied.length > 0) {
    // Una nota de crédito de otra factura del mismo cliente también puede haber cubierto esta.
    const rows = await tx.all<{ entry: Id; id: Id }>('SELECT debt_entry_id AS entry, id FROM invoices WHERE debt_entry_id IN (SELECT value FROM json_each(?))', [JSON.stringify(applied.map((a) => a.paymentId))]);
    const found = await loadInvoices(tx, rows.map((r) => r.id));
    for (const r of rows) noteOf.set(r.entry, refOf(found.get(r.id)!));
  }
  const { debtId, accepted: _accepted, ...plain } = invoice;
  return {
    ...plain,
    ...standingOf(invoice, ledger, today),
    contact: invoice.contactId === null ? null : await loadContact(tx, invoice.contactId),
    debtId,
    payments: applied.map((a): InvoicePayment => {
      const p = ledger!.payments.find((x) => x.id === a.paymentId)!;
      return { entryId: p.id, date: p.date, amountMinor: a.amountMinor, entryMinor: p.amountMinor, explicit: a.explicit, transactionId: p.transactionId, creditNote: noteOf.get(p.id) ?? null };
    }),
    quote: invoice.quoteId === null ? null : refOf(others.get(invoice.quoteId)!),
    invoices: [...others.values()].filter((i) => i.quoteId === id).map(refOf),
    related: invoice.relatedInvoiceId === null ? null : refOf(others.get(invoice.relatedInvoiceId)!),
    creditNotes: notes.map(refOf),
  };
}

type SummaryRow = {
  id: Id; kind: string; number: number | null; status: string; issue_date: IsoDate; due_date: IsoDate | null; total_minor: number; tax_minor: number; fiscal_number: string | null;
  contact_id: Id | null; contact: string | null; description: string | null; line_count: number; debt_entry_id: Id | null; debt_id: Id | null; accepted: number; words: string | null;
};

/** Facturas de un espacio, de una sola pasada: una consulta para ellas y otra para lo cobrado. */
export async function listInvoices(tx: SqlExecutor, workspaceId: Id, filter: InvoiceFilter, today: IsoDate): Promise<InvoicePage> {
  const text = normalizeSearch(filter.text ?? '');
  const rows = await tx.all<SummaryRow>(
    `SELECT i.id, i.kind, i.number, i.status, i.issue_date, i.due_date, i.total_minor, i.tax_minor, i.fiscal_number, i.debt_entry_id, e.debt_id,
       w.id AS contact_id, w.label AS contact,
       (SELECT l.description FROM invoice_lines l WHERE l.invoice_id = i.id ORDER BY l.ord LIMIT 1) AS description,
       (SELECT COUNT(*) FROM invoice_lines l WHERE l.invoice_id = i.id) AS line_count,
       ${text === '' ? 'NULL' : "(SELECT group_concat(l.description, ' ') FROM invoice_lines l WHERE l.invoice_id = i.id)"} AS words,
       EXISTS (SELECT 1 FROM invoices n WHERE n.quote_id = i.id AND n.status = 'issued') AS accepted
     FROM invoices i LEFT JOIN debt_entries e ON e.id = i.debt_entry_id
       LEFT JOIN field_options o ON o.id = i.contact_option_id LEFT JOIN field_options w ON w.id = COALESCE(o.merged_into_id, o.id)
     WHERE i.workspace_id = :ws AND ${NOT_BLANK}
       ${filter.kinds === undefined ? '' : 'AND i.kind IN (SELECT value FROM json_each(:kinds))'}
       ${filter.contactId === undefined ? '' : `AND i.contact_option_id IN ${sameContactSql('contact')}`}
       ${filter.from === undefined ? '' : 'AND i.issue_date >= :from'} ${filter.to === undefined ? '' : 'AND i.issue_date <= :to'}
       ${filter.code === undefined ? '' : 'AND (i.fiscal_number = :code OR CAST(i.number AS TEXT) = :digits)'}
     ORDER BY i.status <> 'draft', i.issue_date DESC, i.number DESC, i.created_at DESC, i.id DESC`,
    {
      ws: workspaceId,
      ...(filter.kinds === undefined ? {} : { kinds: JSON.stringify(filter.kinds) }),
      ...(filter.contactId === undefined ? {} : { contact: filter.contactId }),
      ...(filter.from === undefined ? {} : { from: filter.from }),
      ...(filter.to === undefined ? {} : { to: filter.to }),
      ...(filter.code === undefined ? {} : { code: filter.code.trim().toUpperCase(), digits: filter.code.replace(/\D/g, '') }),
    },
  );
  const issued = rows.some((r) => r.status === 'issued' && r.debt_id !== null);
  const ledgers = issued ? await loadLedgers(tx, { workspaceId }, { withInvoices: true }) : new Map();
  const matches = (r: SummaryRow): boolean => {
    if (text === '') return true;
    const own = normalizeSearch([r.contact, r.fiscal_number, r.words].filter((x) => x !== null).join(' '));
    return own.includes(text) || (r.number !== null && String(r.number) === text.replace(/^(n\.?[º°o]?|#)\s*/, ''));
  };
  const all = rows.filter(matches).map((r): InvoiceSummary => {
    const i = {
      id: r.id, kind: r.kind as InvoiceKind, status: r.status as Invoice['status'], dueDate: r.due_date, totalMinor: Number(r.total_minor), debtEntryId: r.debt_entry_id, debtId: r.debt_id, accepted: Number(r.accepted) === 1,
    };
    return {
      id: i.id, kind: i.kind, number: r.number === null ? null : Number(r.number), status: i.status, issueDate: r.issue_date, totalMinor: i.totalMinor,
      ...standingOf(i, i.debtId === null ? undefined : ledgers.get(i.debtId), today),
      contact: r.contact_id === null ? null : { id: r.contact_id, name: r.contact! },
      dueDate: r.due_date, fiscalNumber: r.fiscal_number, description: r.description ?? '', lineCount: Number(r.line_count), taxMinor: Number(r.tax_minor), debtId: i.debtId,
    };
  });
  const items = filter.states === undefined ? all : all.filter((i) => filter.states!.includes(i.state));
  const totals = { billedMinor: 0, taxMinor: 0, pendingMinor: 0, overdueMinor: 0 };
  for (const i of items) {
    if (i.status !== 'issued' || i.kind === 'quote') continue;
    const sign = i.kind === 'credit_note' ? -1 : 1;
    totals.billedMinor += sign * i.totalMinor;
    totals.taxMinor += sign * i.taxMinor;
    if (i.state !== 'uncollectible') totals.pendingMinor = Money.add(totals.pendingMinor, i.pendingMinor);
    if (i.state === 'overdue') totals.overdueMinor = Money.add(totals.overdueMinor, i.pendingMinor);
  }
  const offset = filter.offset ?? 0;
  return { items: items.slice(offset, filter.limit === undefined ? undefined : offset + filter.limit), count: items.length, totals };
}

const noAging = (): AgingAmounts => ({ current: 0, d30: 0, d60: 0, d90: 0, older: 0 });

/** La antigüedad de lo que falta. Su total es el de `debtTotals`: las dos salen de los mismos cargos y abonos. */
export async function agingOf(tx: SqlExecutor, workspaceId: Id, side: DebtSide, today: IsoDate): Promise<Aging> {
  const ledgers = await loadLedgers(tx, { workspaceId }, { open: true, side });
  const rows: AgingRow[] = [];
  const totals = { ...noAging(), totalMinor: 0 };
  for (const l of ledgers.values()) {
    const row: AgingRow = { contactId: l.contactId, debtId: l.debtId, name: l.name, ...noAging(), totalMinor: 0, oldestDueDate: null };
    for (const c of l.charges) {
      const left = l.settlement.pending.get(c.id) ?? 0;
      if (left === 0) continue;
      const bucket = agingBucket(c.dueDate, today);
      for (const sum of [row, totals]) {
        sum[bucket] = Money.add(sum[bucket], left);
        sum.totalMinor = Money.add(sum.totalMinor, left);
      }
      if (c.dueDate !== null && (row.oldestDueDate === null || c.dueDate < row.oldestDueDate)) row.oldestDueDate = c.dueDate;
    }
    if (row.totalMinor > 0) rows.push(row);
  }
  // Lo más atrasado primero.
  const weight = (r: AgingRow): number[] => [...AGING_BUCKETS].reverse().map((b) => r[b]);
  rows.sort((a, b) => {
    const [x, y] = [weight(a), weight(b)];
    const at = x.findIndex((v, i) => v !== y[i]);
    return at === -1 ? (a.name < b.name ? -1 : 1) : y[at]! - x[at]!;
  });
  return { date: today, rows, totals };
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

const MESSAGES = {
  invoice: { create: 'audit.invoice.create', edit: 'audit.invoice.edit', discard: 'audit.invoice.discard', undiscard: 'audit.invoice.undiscard', issue: 'audit.invoice.issue', void: 'audit.invoice.void' },
  quote: { create: 'audit.quote.create', edit: 'audit.quote.edit', discard: 'audit.quote.discard', undiscard: 'audit.quote.undiscard', issue: 'audit.quote.issue', void: 'audit.quote.void' },
  credit_note: { create: 'audit.credit.create', edit: 'audit.credit.edit', discard: 'audit.credit.discard', undiscard: 'audit.credit.undiscard', issue: 'audit.credit.issue', void: 'audit.credit.void' },
} as const;

const empty = (reason: 'content' | 'contact' | 'lines' | 'total') => new DomainError('invoice_empty', { reason });

/** Lo que se escribe de un documento mientras es borrador. */
type Draft = Pick<Invoice, 'kind' | 'contactId' | 'issueDate' | 'dueDate' | 'categoryOptionId' | 'fiscalNumber' | 'notes' | 'lines'>;

const cleanText = (value: unknown, max: number, reason: 'description' | 'notes'): string => {
  const text = typeof value === 'string' ? value.trim() : '';
  assertMaxLength(text, max, reason);
  return text;
};

/** El comprobante tiene que ser de los que da quien vende, y del tipo del documento. */
function fiscalNumberFor(kind: InvoiceKind, text: string | null | undefined): string | null {
  if (text === null || text === undefined || text.trim() === '') return null;
  const number = requireVoucherNumber(text);
  const parsed = parseVoucher(number);
  const credit = ['04', '34'].includes(parsed.ok ? parsed.value.type.code : '');
  const seller = parsed.ok && parsed.value.type.issuer === 'seller' && parsed.value.type.code !== '12';
  if (kind === 'quote' || !seller || credit !== (kind === 'credit_note')) throw new DomainError('fiscal_number_invalid', { reason: 'kind', kind });
  return number;
}

/** Los días de crédito de un contacto. null: no se le fijaron. */
async function creditDaysOf(tx: Pick<SqlExecutor, 'get'>, contactId: Id | null): Promise<number | null> {
  if (contactId === null) return null;
  const r = await tx.get<{ d: number | null }>('SELECT credit_days AS d FROM contacts WHERE option_id = ?', [contactId]);
  return r?.d == null ? null : Number(r.d);
}
const dueAfter = (date: IsoDate, days: number | null): IsoDate | null => (days === null ? null : addDays(date, days));

/** Una línea con la tasa que vale en la fecha del documento. */
function lineOn(ws: WorkspaceContext, input: InvoiceLineInput, date: IsoDate): InvoiceLine {
  const description = cleanText(input.description, MAX_DESCRIPTION_LENGTH, 'description');
  if (description === '') throw new DomainError('description_required', { field: 'line' });
  const wanted = input.taxId ?? null;
  if (wanted === null) return computeLine({ ...input, description }, null);
  const asked = ws.taxes.get(wanted);
  if (asked === undefined) throw new DomainError('not_found', { entity: 'tax', id: wanted });
  if (asked.kind !== 'vat') throw taxRejected('on_payment', { taxId: wanted });
  if (asked.appliesTo === 'out') throw taxRejected('direction', { taxId: wanted });
  const taxId = taxInForce(ws.taxes, wanted, date);
  if (taxId === null) throw taxRejected('inactive', { taxId: wanted });
  const { taxMinor, ...rest } = input;
  // Otra tasa, otra cuenta. Con la misma, lo ya calculado se respeta.
  return computeLine({ ...rest, description, taxId, ...(taxId === wanted && taxMinor !== undefined ? { taxMinor } : {}) }, ws.taxes.get(taxId)!.rateBp);
}

/**
 * El borrador con unos cambios encima, validado. `sale`: en una nota de crédito, la factura que corrige: devuelve con
 * la tasa de aquel día, aunque hoy sea otra, porque es la misma venta.
 */
async function edited(ctx: UowCtx, ws: WorkspaceContext, prev: Draft, patch: InvoiceContent, sale: Invoice | null = null): Promise<Draft> {
  const next: Draft = { ...prev };
  if (patch.contactId !== undefined) {
    next.contactId = patch.contactId === null ? null : currentOption(ws, patch.contactId);
    if (next.contactId !== prev.contactId) {
      if (prev.kind === 'credit_note') throw new DomainError('invoice_issued', { reason: 'credit_note_contact' });
      assertOption(ws, 'contact', next.contactId);
    }
  }
  if (patch.issueDate !== undefined) next.issueDate = patch.issueDate;
  assertDate(next.issueDate, { field: 'issueDate' });
  if (patch.dueDate !== undefined) next.dueDate = patch.dueDate;
  else if (prev.kind !== 'credit_note' && (next.contactId !== prev.contactId || next.issueDate !== prev.issueDate)) {
    // Si era el de los días de crédito, se vuelve a calcular; si lo puso la persona, conserva los días que dio.
    const usual = dueAfter(prev.issueDate, await creditDaysOf(ctx.tx, prev.contactId));
    next.dueDate =
      prev.dueDate === usual ? dueAfter(next.issueDate, await creditDaysOf(ctx.tx, next.contactId)) : prev.dueDate === null ? null : addDays(next.issueDate, diffDays(prev.issueDate, prev.dueDate));
  }
  if (next.dueDate !== null) {
    assertDate(next.dueDate, { field: 'dueDate' });
    if (next.dueDate < next.issueDate) throw new DomainError('invalid_date', { field: 'dueDate', reason: 'before_issue' });
  }
  if (patch.categoryOptionId !== undefined) {
    next.categoryOptionId = patch.categoryOptionId === null ? null : currentOption(ws, patch.categoryOptionId);
    if (next.categoryOptionId !== prev.categoryOptionId) assertOption(ws, 'category', next.categoryOptionId);
  }
  if (patch.fiscalNumber !== undefined) next.fiscalNumber = fiscalNumberFor(prev.kind, patch.fiscalNumber);
  if (patch.notes !== undefined) next.notes = cleanText(patch.notes, MAX_NOTES_LENGTH, 'notes');
  if (patch.lines !== undefined || next.issueDate !== prev.issueDate) {
    const lines = patch.lines ?? prev.lines;
    if (lines.length > MAX_INVOICE_LINES) throw new DomainError('invalid_amount', { field: 'lines', amount: lines.length, max: MAX_INVOICE_LINES });
    next.lines = lines.map((l) => lineOn(ws, l, sale?.issueDate ?? next.issueDate));
  }
  invoiceTotals(next.lines); // que el total quepa
  return next;
}

/** Lo que cambió, para el historial. Las líneas van enteras: así se lee sin reconstruir nada. */
function diffOf(id: Id, a: Draft, b: Draft): AuditRecordInput['changes'] {
  const lines: AuditRecordInput['changes'] = [];
  const push = (path: string, old: unknown, next: unknown) => {
    if (JSON.stringify(old) !== JSON.stringify(next)) lines.push({ entityId: id, path, old, new: next });
  };
  push('contact_option_id', a.contactId, b.contactId);
  push('issue_date', a.issueDate, b.issueDate);
  push('due_date', a.dueDate, b.dueDate);
  push('category_option_id', a.categoryOptionId, b.categoryOptionId);
  push('fiscal_number', a.fiscalNumber, b.fiscalNumber);
  push('notes', a.notes, b.notes);
  push('lines', a.lines, b.lines);
  push('total_minor', invoiceTotals(a.lines).totalMinor, invoiceTotals(b.lines).totalMinor);
  return lines;
}

const lineRecords = (invoiceId: Id, lines: readonly InvoiceLine[]): InvoiceLineRecord[] =>
  lines.map((l, ord) => ({
    invoice_id: invoiceId, ord, description: l.description, quantity_milli: l.quantityMilli, unit_price_minor: l.unitPriceMinor, discount_minor: l.discountMinor, tax_id: l.taxId, tax_minor: l.taxMinor, total_minor: l.totalMinor,
  }));

async function writeLines(ctx: UowCtx, invoiceId: Id, lines: readonly InvoiceLine[]): Promise<void> {
  await ctx.tx.run('DELETE FROM invoice_lines WHERE invoice_id = ?', [invoiceId]);
  if (lines.length > 0) await ctx.tx.runMany(insertSql('invoice_lines'), lineRecords(invoiceId, lines).map((r) => recordValues('invoice_lines', r)));
  ctx.touch('invoice_lines');
}

const draftColumns = (d: Draft) => {
  const t = invoiceTotals(d.lines);
  return {
    contact_option_id: d.contactId, issue_date: d.issueDate, due_date: d.dueDate, fiscal_number: d.fiscalNumber, category_option_id: d.categoryOptionId, notes: d.notes,
    subtotal_minor: t.subtotalMinor, discount_minor: t.discountMinor, tax_minor: t.taxMinor, total_minor: t.totalMinor,
  };
};

/** El comprobante de su rango. Una nota solo lo lleva si lo llevaba la factura que corrige. */
async function takeVoucher(tx: SqlExecutor, workspaceId: Id, d: Draft, related: StoredInvoice | null, asked: string | null | undefined): Promise<string | null> {
  if (asked === null || (d.kind === 'credit_note' && related?.fiscalNumber == null)) return null;
  if (related?.fiscalNumber?.startsWith('E') ?? false) return null; // a un e-CF solo lo corrige otro, y Cuadra no los emite
  const own = await loadSequences(tx, workspaceId, d.issueDate);
  if (own.length === 0) return null; // quien no numera aquí no paga la lectura del cliente
  const prefix = d.kind === 'credit_note' ? 'B04' : (asked?.toUpperCase() ?? usualPrefix(d.kind, (d.contactId === null ? null : await loadContact(tx, d.contactId))?.taxId?.kind === 'rnc'));
  return prefix === null ? null : nextVoucher(own, prefix);
}

async function insertDraft(ctx: UowCtx, workspaceId: Id, d: Draft, links: { quoteId?: Id; relatedInvoiceId?: Id } = {}): Promise<Id> {
  const now = ctx.clock.now().toISOString();
  const id = ctx.ids.next();
  const record: InvoiceRecord = {
    id, workspace_id: workspaceId, kind: d.kind, number: null, status: 'draft', ...draftColumns(d), quote_id: links.quoteId ?? null, debt_entry_id: null, issued_at: null,
    voided_at: null, void_reason: null, created_at: now, updated_at: now, related_invoice_id: links.relatedInvoiceId ?? null,
  };
  await ctx.tx.run(insertSql('invoices'), recordValues('invoices', record));
  ctx.touch('invoices');
  await writeLines(ctx, id, d.lines);
  return id;
}

async function updateRow(ctx: UowCtx, id: Id, columns: Partial<InvoiceRecord>): Promise<void> {
  const names = Object.keys(columns) as Array<keyof InvoiceRecord>;
  await ctx.tx.run(`UPDATE invoices SET ${names.map((c) => `${c} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...names.map((c) => columns[c]!), ctx.clock.now().toISOString(), id]);
  ctx.touch('invoices');
}

const assertOpenSpace = (ws: WorkspaceContext): void => {
  if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: ws.workspace.id });
};
/** La factura en pie que ya salió de una cotización: borrador o emitida. Anulada o tirada, no cuenta. */
const billOf = (tx: SqlExecutor, quoteId: Id, except: Id | null = null) =>
  tx.get<{ id: Id; status: string }>(
    `SELECT i.id, i.status FROM invoices i WHERE i.quote_id = ? AND i.id IS NOT ? AND i.status <> 'voided' AND ${NOT_BLANK} ORDER BY i.status = 'issued' DESC LIMIT 1`,
    [quoteId, except],
  );
const quoteBilled = (quoteId: Id) => new DomainError('invoice_issued', { reason: 'quote_billed', id: quoteId });
const settledError = (debt: { id: Id; settledAs: 'paid' | 'forgiven' | null }) =>
  new DomainError('debt_settled', { debtId: debt.id, ...(debt.settledAs === 'forgiven' ? { reason: 'forgiven' } : {}) });

/** Los valores del cobro: la categoría de la factura, para que los informes por categoría sepan de qué fue ese dinero. */
function paymentValues(ws: WorkspaceContext, categoryOptionId: Id | null, values: FieldValues | undefined): FieldValues | undefined {
  const option = categoryOptionId === null ? undefined : ws.options.get(currentOption(ws, categoryOptionId));
  const field = option && ws.fields.get(option.field_id);
  if (!option || !field || field.deactivated_at !== null || option.deactivated_at !== null || values?.[field.id] !== undefined) return values;
  return { ...values, [field.id]: { type: 'list', optionId: option.id } };
}

/** Cobra dentro de la transacción de quien llama. Devuelve las líneas de historial. */
async function takePayment(ctx: UowCtx, ws: WorkspaceContext, i: StoredInvoice, input: InvoicePaymentInput, defaultDate: IsoDate) {
  if (i.kind !== 'invoice' || i.debtId === null || i.debtEntryId === null) throw new DomainError('invoice_not_issued', { id: i.id });
  const debt = await requireDebt(ctx.tx, i.debtId);
  if (debt.settledAt !== null) throw settledError(debt);
  const pending = (await loadLedgers(ctx.tx, { debtIds: [debt.id] })).get(debt.id)?.settlement.pending.get(i.debtEntryId) ?? 0;
  if (pending === 0) throw new DomainError('invalid_amount', { amount: input.amountMinor ?? 0, reason: 'nothing_pending', id: i.id });
  // El tope lo pone el reparto: lo que falte de esta factura y lo que dé el abono.
  const links = [{ invoiceId: i.id, amountMinor: MAX_MINOR }];
  const note = input.note === undefined ? {} : { note: input.note };
  if (input.transactionId !== undefined) return addEntry(ctx, ws, debt, 'payment', { transactionId: input.transactionId, ...note }, links);
  if (input.accountId === undefined) throw new DomainError('not_found', { entity: 'account', field: 'accountId' });
  const date = input.date ?? defaultDate;
  let amountMinor = input.amountMinor;
  let taxes = input.taxes;
  if (taxes !== undefined && taxes.length > 0) amountMinor ??= computeTaxes('gross', pending, taxes, ws.taxes).totalMinor;
  else if (input.withhold !== undefined && input.withhold.length > 0) {
    const whole = collectionOf(i.lines, pending, input.withhold, ws.taxes);
    const asked = amountMinor ?? whole.totalMinor;
    let found = asked === whole.totalMinor ? whole : undefined;
    if (found === undefined && whole.totalMinor > 0 && Money.isValidAmount(asked)) {
      // Se sabe lo que entró: se busca de cuánto era para que, quitando lo retenido, dé justo eso.
      const near = Money.mulDiv(asked, pending, whole.totalMinor);
      for (const step of [0, 1, -1, 2, -2, 3, -3]) {
        if (near + step <= 0) continue;
        const c = collectionOf(i.lines, near + step, input.withhold, ws.taxes);
        if (c.totalMinor === asked) found = c;
        if (found !== undefined) break;
      }
    }
    amountMinor = asked;
    // La tasa de ITBIS de la factura puede haber cambiado desde entonces: el cobro lleva la que ocupa su sitio, con su monto.
    taxes = found?.taxes.map((x) => ({ ...x, taxId: taxInForce(ws.taxes, x.taxId, date) ?? x.taxId })) ?? input.withhold.map((taxId) => ({ taxId }));
  }
  const values = paymentValues(ws, i.categoryOptionId, input.values);
  return addEntry(
    ctx, ws, debt, 'payment',
    {
      accountId: input.accountId, amountMinor: amountMinor ?? pending, date, ...note,
      ...(input.description === undefined ? {} : { description: input.description }), ...(values === undefined ? {} : { values }), ...(taxes === undefined ? {} : { taxes }),
    },
    links,
  );
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createInvoicesService(deps: CoreDeps): InvoicesService {
  const today = () => deps.clock.today();
  const workspaceOf = async (id: Id): Promise<Id> => {
    const r = await deps.driver.get<{ workspace_id: string }>('SELECT workspace_id FROM invoices WHERE id = ?', [id]);
    if (!r) throw new DomainError('not_found', { entity: 'invoice', id });
    return r.workspace_id;
  };
  const nameOf = (ws: WorkspaceContext, contactId: Id | null): string => (contactId === null ? '' : (ws.options.get(currentOption(ws, contactId))?.label ?? ''));
  const record = (
    ctx: UowCtx,
    ws: WorkspaceContext,
    i: Pick<Invoice, 'id' | 'kind' | 'number' | 'contactId' | 'lines'> & { totalMinor: Minor },
    entry: Pick<AuditRecordInput, 'action' | 'message' | 'changes'> & { params?: Record<string, unknown>; accountId?: Id | null },
  ) =>
    ctx.audit.record(ctx.tx, {
      workspaceId: ws.workspace.id, entityType: 'invoice', entityId: i.id, batchId: null, action: entry.action, message: entry.message, changes: entry.changes, accountId: entry.accountId ?? null,
      params: { kind: i.kind, ...(i.number === null ? {} : { number: i.number }), name: nameOf(ws, i.contactId) || (i.lines[0]?.description ?? ''), totalMinor: i.totalMinor, ...entry.params },
    });

  const requireDraft = async (tx: SqlExecutor, id: Id): Promise<StoredInvoice> => {
    const i = await requireInvoice(tx, id);
    if (i.status !== 'draft') throw new DomainError(i.status === 'voided' ? 'already_voided' : 'invoice_issued', { id });
    return i;
  };
  const requireIssued = async (tx: SqlExecutor, id: Id): Promise<StoredInvoice> => {
    const i = await requireInvoice(tx, id);
    if (i.status !== 'issued') throw new DomainError(i.status === 'voided' ? 'already_voided' : 'invoice_not_issued', { id });
    return i;
  };

  /** Un borrador nuevo con contenido ya dado. Escribe su acción. */
  async function open(ctx: UowCtx, ws: WorkspaceContext, d: Draft, links: { quoteId?: Id; relatedInvoiceId?: Id } = {}): Promise<Id> {
    const id = await insertDraft(ctx, ws.workspace.id, d, links);
    await record(ctx, ws, { id, kind: d.kind, number: null, contactId: d.contactId, lines: d.lines, totalMinor: invoiceTotals(d.lines).totalMinor }, {
      action: 'create', message: MESSAGES[d.kind].create, changes: [{ entityId: id, path: '*', new: { ...d, ...links } }],
    });
    return id;
  }

  /** Lo mismo que dice otro documento, con fecha de hoy, el plazo del cliente y sin comprobante. */
  async function copyOf(ctx: UowCtx, ws: WorkspaceContext, from: Invoice, kind: InvoiceKind): Promise<Draft> {
    const issueDate = today();
    const contactId = from.contactId === null ? null : currentOption(ws, from.contactId);
    const days = from.kind === kind && from.dueDate !== null ? diffDays(from.issueDate, from.dueDate) : await creditDaysOf(ctx.tx, contactId);
    return {
      kind, contactId, issueDate, dueDate: kind === 'credit_note' ? null : dueAfter(issueDate, days), categoryOptionId: from.categoryOptionId === null ? null : currentOption(ws, from.categoryOptionId),
      fiscalNumber: null, notes: from.notes, lines: kind === 'credit_note' ? from.lines : from.lines.map((l) => lineOn(ws, l, issueDate)),
    };
  }

  /** El cargo de una factura (o el abono de una nota de crédito) en la libreta de su cliente. */
  async function postToDebt(ctx: UowCtx, ws: WorkspaceContext, d: Draft, related: StoredInvoice | null): Promise<{ entryId: Id; changes: AuditRecordInput['changes'] }> {
    const { totalMinor } = invoiceTotals(d.lines);
    const common = { amountMinor: totalMinor, date: d.issueDate, note: '', transactionId: null };
    await assertDebtCapacity(ctx.tx, ws.workspace.id, totalMinor);
    if (d.kind === 'credit_note') {
      const debt = await requireDebt(ctx.tx, related!.debtId!);
      if (debt.settledAs === 'forgiven') throw settledError(debt);
      const reopened = debt.settledAt === null ? [] : (await reopenDebt(ctx, debt)).changes;
      const { ids, changes } = await insertDebtEntries(ctx, [{ ...common, debtId: debt.id, kind: 'payment', invoices: [{ invoiceId: related!.id, amountMinor: totalMinor }] }]);
      return { entryId: ids[0]!, changes: [...reopened, ...changes] };
    }
    const known = await openDebtOf(ctx.tx, ws.workspace.id, 'owed', d.contactId!);
    const { debt, changes: opened } = known === null ? await insertDebt(ctx, ws, { side: 'owed', contactId: d.contactId }) : { debt: known, changes: [] };
    const { ids, changes } = await insertDebtEntries(ctx, [{ ...common, debtId: debt.id, kind: 'charge' }]);
    return { entryId: ids[0]!, changes: [...opened, ...changes] };
  }

  /** Lo que no deja tocar una factura emitida: cobros que se le asignaron y notas de crédito. */
  async function assertFree(tx: SqlExecutor, i: StoredInvoice): Promise<void> {
    if (i.kind !== 'invoice') return;
    const rows = await tx.all<{ entry: Id; movement: Id | null; note: Id | null }>(
      `SELECT e.id AS entry, e.transaction_id AS movement, NULL AS note FROM invoice_payments p JOIN debt_entries e ON e.id = p.debt_entry_id
         LEFT JOIN transactions t ON t.id = e.transaction_id
       WHERE p.invoice_id = :id AND e.voided_at IS NULL AND e.transaction_id IS NOT NULL AND t.status = 'active'
       UNION ALL SELECT n.debt_entry_id, NULL, n.id FROM invoices n WHERE n.related_invoice_id = :id AND n.status = 'issued'`,
      { id: i.id },
    );
    if (rows.length === 0) return;
    const only = <T>(xs: Array<T | null>): T[] => xs.filter((x): x is T => x !== null);
    throw new DomainError('invoice_has_payments', { id: i.id, entryIds: rows.map((r) => r.entry), transactionIds: only(rows.map((r) => r.movement)), creditNoteIds: only(rows.map((r) => r.note)) });
  }

  /** Anula dentro de la transacción de quien llama. Devuelve las líneas del historial. */
  async function voidRow(ctx: UowCtx, ws: WorkspaceContext, i: StoredInvoice, input: { reason: string; code?: number | null }): Promise<AuditRecordInput['changes']> {
    const reason = cleanText(input.reason, MAX_NOTES_LENGTH, 'notes');
    if (reason === '') throw new DomainError('reason_required', { field: 'reason' });
    if (i.kind !== 'quote') assertOpenDates(ws.closedThrough, [i.issueDate], { id: i.id });
    await assertFree(ctx.tx, i);
    const now = ctx.clock.now().toISOString();
    const changes: AuditRecordInput['changes'] = [{ entityId: i.id, path: 'status', old: 'issued', new: 'voided' }, { entityId: i.id, path: 'void_reason', old: null, new: reason }];
    if (i.debtId !== null) {
      const debt = await requireDebt(ctx.tx, i.debtId);
      if (debt.settledAs === 'forgiven') throw settledError(debt);
      if (debt.settledAt !== null) changes.push(...(await reopenDebt(ctx, debt)).changes);
    }
    await updateRow(ctx, i.id, { status: 'voided', voided_at: now, void_reason: reason });
    if (i.debtEntryId !== null) {
      await ctx.tx.run('UPDATE debt_entries SET voided_at = ? WHERE id = ?', [now, i.debtEntryId]);
      ctx.touch('debt_entries');
      changes.push({ entityId: i.debtId!, path: `entry:${i.debtEntryId}`, old: 'active', new: 'voided' });
    }
    if (i.fiscalNumber !== null) changes.push(...(await releaseVouchers(ctx, { invoiceId: i.id }, { code: input.code ?? null, reason })));
    return changes;
  }

  return {
    async list(workspaceId, filter = {}) {
      return readTx(deps, async (tx) => {
        const page = await listInvoices(tx, workspaceId, filter, today());
        if (page.count === 0) await requireWorkspace(tx, workspaceId);
        return page;
      });
    },

    get: (id) => readTx(deps, (tx) => detailOf(tx, id, today())),

    async document(id) {
      return readTx(deps, async (tx) => {
        const i = await detailOf(tx, id, today());
        const ws = await loadWorkspaceContext(tx, i.workspaceId);
        const issuer = await loadIssuer(tx, ws.workspace, i.issueDate);
        const original = i.relatedInvoiceId === null ? null : await requireInvoice(tx, i.relatedInvoiceId);
        return paperOf({
          ...i, issuer, currency: toCurrency(ws.workspace), taxes: ws.taxes, original,
          payments: i.payments.map((p) => ({ date: p.date, amountMinor: p.amountMinor, creditNote: p.creditNote?.number ?? null })),
          voided: i.voidedAt === null ? null : { at: i.voidedAt, reason: i.voidReason ?? '' },
        });
      });
    },

    async defaults(workspaceId, input = {}) {
      const kind = input.kind ?? 'invoice';
      const issueDate = input.date ?? today();
      assertDate(issueDate, { field: 'date' });
      return readTx(deps, async (tx) => {
        const ws = await loadWorkspaceContext(tx, workspaceId);
        const contactId = input.contactId == null ? null : currentOption(ws, input.contactId);
        const contact = contactId === null ? null : await loadContact(tx, contactId);
        // La categoría de la última: primero la que se le facturó a este cliente.
        const last = await tx.get<{ category: Id }>(
          `SELECT COALESCE(o.merged_into_id, o.id) AS category FROM invoices i JOIN field_options o ON o.id = i.category_option_id
           WHERE i.workspace_id = ? AND i.kind <> 'credit_note' AND i.status <> 'voided' ORDER BY i.contact_option_id IS ? DESC, i.created_at DESC, i.id DESC LIMIT 1`,
          [workspaceId, contactId],
        );
        const usual = input.categoryOptionId === undefined ? (last?.category ?? null) : input.categoryOptionId;
        const category = usual !== null && ws.options.get(usual)?.deactivated_at === null ? usual : null;
        const lastLine = await tx.get<{ tax: Id | null }>(
          `SELECT l.tax_id AS tax FROM invoice_lines l JOIN invoices i ON i.id = l.invoice_id
           WHERE i.workspace_id = ? AND i.status <> 'voided' AND i.category_option_id IS ? ORDER BY i.created_at DESC, i.id DESC, l.ord LIMIT 1`,
          [workspaceId, category],
        );
        const isVat = (taxId: Id) => ws.taxes.get(taxId)?.kind === 'vat';
        const own = category === null || ws.taxes.size === 0 ? [] : (await defaultTaxes(tx, ws.taxes, workspaceId, [{ direction: 'in', date: issueDate, categoryOptionId: category }]))[0]!;
        const taxId = own.map((t) => t.taxId).find(isVat) ?? (lastLine?.tax == null ? null : taxInForce(ws.taxes, lastLine.tax, issueDate));
        return {
          nextNumber: await nextInvoiceNumber(tx, workspaceId, kind),
          fiscalNumber: (await loadSequences(tx, workspaceId, issueDate)).find((s) => s.prefix === usualPrefix(kind, contact?.taxId?.kind === 'rnc') && s.state === 'active')?.nextNumber ?? null,
          issueDate,
          dueDate: kind === 'credit_note' ? null : dueAfter(issueDate, contact?.creditDays ?? null),
          categoryOptionId: category,
          taxId,
          owedMinor: contactId === null ? 0 : (await debtTotals(tx, workspaceId, { contactId })).owedMinor,
          creditLimitMinor: contact?.creditLimitMinor ?? null,
          issuer: await loadIssuer(tx, ws.workspace, issueDate),
        };
      });
    },

    async suggestLines(workspaceId, { text = '', contactId = null, limit = 8 }) {
      return readTx(deps, async (tx) => {
        const ws = await loadWorkspaceContext(tx, workspaceId);
        const who = contactId === null ? null : currentOption(ws, contactId);
        const wanted = normalizeSearch(text);
        const rows = await tx.all<{ description: string; price: number; tax: Id | null; contact: Id | null; date: IsoDate }>(
          `SELECT l.description, l.unit_price_minor AS price, l.tax_id AS tax, COALESCE(o.merged_into_id, o.id) AS contact, i.issue_date AS date
           FROM invoices i JOIN invoice_lines l ON l.invoice_id = i.id LEFT JOIN field_options o ON o.id = i.contact_option_id
           WHERE i.workspace_id = ? AND i.kind <> 'credit_note' AND i.status <> 'voided' ORDER BY i.issue_date DESC, i.created_at DESC, l.ord LIMIT 2000`,
          [workspaceId],
        );
        const found = new Map<string, LineSuggestion>();
        for (const r of rows) {
          const key = normalizeSearch(r.description);
          if (!key.includes(wanted)) continue;
          const mine = who !== null && r.contact === who;
          const known = found.get(key);
          if (known === undefined || (mine && !known.forContact)) {
            // El último precio; si a este cliente se le cobra otro, el suyo.
            found.set(key, {
              description: r.description, unitPriceMinor: Number(r.price), taxId: r.tax === null ? null : taxInForce(ws.taxes, r.tax, today()), uses: (known?.uses ?? 0) + 1, forContact: mine, lastDate: known?.lastDate ?? r.date,
            });
          } else known.uses += 1;
        }
        const starts = (s: LineSuggestion) => Number(wanted !== '' && normalizeSearch(s.description).startsWith(wanted));
        return [...found.values()]
          .sort((a, b) => Number(b.forContact) - Number(a.forContact) || starts(b) - starts(a) || b.uses - a.uses || (a.lastDate < b.lastDate ? 1 : a.lastDate > b.lastDate ? -1 : 0))
          .slice(0, limit);
      });
    },

    async outlook(workspaceId, { contactId } = {}) {
      return readTx(deps, async (tx) => {
        const { items } = await listInvoices(tx, workspaceId, { kinds: ['invoice'], ...(contactId === undefined ? {} : { contactId }) }, today());
        if (items.length === 0) await requireWorkspace(tx, workspaceId);
        return invoiceOutlook(items, today());
      });
    },

    async aging(workspaceId, opts = {}) {
      return readTx(deps, async (tx) => {
        const aging = await agingOf(tx, workspaceId, opts.side ?? 'owed', today());
        if (aging.rows.length === 0) await requireWorkspace(tx, workspaceId);
        return aging;
      });
    },

    async create({ workspaceId, kind = 'invoice', ...content }) {
      if (kind !== 'invoice' && kind !== 'quote') throw new RangeError(`tipo de documento inválido: ${String(kind)}`);
      return mutate(deps, workspaceId, 'invoices.create', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const blank: Draft = { kind, contactId: null, issueDate: content.issueDate ?? today(), dueDate: null, categoryOptionId: null, fiscalNumber: null, notes: '', lines: [] };
        const d = await edited(ctx, ws, blank, content);
        if (d.contactId === null && d.lines.length === 0) throw empty('content');
        return detailOf(ctx.tx, await open(ctx, ws, d), today());
      });
    },

    async update(id, patch) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.update', async (ctx) => {
        const prev = await requireDraft(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const next = await edited(ctx, ws, prev, patch, prev.relatedInvoiceId === null ? null : await requireInvoice(ctx.tx, prev.relatedInvoiceId));
        if (next.contactId === null && next.lines.length === 0) throw empty('content');
        const changes = diffOf(id, prev, next);
        if (changes.length > 0) {
          await updateRow(ctx, id, draftColumns(next));
          if (changes.some((c) => c.path === 'lines')) await writeLines(ctx, id, next.lines);
          await record(ctx, ws, { ...prev, ...next, totalMinor: invoiceTotals(next.lines).totalMinor }, { action: 'edit', message: MESSAGES[prev.kind].edit, changes });
        }
        return detailOf(ctx.tx, id, today());
      });
    },

    async discard(id) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.discard', async (ctx) => {
        const prev = await requireDraft(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        await writeLines(ctx, id, []);
        const none: Draft = { ...prev, contactId: null, dueDate: null, categoryOptionId: null, fiscalNumber: null, notes: '', lines: [] };
        await updateRow(ctx, id, draftColumns(none));
        // Nunca 'void': eso es anular un emitido, y la verificación lo lee así aunque el borrador vuelva y se emita.
        await record(ctx, ws, prev, { action: 'discard', message: MESSAGES[prev.kind].discard, changes: diffOf(id, prev, none) });
      });
    },
    async restoreDraft(id, content) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.restoreDraft', async (ctx) => {
        const blank = await requireDiscarded(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const sale = blank.relatedInvoiceId === null ? null : await requireInvoice(ctx.tx, blank.relatedInvoiceId);
        // El cliente de una nota es el de su factura: no lo elige nadie.
        const next = await edited(ctx, ws, { ...blank, contactId: sale?.contactId ?? null }, sale === null ? content : { ...content, contactId: sale.contactId }, sale);
        if (next.contactId === null && next.lines.length === 0) throw empty('content');
        // Mientras estaba tirado, la cotización pudo facturarse otra vez.
        if (blank.quoteId !== null && (await billOf(ctx.tx, blank.quoteId, id)) !== undefined) throw quoteBilled(blank.quoteId);
        await updateRow(ctx, id, draftColumns(next));
        await writeLines(ctx, id, next.lines);
        await record(ctx, ws, { ...blank, ...next, totalMinor: invoiceTotals(next.lines).totalMinor }, { action: 'restore', message: MESSAGES[blank.kind].undiscard, changes: diffOf(id, blank, next) });
        return detailOf(ctx.tx, id, today());
      });
    },

    async issue(id, { patch = {}, paid, voucher } = {}) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.issue', async (ctx) => {
        const prev = await requireDraft(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const related = prev.relatedInvoiceId === null ? null : await requireInvoice(ctx.tx, prev.relatedInvoiceId);
        const d = await edited(ctx, ws, prev, patch, related);
        const { totalMinor } = invoiceTotals(d.lines);
        if (d.contactId === null) throw empty('contact');
        if (d.lines.length === 0) throw empty('lines');
        if (totalMinor === 0) throw empty('total');
        if (paid !== undefined && d.kind !== 'invoice') throw new DomainError('invoice_not_issued', { id, reason: 'not_payable' });
        if (d.kind === 'credit_note') {
          if (related?.status !== 'issued') throw new DomainError('invoice_not_issued', { id: prev.relatedInvoiceId });
          if (d.issueDate < related.issueDate) throw new DomainError('invalid_date', { field: 'issueDate', reason: 'before_invoice' });
          const before = await ctx.tx.get<{ s: number | null }>("SELECT SUM(total_minor) AS s FROM invoices WHERE related_invoice_id = ? AND status = 'issued'", [related.id]);
          const max = related.totalMinor - Number(before?.s ?? 0);
          if (totalMinor > max) throw new DomainError('invalid_amount', { amount: totalMinor, max, reason: 'credit_exceeds_invoice' });
        } else assertOption(ws, 'contact', d.contactId);
        if (d.kind !== 'quote') assertOpenDates(ws.closedThrough, [d.issueDate]);
        if (prev.quoteId !== null && (await billOf(ctx.tx, prev.quoteId, id))?.status === 'issued') throw quoteBilled(prev.quoteId);
        if (d.fiscalNumber === null) d.fiscalNumber = await takeVoucher(ctx.tx, workspaceId, d, related, voucher);
        if (d.fiscalNumber !== null) await assertIssuedFree(ctx.tx, workspaceId, d.fiscalNumber);

        const posted = d.kind === 'quote' ? null : await postToDebt(ctx, ws, d, related);
        const number = await nextInvoiceNumber(ctx.tx, workspaceId, d.kind);
        if (JSON.stringify(d.lines) !== JSON.stringify(prev.lines)) await writeLines(ctx, id, d.lines);
        await updateRow(ctx, id, { ...draftColumns(d), status: 'issued', number, issued_at: ctx.clock.now().toISOString(), debt_entry_id: posted?.entryId ?? null });
        const row = (await ctx.tx.get<InvoiceRecord>(`SELECT ${selectColumns('invoices')} FROM invoices WHERE id = ?`, [id]))!;
        const changes: AuditRecordInput['changes'] = [{ entityId: id, path: '*', new: invoiceCopy(row, lineRecords(id, d.lines)) }, ...(posted?.changes ?? [])];
        if (d.fiscalNumber !== null) {
          await insertVouchers(ctx, workspaceId, [
            { side: 'issued', number: d.fiscalNumber, docDate: d.issueDate, contactId: d.contactId, modifies: related?.fiscalNumber ?? null, source: 'invoice', target: { invoiceId: id } },
          ]);
          // Un comprobante de crédito fiscal es para quien lo va a usar: sin su RNC no le sirve.
          const code = d.fiscalNumber.slice(1, 3);
          if ((code === '01' || code === '31') && (await loadContact(ctx.tx, d.contactId))?.taxId == null) ctx.warn({ code: 'contact_needs_tax_id', contactId: d.contactId });
        }
        const issued = await requireInvoice(ctx.tx, id);
        let accountId: Id | null = null;
        if (paid !== undefined) {
          const payment = await takePayment(ctx, ws, issued, paid, d.issueDate);
          accountId = payment.movement?.accountId ?? null;
          changes.push(...payment.changes);
        } else if (d.kind === 'invoice') await warnCreditLimit(ctx, workspaceId, d.contactId);
        await record(ctx, ws, issued, { action: 'issue', message: MESSAGES[d.kind].issue, changes, accountId });
        return detailOf(ctx.tx, id, today());
      });
    },

    async collect(id, input) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.collect', async (ctx) => {
        const i = await requireIssued(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const payment = await takePayment(ctx, ws, i, input, today());
        const after = await requireDebt(ctx.tx, i.debtId!);
        if (after.balanceMinor < 0) ctx.warn({ code: 'debt_overpaid', debtId: after.id, balanceMinor: after.balanceMinor });
        await noteDebtCleared(ctx, after, { balanceMinor: after.balanceMinor + payment.amountMinor, paidMinor: after.paidMinor - payment.amountMinor });
        await record(ctx, ws, i, {
          action: 'create', message: 'audit.invoice.collect', accountId: payment.movement?.accountId ?? null, params: { amountMinor: payment.amountMinor, date: payment.date }, changes: payment.changes,
        });
        return detailOf(ctx.tx, id, today());
      });
    },

    async applyPayment(entryId, invoices) {
      const found = await deps.driver.get<{ debt_id: Id; workspace_id: Id }>('SELECT e.debt_id, d.workspace_id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = ?', [entryId]);
      if (!found) throw new DomainError('not_found', { entity: 'debt_entry', id: entryId });
      return mutate(deps, found.workspace_id, 'invoices.applyPayment', async (ctx) => {
        const debt = await requireDebt(ctx.tx, found.debt_id);
        if (debt.settledAs === 'forgiven') throw settledError(debt);
        const ledger = (await loadLedgers(ctx.tx, { debtIds: [debt.id] })).get(debt.id);
        const entry = ledger?.payments.find((p) => p.id === entryId);
        // Una nota de crédito va con su factura: esa no se cambia.
        if (entry === undefined || entry.transactionId === null) throw new DomainError('not_found', { entity: 'debt_entry', id: entryId });
        for (const x of invoices) {
          if (!ledger!.charges.some((c) => c.invoiceId === x.invoiceId)) throw new DomainError('not_found', { entity: 'invoice', id: x.invoiceId });
          if (!Money.isValidAmount(x.amountMinor) || x.amountMinor === 0) throw new DomainError('invalid_amount', { amount: x.amountMinor });
        }
        const asked = Money.sum(invoices.map((x) => x.amountMinor));
        if (asked > entry.amountMinor) throw new DomainError('invalid_amount', { amount: asked, max: entry.amountMinor, reason: 'over_payment' });
        const ws = await loadWorkspaceContext(ctx.tx, found.workspace_id);
        assertOpenDates(ws.closedThrough, [entry.date], { id: entryId });
        const row = (await ctx.tx.get<{ amount_minor: number | null }>('SELECT amount_minor FROM debt_entries WHERE id = ?', [entryId]))!;
        // La base no deja retocar un reparto: la línea se anula y nace otra igual, con el mismo movimiento.
        await ctx.tx.run('UPDATE debt_entries SET voided_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), entryId]);
        const added = await insertDebtEntries(ctx, [
          { debtId: debt.id, kind: 'payment', amountMinor: row.amount_minor === null ? null : Number(row.amount_minor), date: entry.date, note: entry.note, transactionId: entry.transactionId, invoices },
        ]);
        await ctx.audit.record(ctx.tx, {
          workspaceId: found.workspace_id, action: 'edit', entityType: 'debt', entityId: debt.id, accountId: null, batchId: null, message: 'audit.debt.apply_payment',
          params: { name: debt.name, amountMinor: entry.amountMinor, date: entry.date }, changes: [{ entityId: debt.id, path: `entry:${entryId}`, old: 'active', new: 'voided' }, ...added.changes],
        });
      });
    },

    async void(id, input) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.void', async (ctx) => {
        const i = await requireIssued(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        const changes = await voidRow(ctx, ws, i, input);
        await record(ctx, ws, i, { action: 'void', message: MESSAGES[i.kind].void, changes, params: { reason: input.reason.trim() } });
        return detailOf(ctx.tx, id, today());
      });
    },

    async correct(id, input) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.correct', async (ctx) => {
        const i = await requireIssued(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const changes = await voidRow(ctx, ws, i, input);
        const d = await copyOf(ctx, ws, i, i.kind);
        const links = { ...(i.quoteId === null ? {} : { quoteId: i.quoteId }), ...(i.relatedInvoiceId === null ? {} : { relatedInvoiceId: i.relatedInvoiceId }) };
        const next = await insertDraft(ctx, workspaceId, d, links);
        await record(ctx, ws, i, { action: 'void', message: MESSAGES[i.kind].void, changes: [...changes, { entityId: next, path: '*', new: { ...d, ...links } }], params: { reason: input.reason.trim() } });
        return detailOf(ctx.tx, next, today());
      });
    },

    async fromQuote(quoteId) {
      const workspaceId = await workspaceOf(quoteId);
      return mutate(deps, workspaceId, 'invoices.fromQuote', async (ctx) => {
        const quote = await requireIssued(ctx.tx, quoteId);
        if (quote.kind !== 'quote') throw new DomainError('not_found', { entity: 'quote', id: quoteId });
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        // Una vez: si ya hay un borrador, es ese; emitida, no hay otra.
        const bill = await billOf(ctx.tx, quoteId);
        if (bill?.status === 'issued') throw quoteBilled(quoteId);
        if (bill !== undefined) return detailOf(ctx.tx, bill.id, today());
        return detailOf(ctx.tx, await open(ctx, ws, await copyOf(ctx, ws, quote, 'invoice'), { quoteId }), today());
      });
    },

    async duplicate(id, opts = {}) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'invoices.duplicate', async (ctx) => {
        const from = await requireInvoice(ctx.tx, id);
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        return detailOf(ctx.tx, await open(ctx, ws, await copyOf(ctx, ws, from, opts.kind ?? (from.kind === 'quote' ? 'quote' : 'invoice'))), today());
      });
    },

    async creditNote(invoiceId, input = {}) {
      const workspaceId = await workspaceOf(invoiceId);
      return mutate(deps, workspaceId, 'invoices.creditNote', async (ctx) => {
        const from = await requireIssued(ctx.tx, invoiceId);
        if (from.kind !== 'invoice') throw new DomainError('not_found', { entity: 'invoice', id: invoiceId });
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        assertOpenSpace(ws);
        const issueDate = today() < from.issueDate ? from.issueDate : today();
        const lines = input.lines === undefined ? from.lines : input.lines.map((l) => lineOn(ws, l, from.issueDate));
        const d: Draft = {
          kind: 'credit_note', contactId: from.contactId, issueDate, dueDate: null, categoryOptionId: from.categoryOptionId, fiscalNumber: null, notes: cleanText(input.notes, MAX_NOTES_LENGTH, 'notes'), lines: [...lines],
        };
        if (d.lines.length === 0) throw empty('lines');
        return detailOf(ctx.tx, await open(ctx, ws, d, { relatedInvoiceId: invoiceId }), today());
      });
    },
  };
}
