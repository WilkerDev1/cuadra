// El mes fiscal (ARCHITECTURE.md 3.16): qué toca presentar, cuánto ITBIS sale, de dónde viene cada diferencia y qué
// comprobantes hay que arreglar. Aquí se junta; las reglas están en fiscal/do y las filas en fiscal-rows.ts.
//
// Hay dos cifras de ITBIS y las dos son ciertas: la de `taxes.position` y los libros, por la fecha de cada cosa, y la del
// IT-1, por el mes en que se informa su comprobante y solo con lo que la DGII admite. `vat.bridge` lleva de una a la otra
// hasta el centavo.
import { isIsoDate, monthRange } from '../dates';
import { DomainError } from '../errors';
import { isFiled, obligationsOfMonth, pendingFilter, readFilers, withheldIn } from '../clients/pending';
import type { FilingFile, FilingForm, FilingRequest } from '../fiscal/do/exports/common';
import { export606, purchasesFor, type PurchaseTotals } from '../fiscal/do/exports/f606';
import { COLLECTION_METHODS, consumerSummary, export607, salesFor, type SaleTotals } from '../fiscal/do/exports/f607';
import { export608 } from '../fiscal/do/exports/f608';
import { export609, type ForeignPaymentTotals } from '../fiscal/do/exports/f609';
import { shiftMonth } from '../fiscal/do/holidays';
import { byDue, exemptionsFor, obligationsAnyway, type Exemption, type Obligation, type ObligationKey } from '../fiscal/do/obligations';
import { ir17Sheet, type Ir17Sheet } from '../fiscal/do/sheets/ir17';
import { it1Sheet, type It1Sheet } from '../fiscal/do/sheets/it1';
import type { FiscalProfile } from '../fiscal/do/types';
import { voucherIssues, type SequenceRange, type VoucherEntry, type VoucherIssueCode } from '../fiscal/do/voucher-issues';
import { isCreditNote, looksLikeVoucher, parseVoucher } from '../fiscal/voucher';
import { rateOn } from '../fiscal/do/rates';
import { applyRate } from '../fiscal/do/rounding';
import { electronicExempts } from '../fiscal/do/withholding';
import { closedThrough } from '../integrity/period';
import type { Clock, SqlExecutor } from '../ports';
import { sha256Hex } from '../sha256';
import { compileFilter, creditReceiptMissingSql } from '../sql/filter';
import { selectColumns, type FilingRecord } from '../sql/rows';
import { isVatWithholding } from '../tax-math';
import type { EntityRef, Id, IsoDate, Minor, Timestamp } from '../types';
import { profileHistory, versionOf, type StoredFiscalProfile } from './fiscal-profile';
import { grossOf, groupByVoucher, loadFiscalRows, refOf, type FiscalRows, type OutsideReason, type VoucherGroup } from './fiscal-rows';
import { isOwn, loadSequences } from './fiscal-sequences';
import type { VoucherTarget } from './voucher-store';
import { loadTaxDocuments, loadUses, positionOf, receivedNumbers, repeatedUses, reportMonthOf, type TaxDocument, type TaxPositionLine } from './taxes';

// ── Tipos ────────────────────────────────────────────────────────────────────────────

export interface Filing {
  id: Id;
  obligation: ObligationKey;
  period: string;
  status: 'filed' | 'filed_zero' | 'not_applicable';
  filedAt: IsoDate;
  reference: string;
  /** Lo que decía la hoja al presentarla. null: esa obligación no tiene hoja en Cuadra. */
  figures: Record<string, Minor> | null;
  /** null: no se puede saber si cambió. */
  contentHash: string | null;
  voidedAt: Timestamp | null;
  voidReason: string | null;
  createdAt: Timestamp;
}

export type ObligationState =
  | 'pending'
  | 'overdue'
  | 'filed'
  | 'changed'; // se presentó y el libro ya dice otra cosa
export interface MonthObligation extends Obligation {
  state: ObligationState;
  /** La última vigente. */
  filing: Filing | null;
  /** Cuadra saca su archivo o su hoja. */
  deliverable: boolean;
  /** Lo que dice hoy la hoja: lo mismo que `filing.figures` guarda al presentarla. null: no tiene hoja en Cuadra. */
  figures: Record<string, Minor> | null;
  /** Con `changed`: las cifras que ya no son las que se presentaron. Vacío si cambió otra cosa (una fecha, un RNC). */
  changes: FigureChange[];
}
export interface FigureChange {
  figure: string;
  before: Minor;
  after: Minor;
}

export interface CarriedCredit {
  amountMinor: Minor;
  /**
   * filed: casilla 34 del último IT-1 marcado como presentado. opening: el que se puso en el perfil. book: desde el
   * principio del libro, empezando en cero. unknown: hay demasiados meses sin presentar y hay que preguntarlo.
   */
  from: 'filed' | 'opening' | 'book' | 'unknown';
  /** Mes del que sale (`filed`), en que se puso (`opening`) o en que empieza el libro. */
  month: string | null;
  /** Meses sin presentar que hubo que calcular después. */
  computedMonths: number;
  /** false: enseñarlo como «según tu libro» y ofrecer corregirlo. */
  confirmed: boolean;
}

export type BridgeReason =
  | 'reported_later' // es de este mes y se informa en otro
  | 'reported_here' // es de otro mes y se informa en este
  | OutsideReason
  | 'card_withheld' // lo que retuvo la tarjeta: no está en ningún movimiento
  | 'other'; // la alarma: no debería salir nunca
/** Un paso de la cifra por fecha a la de la hoja. */
export interface BridgeStep {
  reason: BridgeReason;
  /** Lo que suma o resta al ITBIS del mes. */
  effectMinor: Minor;
  /** Lo que lo forma. */
  refs: EntityRef[];
}

export interface WithheldLine {
  ref: EntityRef;
  date: IsoDate;
  description: string;
  contact: { id: Id; name: string } | null;
  taxId: Id;
  baseMinor: Minor;
  amountMinor: Minor;
}
export interface WithheldSide {
  vatMinor: Minor;
  isrMinor: Minor;
  vat: WithheldLine[];
  isr: WithheldLine[];
}

export interface MonthVat {
  /** false: su régimen no presenta IT-1, o dijo que no es contribuyente. Las cifras salen igual. */
  applies: boolean;
  /** Casillas 21, 25 y 30. */
  chargedMinor: Minor;
  advancedMinor: Minor;
  withheldMinor: Minor;
  /** Casilla 29. */
  carried: CarriedCredit;
  /** Casilla 38: lo que se paga por las ventas. */
  toPayMinor: Minor;
  /** Casilla 34: lo que queda a favor para el mes que viene. */
  newCreditMinor: Minor;
  /** Casilla 67: lo retenido a otros, que se paga aunque haya saldo a favor. */
  withholdingToPayMinor: Minor;
  /** Casilla 68. */
  totalMinor: Minor;
  sheet: It1Sheet;
  /** cobrado − adelantado − retenido por fecha: la misma de `taxes.position` y de los libros. */
  byDateMinor: Minor;
  /** La misma cuenta con lo que admite la hoja, sin el saldo anterior: casillas 21 − 25 − 30. */
  bySheetMinor: Minor;
  /** `byDateMinor` más la suma de los pasos es `bySheetMinor`. Vacío: son el mismo número. */
  bridge: BridgeStep[];
}

export type FiscalIssueCode =
  | VoucherIssueCode
  | 'unconfirmed' // el ITBIS se calculó y nadie lo ha mirado
  | 'untyped' // la categoría no dice su tipo de gasto, y sin él no sale el 606
  | 'withholding_box' // se retuvo todo el ITBIS y no se sabe en qué casilla del IT-1 va
  | 'withheld_ecf' // se retuvo ITBIS a una factura electrónica a la que ya no toca (Norma 02-26)
  | 'card_withheld' // se cobró con tarjeta y no se ha dicho cuánto ITBIS retuvo
  | 'it1_check' // una casilla del IT-1 no cuadra: cuál, en `data.check` (`It1Check`)
  | 'file_blocked'; // un dato del papel no deja salir el archivo: cuál, en `data.file` (`FilingProblemCode`)
/** Qué lo arregla. Cada uno es una acción que ya existe. */
export type IssueFix =
  | { do: 'add_voucher' } // vouchers.attach, o `number: null` si no tiene
  | { do: 'edit_number'; suggestion: string | null } // en el campo Comprobante
  | { do: 'add_tax_id'; contactId: Id | null } // contacts.update
  | { do: 'vat_to_cost'; voucherId: Id; amountMinor: Minor } // vouchers.update({ vatToCostMinor })
  | { do: 'edit_tax' } // los impuestos del movimiento
  | { do: 'void_unused'; from: string; to: string } // fiscal.voidUnused
  | { do: 'confirm_estimate'; voucherId: Id } // vouchers.update(voucherId, { extra: { estimated: undefined } })
  | { do: 'set_type'; optionId: Id } // fiscal.setCategory: una vez por categoría
  | { do: 'set_modifies'; voucherId: Id } // vouchers.update(voucherId, { modifies }): qué comprobante corrige la nota
  | { do: 'refile'; obligation: ObligationKey } // fiscal.file otra vez
  | { do: 'set_withholding_box'; voucherId: Id } // vouchers.update(voucherId, { extra: { withholdingBox } })
  | { do: 'voucher_data'; voucherId: Id } // los datos del comprobante: país, servicio y número fiscal del de fuera
  | { do: 'card_withheld'; suggestedMinor: Minor } // fiscal.setCardWithheld
  | { do: 'review_sheet' } // la hoja del IT-1
  | { do: 'open' };
/** Cada sitio donde está un comprobante repetido. */
export interface RepeatedCopy {
  ref: EntityRef;
  target: VoucherTarget | null;
  voucherId: Id | null;
  date: IsoDate;
  description: string;
  totalMinor: Minor;
}

export interface FiscalIssue {
  code: FiscalIssueCode;
  fix: IssueFix;
  /** Qué abrir. null: es un número que no respalda nada. */
  ref: EntityRef | null;
  /** Dónde se pone el comprobante, para `vouchers.attach`. */
  target: VoucherTarget | null;
  voucherId: Id | null;
  /** Lo demás que forma el problema. */
  others: EntityRef[];
  /** Solo en `repeated`: este y los demás, del más viejo al más nuevo. */
  copies?: RepeatedCopy[];
  /** Solo en `repeated`: son compras del mismo suplidor y se puede decir que son la misma factura. */
  unite?: boolean;
  date: IsoDate;
  contact: { id: Id; name: string } | null;
  /** De qué es, como se anotó. Vacío: un número que no respalda nada. */
  description: string;
  /** Con sus impuestos, en positivo. */
  totalMinor: Minor;
  /** Para escribir la frase. Los importes, en unidad menor. */
  data: Record<string, string | number | null>;
}

/** Un documento del mes con lo que suma en los formatos. Las casillas de las hojas (`SheetBox.ids`) y las líneas de los archivos se leen aquí. */
export interface FiscalDocument {
  id: Id;
  /** Cómo lo citan las hojas: por su comprobante o por cada movimiento que respalda (el ISR se retiene pago a pago). */
  ids: Id[];
  ref: EntityRef;
  side: 'purchase' | 'sale';
  number: string | null;
  date: IsoDate;
  /** El mes en cuyos formatos se informó. Si es anterior al que se mira, aquí vuelve solo por lo que se retuvo. */
  reportMonth: string;
  description: string;
  contact: { id: Id; name: string } | null;
  /** Sin impuestos. Lo de una nota de crédito, en positivo, como lo escribe cada formato. */
  baseMinor: Minor;
  vatMinor: Minor;
  vatWithheldMinor: Minor;
  isrWithheldMinor: Minor;
  totalMinor: Minor;
}

export interface FiscalMonth {
  month: string;
  from: IsoDate;
  to: IsoDate;
  /** Hasta qué día está cerrado el libro: lo de entonces ya no se cambia. null: nada cerrado. */
  closedThrough: IsoDate | null;
  /** El que valía el último día. null: todavía no se han puesto los datos fiscales. */
  profile: StoredFiscalProfile | null;
  obligations: MonthObligation[];
  /** Lo que otros presentan y este no, y por qué. */
  exemptions: Exemption[];
  vat: MonthVat;
  /** Lo que se anotó que retuvo la tarjeta ese mes. null: no se ha dicho. */
  cardWithheldMinor: Minor | null;
  withheld: { made: WithheldSide; suffered: WithheldSide };
  issues: FiscalIssue[];
}

// ── Lo presentado ────────────────────────────────────────────────────────────────────

export const toFiling = (r: FilingRecord): Filing => ({
  id: r.id, obligation: r.obligation as ObligationKey, period: r.period, status: r.status as Filing['status'], filedAt: r.filed_at, reference: r.reference,
  figures: r.figures === null ? null : (JSON.parse(r.figures) as Record<string, Minor>), contentHash: r.content_hash, voidedAt: r.voided_at, voidReason: r.void_reason, createdAt: r.created_at,
});

/** Las filas del libro que entran en cada cosa que se presenta. */
function rowsOf(key: Deliverable, { month, rows }: MonthBook): ReadonlyArray<{ id: Id }> {
  switch (key) {
    case '606': return purchasesFor(month, rows.purchases);
    // Con el 607 va también el consumo que solo sale en su resumen.
    case '607': return [...salesFor(month, rows.sales), ...rows.sales.filter((s) => s.reportMonth === month)];
    case '608': return rows.voided;
    case '609': return rows.foreign;
    case 'ir17': return rows.isr;
    case 'it1': return [...rows.sales, ...rows.purchases.filter((p) => p.reportMonth >= month), ...rows.withheld, ...rows.otherPositive, ...rows.otherNegative];
  }
}

/**
 * De lo que se marcó como presentado después de `since` (posición en el historial), lo que lleva alguna de estas cosas:
 * movimientos, cargos, facturas o comprobantes. De cada obligación y mes manda la última marca.
 */
export async function filedWith(tx: SqlExecutor, workspaceId: Id, things: ReadonlySet<Id>, since: number, today: IsoDate): Promise<Array<{ obligation: ObligationKey; period: string }>> {
  const after = await tx.all<{ id: Id }>(
    "SELECT a.entity_id AS id FROM audit_chain k JOIN audit_log a ON a.id = k.action_id WHERE k.scope = ? AND k.pos > ? AND a.message IN ('audit.filing.file', 'audit.filing.restore')",
    [workspaceId, since],
  );
  if (after.length === 0) return [];
  const later = new Set(after.map((r) => r.id));
  const latest = new Map<string, Filing>();
  for (const f of await loadFilings(tx, workspaceId)) if (!latest.has(`${f.period} ${f.obligation}`)) latest.set(`${f.period} ${f.obligation}`, f);
  const books = new Map<string, MonthBook>();
  const out: Array<{ obligation: ObligationKey; period: string }> = [];
  for (const [, f] of [...latest].sort(([a], [b]) => a.localeCompare(b))) {
    if (f.status !== 'filed' || !later.has(f.id) || !isDeliverable(f.obligation)) continue;
    const book = books.get(f.period) ?? (await loadMonthBook(tx, workspaceId, f.period, today));
    books.set(f.period, book);
    const listed = new Set(rowsOf(f.obligation, book).map((r) => r.id));
    // Una fila es un comprobante con todo lo que respalda.
    for (const g of book.rows.all) if (listed.has(g.id)) for (const d of g.docs) listed.add(d.id);
    if ([...things].some((id) => listed.has(id))) out.push({ obligation: f.obligation, period: f.period });
  }
  return out;
}

/** De la más nueva a la más vieja. */
export async function loadFilings(tx: SqlExecutor, workspaceId: Id, opts: { period?: string; obligation?: string; includeVoided?: boolean } = {}): Promise<Filing[]> {
  const rows = await tx.all<FilingRecord>(
    `SELECT ${selectColumns('filings')} FROM filings WHERE workspace_id = :ws ${opts.period === undefined ? '' : 'AND period = :period'} ${opts.obligation === undefined ? '' : 'AND obligation = :obligation'}
     ${opts.includeVoided === true ? '' : 'AND voided_at IS NULL'} ORDER BY created_at DESC, id DESC`,
    { ws: workspaceId, ...(opts.period === undefined ? {} : { period: opts.period }), ...(opts.obligation === undefined ? {} : { obligation: opts.obligation }) },
  );
  return rows.map(toFiling);
}

/** Lo que Cuadra sabe sacar. */
export const DELIVERABLES = ['606', '607', '608', '609', 'it1', 'ir17'] as const satisfies readonly ObligationKey[];
export type Deliverable = (typeof DELIVERABLES)[number];
export const isDeliverable = (key: string): key is Deliverable => (DELIVERABLES as readonly string[]).includes(key);

/** Un mes leído del libro, con todo lo que hace falta para sus archivos y sus hojas. */
export interface MonthBook {
  month: string;
  today: IsoDate;
  /** El que valía al terminar el mes, de los de `history`. */
  profile: StoredFiscalProfile | null;
  history: readonly StoredFiscalProfile[];
  rows: FiscalRows;
}
export async function loadMonthBook(tx: SqlExecutor, workspaceId: Id, month: string, today: IsoDate): Promise<MonthBook> {
  if (!isIsoDate(`${month}-01`)) throw new DomainError('invalid_date', { month });
  return bookOf(tx, workspaceId, month, today, await profileHistory(tx, workspaceId));
}
async function bookOf(tx: SqlExecutor, workspaceId: Id, month: string, today: IsoDate, history: readonly StoredFiscalProfile[]): Promise<MonthBook> {
  const profile = versionOf(history, month);
  return { month, today, profile, history, rows: await loadFiscalRows(tx, workspaceId, month, profile) };
}

/** Un archivo con de dónde sale cada línea y lo que suma. */
export interface MonthFile {
  file: FilingFile;
  ids: Id[];
  totals: FormTotals | null;
}
export type FormTotals = PurchaseTotals | SaleTotals | ForeignPaymentTotals;
export function fileOfMonth(form: FilingForm, { month, today, profile, rows }: MonthBook): MonthFile {
  const request = <T extends { id: Id }>(list: readonly T[]) => ({ taxpayer: profile?.taxId ?? null, period: month, today, rows: list });
  const made = <T extends { id: Id }>(list: readonly T[], write: (r: FilingRequest<T>) => FilingFile & { totals?: FormTotals }): MonthFile => {
    const file = write(request(list));
    return { file, ids: list.map((r) => r.id), totals: file.totals ?? null };
  };
  switch (form) {
    case '606': return made(purchasesFor(month, rows.purchases), export606);
    case '607': return made(salesFor(month, rows.sales), export607);
    case '608': return made(rows.voided, export608);
    case '609': return made(rows.foreign, export609);
  }
}

/** Lo que se retuvo al adelantar un pago se declara ese mes, aunque la compra se informe en otro. */
export function it1Of({ month, rows }: MonthBook, previousCreditMinor: Minor): It1Sheet {
  const sheet = it1Sheet({ period: month, sales: rows.sales, purchases: [...purchasesFor(month, rows.purchases), ...rows.purchases.filter((p) => p.reportMonth > month)], withheld: rows.withheld, otherPositive: rows.otherPositive, otherNegative: rows.otherNegative, previousCreditMinor });
  // Lo retenido sin comprobante no cabe en la hoja: se dice, para que no parezca que está en la 60.
  const bare = rows.outside.reduce((n, o) => (o.reason === 'withheld_no_voucher' ? n + o.amountMinor : n), 0);
  return bare === 0 ? sheet : { ...sheet, checks: [...sheet.checks, { code: 'withheld_no_voucher', amountMinor: bare }] };
}
/** null: el formulario de ese mes no se conoce. */
export const ir17Of = ({ month, rows }: MonthBook): Ir17Sheet | null => ir17Sheet({ period: month, entries: rows.isr });

/**
 * La huella de lo que se presenta. En el IT-1 no entra el saldo anterior: si cambia enero, lo que hay que volver a
 * presentar es enero, y no todos los meses que siguen.
 */
export function contentHash(key: Deliverable, b: MonthBook): string {
  const used = (boxes: ReadonlyArray<{ box: string; amountMinor: Minor }>) => boxes.filter((x) => x.amountMinor !== 0).map((x) => [x.box, x.amountMinor]);
  if (key === 'it1') {
    const s = it1Of(b, 0);
    return sha256Hex(JSON.stringify([used(s.annex), used(s.boxes), used(s.paid.local), used(s.paid.services), used(s.paid.imports)]));
  }
  if (key === 'ir17') return sha256Hex(JSON.stringify(used(ir17Of(b)?.boxes ?? [])));
  const { content } = fileOfMonth(key, b).file;
  if (key !== '607') return sha256Hex(content);
  // El 607 se declara con el resumen de consumo, que no va en el archivo.
  // Entra todo lo que se escribe de él, también por forma de cobro: corregir una venta de efectivo a tarjeta es otra declaración.
  const { count, baseMinor, vatMinor, selectiveMinor, otherTaxesMinor, tipMinor, totalMinor, collected } = consumerSummary(b.month, b.rows.sales);
  return sha256Hex(count === 0 ? content : JSON.stringify([content, count, baseMinor, vatMinor, selectiveMinor, otherTaxesMinor, tipMinor, totalMinor, COLLECTION_METHODS.map((m) => collected[m])]));
}

/** Lo que dice la hoja en pocas cifras: se guarda al presentarla y con ellas se cuenta qué cambió después. */
export function figuresOf(key: Deliverable, b: MonthBook, previousCreditMinor: Minor): Record<string, Minor> | null {
  if (key === 'it1') {
    const s = it1Of(b, previousCreditMinor);
    // El saldo con el que se llegó no es una cifra que se diga: queda para saber luego si cambió.
    return { toPayMinor: s.toPayMinor, newCreditMinor: s.newCreditMinor, withholdingToPayMinor: s.withholdingToPayMinor, totalMinor: s.totalMinor, previousCreditMinor };
  }
  if (key === 'ir17') {
    const s = ir17Of(b);
    return s === null ? null : { toPayMinor: s.toPayMinor, newCreditMinor: s.newCreditMinor };
  }
  const { file, totals } = fileOfMonth(key, b);
  const summary = key === '607' ? consumerSummary(b.month, b.rows.sales) : null;
  return {
    count: file.count, ...(totals === null || !('vatMinor' in totals) ? {} : { vatMinor: totals.vatMinor }),
    ...(summary === null ? {} : { consumers: summary.count, consumersMinor: summary.totalMinor }),
  };
}
/** ¿Se presentó con otra cosa que lo que dice hoy el libro? */
export const differs = (f: Filing, b: MonthBook): boolean => f.contentHash !== null && f.period === b.month && isDeliverable(f.obligation) && contentHash(f.obligation, b) !== f.contentHash;
/** Se dijo que no tocaba y ahora la hoja lleva algo: no hay nada que rectificar, hay que presentarla. */
export const reopens = (f: Filing, b: MonthBook): boolean => f.status === 'not_applicable' && (f.obligation === '609' ? b.rows.foreign.length > 0 : differs(f, b));

const changesOf = (before: Record<string, Minor> | null, after: Record<string, Minor> | null): FigureChange[] =>
  before === null || after === null ? [] : Object.keys(after).flatMap((figure) => (figure === 'previousCreditMinor' || before[figure] === undefined || before[figure] === after[figure] ? [] : [{ figure, before: before[figure], after: after[figure]! }]));

// ── De qué está hecho ────────────────────────────────────────────────────────────────

/** Todo lo que puede haber detrás de una cifra del mes, cada cosa una vez. */
export function documentsOf({ rows }: MonthBook): FiscalDocument[] {
  const isVat = (id: Id) => rows.taxes.get(id)?.kind === 'vat';
  const told = new Map<Id, { baseMinor?: Minor; vatWithheldMinor: Minor; isrWithheldMinor: Minor }>([
    ...rows.purchases.map((p) => [p.id, { baseMinor: p.servicesMinor + p.goodsMinor, vatWithheldMinor: p.vatWithheldMinor, isrWithheldMinor: p.isrWithheldMinor }] as const),
    ...rows.sales.map((v) => [v.id, { baseMinor: v.baseMinor, vatWithheldMinor: v.vatWithheldMinor, isrWithheldMinor: v.isrWithheldMinor }] as const),
  ]);
  const made = (id: Id, ref: EntityRef, docs: readonly TaxDocument[], number: string | null): FiscalDocument => {
    const first = docs[0]!;
    const lines = docs.flatMap((d) => d.breakdown.lines.filter((l) => !d.alreadyTaxed || !isVat(l.taxId)).map((l) => ({ ...l, tax: rows.taxes.get(l.taxId) })));
    const add = (which: (l: (typeof lines)[number]) => boolean) => lines.filter(which).reduce((n, l) => n + l.amountMinor, 0);
    const vatMinor = add((l) => isVat(l.taxId));
    const totalMinor = grossOf(docs);
    const known = told.get(id);
    return {
      id, ids: [...new Set([id, ...docs.map((d) => d.id)])], ref, side: first.direction === 'out' ? 'purchase' : 'sale', number, date: first.voucher?.docDate ?? first.date, reportMonth: reportMonthOf(first), description: first.description,
      contact: first.contact === null ? null : { id: first.contact.id, name: first.contact.name },
      baseMinor: known?.baseMinor ?? totalMinor - vatMinor, vatMinor, totalMinor,
      vatWithheldMinor: known?.vatWithheldMinor ?? add((l) => l.tax !== undefined && isVatWithholding(l.tax)),
      isrWithheldMinor: known?.isrWithheldMinor ?? add((l) => l.tax?.kind === 'withholding' && !isVatWithholding(l.tax)),
    };
  };
  const out = new Map(rows.all.map((g) => [g.id, made(g.id, g.ref, g.docs, g.read?.value ?? g.voucher?.number ?? null)]));
  // El pago de una compra a crédito no es una compra, y puede llevar su ISR.
  const cited = new Set([...out.values()].flatMap((d) => d.ids));
  const held = new Set(rows.isr.map((e) => e.id));
  for (const d of rows.documents) if (held.has(d.id) && !cited.has(d.id)) out.set(d.id, made(d.id, refOf(d), [d], d.voucher?.number ?? null));
  return [...out.values()].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
}

// ── Saldo a favor ────────────────────────────────────────────────────────────────────

/** Más atrás no se calcula: sería adivinar, y cada mes cuesta leerlo entero. */
const CHAIN_MONTHS = 24;

/** El primer mes con algo que declarar: lo anotado, lo que se informa en un mes anterior al suyo y lo que retuvo la tarjeta. null: el libro está vacío. */
async function firstMonth(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id): Promise<string | null> {
  const first = await tx.get<{ m: string | null }>(
    `SELECT MIN(m) AS m FROM (SELECT substr(MIN(date), 1, 7) AS m FROM transactions WHERE workspace_id = :ws UNION ALL SELECT substr(MIN(issue_date), 1, 7) FROM invoices WHERE workspace_id = :ws AND status = 'issued'
       UNION ALL SELECT substr(MIN(e.date), 1, 7) FROM debts b JOIN debt_entries e ON e.debt_id = b.id WHERE b.workspace_id = :ws
       UNION ALL SELECT (SELECT v.report_month FROM vouchers v WHERE v.workspace_id = :ws AND v.side = s.value AND v.voided_at IS NULL ORDER BY v.report_month LIMIT 1) FROM json_each('["received","issued"]') s
       UNION ALL SELECT MIN(c.key) FROM settings x, json_each(x.value) c WHERE x.scope_id = :ws AND x.key = 'taxes.cardWithheld')`,
    { ws: workspaceId },
  );
  return first?.m ?? null;
}

/** ¿Presenta IT-1? Los del RST y quien no cobra ITBIS, no. */
export const filesIt1 = (p: Pick<FiscalProfile, 'regime' | 'vatPayer'> | null): boolean => p !== null && p.regime === 'ordinary' && p.vatPayer !== false;

/**
 * El saldo a favor con el que se llega a un mes: el último que se sabe, y desde ahí mes a mes con la misma hoja. Cada mes,
 * con el perfil que valía al terminar: uno sin IT-1 no arrastra nada, y lo que sale de él es cero, sin confirmar.
 */
export async function carriedInto(tx: SqlExecutor, workspaceId: Id, { month, today, history }: Pick<MonthBook, 'month' | 'today' | 'history'>): Promise<CarriedCredit> {
  // De cada mes manda la última marca, que viene primero.
  const filed = (await loadFilings(tx, workspaceId, { obligation: 'it1' }))
    .filter((f, i, all) => all.findIndex((x) => x.period === f.period) === i && f.period < month && f.status !== 'not_applicable' && f.figures?.['newCreditMinor'] !== undefined)
    .reduce<Filing | null>((best, f) => (best === null || f.period > best.period ? f : best), null);
  const { since, openingCreditMinor } = history.at(-1) ?? {};
  let start: { from: CarriedCredit['from']; month: string; next: string; amountMinor: Minor } | null = null;
  if (filed !== null) start = { from: 'filed', month: filed.period, next: shiftMonth(filed.period, 1), amountMinor: filed.figures!['newCreditMinor']! };
  if (since !== undefined && since <= month && openingCreditMinor !== undefined && (start === null || start.next < since)) start = { from: 'opening', month: since, next: since, amountMinor: openingCreditMinor };
  if (start === null) {
    // Un principio que todavía no ha llegado no cambia lo de antes.
    const begin = [(await firstMonth(tx, workspaceId)) ?? month, since !== undefined && since <= month ? since : ''].sort().at(-1)!;
    start = { from: 'book', month: begin, next: begin, amountMinor: 0 };
  }
  for (let m = shiftMonth(month, -1); m >= start.next; m = shiftMonth(m, -1)) {
    const profile = versionOf(history, m);
    if (profile === null || filesIt1(profile)) continue;
    start = { from: 'book', month: shiftMonth(m, 1), next: shiftMonth(m, 1), amountMinor: 0 };
    break;
  }
  const computedMonths = Math.max(0, monthsBetween(start.next, month));
  if (computedMonths > CHAIN_MONTHS) return { amountMinor: 0, from: 'unknown', month: start.from === 'book' ? null : start.month, computedMonths: 0, confirmed: false };
  let amountMinor = start.amountMinor;
  for (let m = start.next; m < month; m = shiftMonth(m, 1)) amountMinor = it1Of(await bookOf(tx, workspaceId, m, today, history), amountMinor).newCreditMinor;
  return { amountMinor, from: start.from, month: start.month, computedMonths, confirmed: start.from !== 'book' && computedMonths === 0 };
}
const monthsBetween = (a: string, b: string): number => (Number(b.slice(0, 4)) - Number(a.slice(0, 4))) * 12 + Number(b.slice(5)) - Number(a.slice(5));

// ── Del número por fecha al de la hoja ───────────────────────────────────────────────

const boxOf = (s: It1Sheet, box: string): Minor => s.boxes.find((b) => b.box === box)?.amountMinor ?? 0;
const uniqueRefs = (documents: readonly TaxDocument[]): EntityRef[] => [...new Map(documents.map((d) => [d.id, refOf(d)])).values()];

function bridgeOf(b: MonthBook, sheet: It1Sheet): Pick<MonthVat, 'byDateMinor' | 'bySheetMinor' | 'bridge'> & { reported: ReturnType<typeof positionOf> } {
  const { documents, taxes, purchases, outside } = b.rows;
  const { from, to } = monthRange(b.month);
  const dated = documents.filter((d) => d.date >= from && d.date <= to);
  const byDateMinor = positionOf(dated, taxes, []).payableMinor;
  const reported = positionOf(documents, taxes, [], b.month);
  const bySheetMinor = boxOf(sheet, '21') - boxOf(sheet, '25') - boxOf(sheet, '30');

  const steps: BridgeStep[] = [];
  const step = (reason: BridgeReason, effectMinor: Minor, refs: EntityRef[]) => {
    if (effectMinor !== 0) steps.push({ reason, effectMinor, refs });
  };
  // El ITBIS de cada cosa cuenta en el mes en que se informa; lo retenido, en el que se pagó, y no se mueve.
  const vatOf = (list: readonly TaxDocument[]): Minor => {
    const p = positionOf(list, taxes, []);
    return p.chargedMinor - p.advancedMinor;
  };
  const later = dated.filter((d) => reportMonthOf(d) !== b.month);
  const here = documents.filter((d) => reportMonthOf(d) === b.month && (d.date < from || d.date > to));
  step('reported_later', -vatOf(later), uniqueRefs(later));
  step('reported_here', vatOf(here), uniqueRefs(here));
  // Un papel que respalda cosas de dos meses se informa entero en uno: el reparto de lo que va al costo puede variar.
  for (const reason of ['no_voucher', 'not_deductible'] as const) {
    const list = outside.filter((o) => o.reason === reason);
    step(reason, list.reduce((s, o) => s + o.amountMinor, 0), list.flatMap((o) => o.ref ?? []));
  }
  const proportional = purchases.filter((p) => p.reportMonth === b.month && p.vatProportionalMinor !== 0);
  const kept = Object.values(sheet.paid).reduce((s, column) => s + (column.find((x) => x.box === 'A55')?.amountMinor ?? 0), 0);
  step('proportional', proportional.reduce((s, p) => s + (isCreditNote(p.voucher) ? -1 : 1) * p.vatProportionalMinor, 0) - kept, proportional.flatMap((p) => b.rows.refs.get(p.id) ?? []));
  // Se anota aparte, con lo que dice la Oficina Virtual: el libro no lo tiene por fecha.
  step('card_withheld', -(b.rows.cardWithheldMinor ?? 0), []);
  const left = bySheetMinor - byDateMinor - steps.reduce((s, x) => s + x.effectMinor, 0);
  // La hoja calcula sobre el total del mes y cada comprobante, por su lado: medio centavo por línea.
  step(Math.abs(left) <= Math.max(1, Math.ceil(reported.lines.length / 2)) ? 'rounding' : 'other', left, []);
  return { byDateMinor, bySheetMinor, bridge: steps, reported };
}

function withheldSide(lines: readonly TaxPositionLine[], vat: TaxPositionLine['figure'], isr: TaxPositionLine['figure']): WithheldSide {
  const pick = (figure: TaxPositionLine['figure']) =>
    lines.filter((l) => l.figure === figure && l.amountMinor !== 0).map((l): WithheldLine => ({
      ref: refOf(l.document), date: l.document.date, description: l.document.description, contact: l.document.contact === null ? null : { id: l.document.contact.id, name: l.document.contact.name },
      taxId: l.taxId, baseMinor: l.baseMinor, amountMinor: l.amountMinor,
    }));
  const sides = { vat: pick(vat), isr: pick(isr) };
  const total = (list: WithheldLine[]) => list.reduce((s, l) => s + l.amountMinor, 0);
  return { vatMinor: total(sides.vat), isrMinor: total(sides.isr), ...sides };
}

// ── Comprobantes con problemas ───────────────────────────────────────────────────────

const targetOf = (d: Pick<TaxDocument, 'source' | 'id'>): VoucherTarget => (d.source === 'transaction' ? { transactionId: d.id } : d.source === 'debt_entry' ? { debtEntryId: d.id } : { invoiceId: d.id });

interface Known {
  entry: VoucherEntry;
  ref: EntityRef | null;
  target: VoucherTarget | null;
  voucherId: Id | null;
  contact: { id: Id; name: string } | null;
  description: string;
}

function knownOf(g: VoucherGroup, isVat: (id: Id) => boolean): Known {
  const first = g.docs[0]!;
  const text = g.voucher?.number ?? null;
  // «Recibo 45» no es un NCF mal escrito: es que no lo hay.
  const number = text !== null && looksLikeVoucher(text) ? text : null;
  return {
    entry: {
      id: g.id, side: first.direction === 'out' ? 'received' : 'issued', number, declined: g.voucher !== null && text === null, voided: false, party: first.contact?.taxId ?? null,
      date: g.voucher?.docDate ?? first.date, reportMonth: reportMonthOf(first), expenseType: text !== null && number === null ? null : (g.voucher?.purchaseType ?? null),
      vat: g.docs.flatMap((d) => (d.alreadyTaxed ? [] : d.breakdown.lines.filter((l) => isVat(l.taxId)).map((l) => ({ baseMinor: l.baseMinor, amountMinor: l.amountMinor })))),
      vatToCostMinor: g.voucher?.vatToCostMinor ?? 0, totalMinor: grossOf(g.docs), modifies: g.voucher?.modifies ?? null, changedAt: g.voucher?.updatedAt ?? '',
    },
    ref: g.ref, target: targetOf(first), voucherId: g.voucher?.id ?? null, contact: first.contact === null ? null : { id: first.contact.id, name: first.contact.name }, description: first.description,
  };
}

/** Los propios de al lado: los del mes, el anterior a ellos y los que se anularon. Sin ellos no se ve un hueco. */
async function ownNeighbours(tx: SqlExecutor, workspaceId: Id, entries: readonly VoucherEntry[]): Promise<Known[]> {
  const ranges = new Map<string, { side: string; from: string; to: string }>();
  for (const e of entries) {
    const p = e.number === null ? null : parseVoucher(e.number);
    if (p?.ok !== true || !isOwn(e.side, p.value)) continue;
    const key = p.value.value.slice(0, 3);
    const r = ranges.get(key);
    ranges.set(key, { side: e.side, from: r === undefined || p.value.value < r.from ? p.value.value : r.from, to: r === undefined || p.value.value > r.to ? p.value.value : r.to });
  }
  if (ranges.size === 0) return [];
  const USED = '(v.voided_at IS NULL OR v.void_code IS NOT NULL OR v.void_reason IS NOT NULL)'; // el que solo se soltó dejó libre su número
  const rows = await tx.all<{ id: Id; side: VoucherEntry['side']; number: string; doc_date: IsoDate; report_month: string; voided: number; updated_at: string; tx: Id | null; invoice: Id | null }>(
    `SELECT v.id, v.side, v.number, v.doc_date, v.report_month, v.voided_at IS NOT NULL AS voided, v.updated_at,
       (SELECT l.transaction_id FROM voucher_links l WHERE l.voucher_id = v.id AND l.transaction_id IS NOT NULL LIMIT 1) AS tx,
       (SELECT l.invoice_id FROM voucher_links l WHERE l.voucher_id = v.id AND l.invoice_id IS NOT NULL LIMIT 1) AS invoice
     FROM json_each(:ranges) r CROSS JOIN vouchers v ON v.workspace_id = :ws AND v.number BETWEEN COALESCE(
         (SELECT MAX(v.number) FROM vouchers v WHERE v.workspace_id = :ws AND v.number >= substr(r.value ->> 'from', 1, 3) AND v.number < r.value ->> 'from' AND v.side = r.value ->> 'side' AND ${USED}),
         r.value ->> 'from') AND r.value ->> 'to'
     WHERE v.side = r.value ->> 'side' AND ${USED}`,
    { ws: workspaceId, ranges: JSON.stringify([...ranges.values()]) },
  );
  return rows.map((r) => ({
    entry: { id: r.id, side: r.side, number: r.number, declined: false, voided: Number(r.voided) === 1, party: null, date: r.doc_date, reportMonth: r.report_month, expenseType: null, vat: [], vatToCostMinor: 0, totalMinor: 0, modifies: null, changedAt: r.updated_at },
    ref: r.invoice !== null ? { type: 'invoice', id: r.invoice } : r.tx !== null ? { type: 'movement', id: r.tx } : null, target: null, voucherId: r.id, contact: null, description: '',
  }));
}

/** Lo que tiene un papel relacionado con los del mes y está en otro: el mismo número, lo que corrige una nota y sus otras notas. */
async function relatedDocuments(tx: SqlExecutor, workspaceId: Id, rows: FiscalRows): Promise<TaxDocument[]> {
  const have = new Set(rows.documents.map((d) => d.id));
  const numbers = receivedNumbers(rows.documents);
  const repeated = repeatedUses(await loadUses(tx, workspaceId, numbers));
  const ids = new Set(rows.documents.flatMap((d) => repeated(d.id).map((x) => x.id)));
  const corrected = [...new Set(rows.groups.flatMap((g) => (isCreditNote(g.voucher?.number ?? null) && g.voucher!.modifies !== null ? [g.voucher!.modifies] : [])))];
  if (corrected.length > 0) {
    for (const r of await tx.all<{ id: Id }>(
      `SELECT COALESCE(l.transaction_id, l.debt_entry_id, l.invoice_id) AS id FROM vouchers v JOIN voucher_links l ON l.voucher_id = v.id
       WHERE v.workspace_id = :ws AND v.voided_at IS NULL AND (v.number IN (SELECT value FROM json_each(:n)) OR (substr(v.number, 2, 2) IN ('04', '34') AND v.modifies IN (SELECT value FROM json_each(:n))))`,
      { ws: workspaceId, n: JSON.stringify(corrected) },
    )) ids.add(r.id);
  }
  const missing = [...ids].filter((id) => !have.has(id));
  return missing.length === 0 ? [] : loadTaxDocuments(tx, rows.taxes, workspaceId, { ids: missing });
}

/** Lo que se hace mirando los comprobantes uno a uno. */
const PAPERS: ReadonlySet<ObligationKey> = new Set(['606', '607', '608', '609', 'it1']);
async function issuesOf(tx: SqlExecutor, clock: Clock, workspaceId: Id, b: MonthBook, sheet: It1Sheet, changed: readonly Filing[], due: readonly Obligation[], obligations: readonly MonthObligation[]): Promise<FiscalIssue[]> {
  const { rows, month } = b;
  const isVat = (id: Id) => rows.taxes.get(id)?.kind === 'vat';
  const known = new Map<Id, Known>();
  const add = (list: readonly Known[]) => {
    for (const k of list) if (!known.has(k.entry.id)) known.set(k.entry.id, k);
  };
  add(rows.groups.map((g) => knownOf(g, isVat)));
  add(groupByVoucher(await relatedDocuments(tx, workspaceId, rows), rows.taxes).map((g) => knownOf(g, isVat)));
  // Salidas de una categoría del 606 que no llevan impuesto ni comprobante: no son un documento, y también lo piden. Con
  // ellas, lo comprado a crédito sin comprobante. Los dos, con la misma regla con la que los cuenta el cierre.
  const { where, params } = compileFilter(pendingFilter('receiptMissing', monthRange(month)), { workspaceId, clock });
  const loose = (await tx.all<{ id: Id; debt: Id | null; date: IsoDate; amount: number; at: string; description: string }>(
    `SELECT t.id, NULL AS debt, t.date, t.description, t.amount_minor AS amount, t.updated_at AS at, t.recorded_at AS written FROM transactions t WHERE ${where}
     UNION ALL
     SELECT e.id, d.id, e.date, COALESCE(NULLIF(e.note, ''), d.name), e.amount_minor, e.created_at, e.created_at
     FROM debts d JOIN debt_entries e ON e.debt_id = d.id WHERE d.workspace_id = :cws AND e.date BETWEEN :cfrom AND :cto AND ${creditReceiptMissingSql('e', 'd')}
     ORDER BY date, written, id`,
    { ...params, cws: workspaceId, cfrom: monthRange(month).from, cto: monthRange(month).to },
  )).filter((r) => !known.has(r.id));
  if (loose.length > 0) {
    add(loose.map((r): Known => ({
      entry: { id: r.id, side: 'received', number: null, declined: false, voided: false, party: null, date: r.date, reportMonth: month, expenseType: 0, vat: [], vatToCostMinor: 0, totalMinor: Number(r.amount), modifies: null, changedAt: r.at },
      ...(r.debt === null ? { ref: { type: 'movement' as const, id: r.id }, target: { transactionId: r.id } } : { ref: { type: 'debt' as const, id: r.debt }, target: { debtEntryId: r.id } }),
      voucherId: null, contact: null, description: r.description,
    })));
  }
  add(await ownNeighbours(tx, workspaceId, [...known.values()].map((k) => k.entry).filter((e) => e.reportMonth === month)));
  if (changed.length > 0) await touchedAt(tx, rows, known);

  const ranges: SequenceRange[] = (await loadSequences(tx, workspaceId, b.today)).map(({ prefix, from, to }) => ({ prefix, from, to }));
  const filed = changed.flatMap((f) => (f.obligation === '606' || f.obligation === '607' || f.obligation === '608' ? [{ form: f.obligation, period: f.period, filedAt: f.createdAt }] : []));
  // Quien no presenta formatos ni ITBIS (el RST) no tiene comprobantes que completar: a nadie se le piden.
  const asked = b.profile === null || due.some((o) => PAPERS.has(o.key));
  const found = !asked ? [] : voucherIssues({ month, entries: [...known.values()].map((k) => k.entry), filed, ranges });
  const out = found.map((i): FiscalIssue => {
    const k = known.get(i.id)!;
    return {
      code: i.code, fix: fixOf(i, k), ref: k.ref, target: k.target, voucherId: k.voucherId, others: i.others.flatMap((id) => known.get(id)?.ref ?? []), date: k.entry.date, contact: k.contact, description: k.description, totalMinor: k.entry.totalMinor, data: i.data,
      ...(i.code === 'repeated' ? repeatedOf([k, ...i.others.flatMap((id) => known.get(id) ?? [])]) : {}),
    };
  });
  for (const g of rows.groups) {
    const estimated = g.voucher?.extra.estimated ?? [];
    if (estimated.length === 0 || g.voucher?.id == null) continue;
    const k = known.get(g.id)!;
    out.push({
      code: 'unconfirmed', fix: { do: 'confirm_estimate', voucherId: g.voucher.id }, ref: g.ref, target: k.target, voucherId: g.voucher.id, others: [], date: k.entry.date, contact: k.contact, description: k.description, totalMinor: k.entry.totalMinor,
      data: { number: g.voucher.number, vat: k.entry.vat.reduce((s, l) => s + l.amountMinor, 0), estimated: estimated.join() },
    });
  }
  if (due.some((o) => o.key === '606')) out.push(...untypedOf(b, known));
  // Lo presentado ya salió: lo que hoy lo frenaría no es un pendiente.
  const pending = (key: ObligationKey) => obligations.some((o) => o.key === key && o.state !== 'filed');
  out.push(...blockedOf(b, known, out, FILES.filter(pending)));
  if (pending('it1') || pending('606')) out.push(...withholdingOf(b));
  if (pending('it1')) out.push(...cardOf(b), ...sheetIssuesOf(b, sheet));
  return out;
}

function repeatedOf(all: readonly Known[]): Pick<FiscalIssue, 'copies' | 'unite'> {
  const [first] = all;
  const same = (k: Known) =>
    (k.contact !== null && k.contact.id === first!.contact?.id) || (k.entry.party !== null && k.entry.party.value !== '' && k.entry.party.value === first!.entry.party?.value);
  return {
    copies: all
      .map((k): RepeatedCopy => ({ ref: k.ref!, target: k.target, voucherId: k.voucherId, date: k.entry.date, description: k.description, totalMinor: k.entry.totalMinor }))
      .toSorted((a, b) => a.date.localeCompare(b.date)),
    unite: all.every((k) => k.entry.side === 'received' && k.target !== null && k.voucherId !== null && same(k)),
  };
}

const FILES: readonly FilingForm[] = ['606', '607', '608', '609'];
/**
 * Lo que frena un archivo y ninguna otra regla cuenta: sin esto, arreglar todos los avisos no bastaría para sacarlo.
 * De cada papel, una cosa a la vez.
 */
function blockedOf(b: MonthBook, known: ReadonlyMap<Id, Known>, found: readonly FiscalIssue[], forms: readonly FilingForm[]): FiscalIssue[] {
  const told = new Set(found.flatMap((i) => (i.code === 'month_filed' || i.code === 'unconfirmed' ? [] : [i.ref, ...i.others].flatMap((r) => r?.id ?? []))));
  return forms.flatMap((form) =>
    fileOfMonth(form, b).file.problems.flatMap((p): FiscalIssue[] => {
      const ref = p.id === null ? undefined : b.rows.refs.get(p.id);
      if (p.severity !== 'blocks' || ref === undefined || told.has(ref.id)) return [];
      told.add(ref.id);
      const k = known.get(p.id!);
      const contactId = k?.contact?.id;
      // Del pago al exterior, el país, el servicio y el número fiscal se piden juntos.
      const abroad = form === '609' && k?.voucherId != null && k.contact !== null && (p.code === 'country_invalid' || p.code === 'service_detail_missing' || (p.code === 'text_missing' && p.column === 3));
      const fix: IssueFix =
        abroad ? { do: 'voucher_data', voucherId: k.voucherId! }
        : (p.code === 'modifies_missing' || p.code === 'modifies_format' || p.code === 'modifies_type') && k?.voucherId != null ? { do: 'set_modifies', voucherId: k.voucherId }
        : (p.code === 'party_missing' || p.code === 'party_format') && contactId !== undefined ? { do: 'add_tax_id', contactId }
        : { do: 'open' };
      return [{
        code: 'file_blocked', fix, ref, target: k?.target ?? null, voucherId: k?.voucherId ?? null, others: [], date: k?.entry.date ?? monthRange(b.month).to, contact: k?.contact ?? null, description: k?.description ?? '', totalMinor: k?.entry.totalMinor ?? 0,
        data: { form, file: p.code, number: k?.entry.number ?? null },
      }];
    }),
  );
}

/** De lo retenido a otros: lo que no se sabe dónde va, y lo que la Norma 02-26 ya no deja retener. */
function withholdingOf(b: MonthBook): FiscalIssue[] {
  const isVat = (id: Id) => b.rows.taxes.get(id)?.kind === 'vat';
  const company = b.profile?.person === 'company';
  return b.rows.purchases.flatMap((p): FiscalIssue[] => {
    if (p.vatWithheldMinor === 0 || p.paidOn?.startsWith(b.month) !== true) return [];
    const g = b.rows.all.find((x) => x.id === p.id)!;
    const k = knownOf(g, isVat);
    const issue = (code: FiscalIssueCode, fix: IssueFix): FiscalIssue => ({
      code, fix, ref: k.ref, target: k.target, voucherId: k.voucherId, others: [], date: k.entry.date, contact: k.contact, description: k.description, totalMinor: k.entry.totalMinor,
      data: { number: p.voucher, withheld: p.vatWithheldMinor, kind: p.supplier?.kind ?? null },
    });
    if (p.withholdingBox === null) return k.voucherId === null ? [] : [issue('withholding_box', { do: 'set_withholding_box', voucherId: k.voucherId })];
    // Entre sociedades: el 30 % de la 02-05 y el 100 % de vigilancia (07-09, que la modifica).
    const covered = p.withholdingBox === 43 || p.withholdingBox === 42;
    return company && covered && p.supplier?.kind === 'rnc' && electronicExempts(p.voucher, p.paidOn) ? [issue('withheld_ecf', { do: 'edit_tax' })] : [];
  });
}

/** Se cobró con tarjeta y no se ha anotado lo que retuvo: sin preguntarlo, se paga de más. */
function cardOf(b: MonthBook): FiscalIssue[] {
  if (b.rows.cardWithheldMinor !== null) return [];
  const card = it1Of(b, 0).annex.find((x) => x.box === 'A14')?.amountMinor ?? 0;
  const rate = rateOn('vat_withheld_cards', `${b.month}-01`);
  if (card <= 0 || rate === null) return [];
  return [{
    code: 'card_withheld', fix: { do: 'card_withheld', suggestedMinor: applyRate(card, rate.value) }, ref: null, target: null, voucherId: null, others: [], date: monthRange(b.month).to,
    contact: null, description: '', totalMinor: card, data: {},
  }];
}

/** Lo que la hoja del IT-1 no deja enviar tal como está, o conviene mirar antes. La casilla de una retención ya se pide aparte. */
function sheetIssuesOf(b: MonthBook, sheet: It1Sheet): FiscalIssue[] {
  const unplaced = sheet.checks.some((c) => c.code === 'withholding_box_missing');
  return sheet.checks.flatMap((c): FiscalIssue[] => {
    if (c.code !== 'charged_differs' && c.code !== 'proportion_undefined' && (c.code !== 'withheld_differs' || unplaced)) return [];
    return [{
      code: 'it1_check', fix: { do: 'review_sheet' }, ref: null, target: null, voucherId: null, others: [], date: monthRange(b.month).to, contact: null, description: '', totalMinor: 0,
      data: { check: c.code },
    }];
  });
}

/** Compras que irían al 606 sin tipo de gasto. Se pregunta por la categoría, una vez, y no por cada compra. */
function untypedOf(b: MonthBook, known: ReadonlyMap<Id, Known>): FiscalIssue[] {
  const lacking = new Set(purchasesFor(b.month, b.rows.purchases).flatMap((p) => (p.expenseType === null ? [p.id] : [])));
  const groups = new Map<Id, VoucherGroup[]>();
  for (const g of b.rows.all) {
    if (!lacking.has(g.id)) continue;
    const key = g.docs[0]!.categoryOptionId ?? g.id;
    groups.set(key, [...(groups.get(key) ?? []), g]);
  }
  return [...groups].map(([key, list]): FiscalIssue => {
    const first = list[0]!;
    const k = known.get(first.id);
    const category = first.docs[0]!.categoryOptionId;
    return {
      code: 'untyped', fix: category === null ? { do: 'open' } : { do: 'set_type', optionId: key }, ref: first.ref, target: targetOf(first.docs[0]!), voucherId: first.voucher?.id ?? null, others: list.slice(1).map((g) => g.ref),
      date: first.voucher?.docDate ?? first.docs[0]!.date, contact: k?.contact ?? null, description: first.docs[0]!.description,
      totalMinor: list.reduce((n, g) => n + grossOf(g.docs), 0), data: { count: list.length },
    };
  });
}

/** El comprobante no cambia cuando cambia el monto de su movimiento: cuenta lo último que se tocó de los dos. */
async function touchedAt(tx: SqlExecutor, rows: FiscalRows, known: Map<Id, Known>): Promise<void> {
  const owner = new Map(rows.groups.flatMap((g) => g.docs.filter((d) => d.source === 'transaction').map((d) => [d.id, g.id] as const)));
  for (const r of await tx.all<{ id: Id; at: string }>('SELECT id, updated_at AS at FROM transactions WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify([...owner.keys()])])) {
    const k = known.get(owner.get(r.id)!)!;
    if (r.at > k.entry.changedAt) k.entry = { ...k.entry, changedAt: r.at };
  }
}

function fixOf(i: { code: VoucherIssueCode; data: FiscalIssue['data'] }, k: Known): IssueFix {
  switch (i.code) {
    case 'missing': return { do: 'add_voucher' };
    case 'malformed': return { do: 'edit_number', suggestion: (i.data['suggestion'] as string | null) ?? null };
    case 'no_tax_id': return { do: 'add_tax_id', contactId: k.contact?.id ?? null };
    // Lo que ya estaba al costo se queda: se propone el total.
    case 'no_credit': return k.voucherId === null ? { do: 'open' } : { do: 'vat_to_cost', voucherId: k.voucherId, amountMinor: k.entry.vat.reduce((s, l) => s + l.amountMinor, 0) };
    case 'vat_unusual': return { do: 'edit_tax' };
    case 'own_gap': return i.data['form'] === null ? { do: 'open' } : { do: 'void_unused', from: String(i.data['from']), to: String(i.data['to']) };
    case 'month_filed': return { do: 'refile', obligation: i.data['form'] as ObligationKey };
    case 'repeated': case 'notes_exceed': return { do: 'open' };
  }
}

/**
 * El mes que se está presentando. Mientras al pasado le quede algo sin marcar, ese: se presenta en el que corre. Más atrás
 * no se mira, como en los avisos: no se sabe qué se presentó antes de llevarlo aquí.
 */
export async function monthToFile(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<string> {
  const now = today.slice(0, 7);
  const before = shiftMonth(now, -1);
  const filer = (await readFilers(tx, [workspaceId], before)).get(workspaceId);
  if (filer === undefined) return before;
  return obligationsOfMonth(filer, before).some((o) => !isFiled(filer.filed, o)) ? before : now;
}

export async function nextDue(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<Obligation | null> {
  const before = shiftMonth(today.slice(0, 7), -1);
  const filer = (await readFilers(tx, [workspaceId], before)).get(workspaceId);
  if (filer === undefined) return null;
  const ahead = Array.from({ length: 13 }, (_, i) => shiftMonth(before, i)).flatMap((m) => obligationsOfMonth(filer, m)).filter((o) => o.dueDate >= today && !isFiled(filer.filed, o));
  // Lo que quizá ni toca, por un «no sé» del perfil, no se anuncia delante de lo que toca seguro.
  return ahead.find((o) => o.note !== 'profile_unknown') ?? ahead[0] ?? null;
}

// ── El mes ───────────────────────────────────────────────────────────────────────────

/** `cuadra.fiscal.month` dentro de una transacción ajena: lo que puede usar la lista de cierre o los avisos. */
export async function fiscalMonth(tx: SqlExecutor, workspaceId: Id, month: string, clock: Clock): Promise<FiscalMonth> {
  const today = clock.today();
  const b = await loadMonthBook(tx, workspaceId, month, today);
  const { profile } = b;
  const abroadMonths = new Set(b.rows.foreign.length > 0 ? [month] : []);
  const withheldMonths = new Set(withheldIn(b.rows) ? [month] : []);
  const due = obligationsOfMonth({ profileAt: () => (profile === null ? null : { ...profile, abroadMonths, withheldMonths }) }, month);
  const filings = await loadFilings(tx, workspaceId);
  const latest = (key: string, period: string) => filings.find((f) => f.obligation === key && f.period === period) ?? null;
  const marked = DELIVERABLES.flatMap((key) => latest(key, month) ?? []);
  const reopened = marked.filter((f) => reopens(f, b));
  const changed = marked.filter((f) => f.status !== 'not_applicable' && differs(f, b));
  const carried = await carriedInto(tx, workspaceId, b);
  // Lo que se presentó sigue ahí aunque hoy no tocara: si el libro ya dice otra cosa, hay que rectificarlo.
  const next = shiftMonth(month, 1);
  const is = (o: Obligation) => (f: Filing) => f.obligation === o.key && f.period === o.period;
  const others = filings.filter((f) => [month, next, next.slice(0, 4), String(Number(next.slice(0, 4)) - 1)].includes(f.period) && latest(f.obligation, f.period) === f && f.status !== 'not_applicable' && !due.some((o) => is(o)(f)));
  const kept = profile === null || others.length === 0 ? [] : obligationsAnyway(profile, next).filter((o) => others.some(is(o)));
  const obligations = [...due, ...kept].sort(byDue).map((o): MonthObligation => {
    const filing = latest(o.key, o.period);
    // Sin fecha confirmada se enseña el mes, y no se da por vencido hasta que acabe.
    const late = o.confirmed ? o.dueDate < today : o.dueDate.slice(0, 7) < today.slice(0, 7);
    const state = filing === null || reopened.includes(filing) ? (late ? 'overdue' : 'pending') : changed.includes(filing) ? 'changed' : 'filed';
    const figures = isDeliverable(o.key) ? figuresOf(o.key, b, carried.amountMinor) : null;
    // El IT-1 presentado puede dar hoy otra cosa por el saldo a favor que arrastra, que no entra en su huella. Que solo
    // difiera el saldo que se escribió al marcarlo no lo es, salvo que el de antes ya no sea el que era (en lo marcado sin
    // ese dato, que después se volviera a presentar un mes anterior).
    const carriedSince = state === 'filed' && o.key === 'it1' && filing!.status !== 'not_applicable' ? changesOf(filing!.figures, figures) : [];
    const had = filing?.figures?.['previousCreditMinor'];
    const real = carriedSince.some((c) => c.figure !== 'newCreditMinor') || (had === undefined ? filings.slice(0, filings.indexOf(filing!)).some((f) => f.obligation === 'it1' && f.period < month) : had !== carried.amountMinor);
    return { ...o, state, filing, deliverable: isDeliverable(o.key), figures, changes: state === 'changed' ? changesOf(filing!.figures, figures) : real ? carriedSince : [] };
  });

  const sheet = it1Of(b, carried.amountMinor);
  const { reported, ...bridge } = bridgeOf(b, sheet);
  return {
    month, ...monthRange(month), closedThrough: await closedThrough(tx, workspaceId), profile, obligations, exemptions: profile === null ? [] : exemptionsFor(profile, next),
    vat: {
      applies: filesIt1(profile),
      chargedMinor: boxOf(sheet, '21'), advancedMinor: boxOf(sheet, '25'), withheldMinor: boxOf(sheet, '30'), carried,
      toPayMinor: sheet.toPayMinor, newCreditMinor: sheet.newCreditMinor, withholdingToPayMinor: sheet.withholdingToPayMinor, totalMinor: sheet.totalMinor, sheet, ...bridge,
    },
    cardWithheldMinor: b.rows.cardWithheldMinor,
    withheld: { made: withheldSide(reported.lines, 'vat_to_remit', 'isr_to_remit'), suffered: withheldSide(reported.lines, 'withheld', 'isr_withheld') },
    issues: await issuesOf(tx, clock, workspaceId, b, sheet, changed, due, obligations),
  };
}
