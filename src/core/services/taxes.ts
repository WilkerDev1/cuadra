// Impuestos de un espacio (ARCHITECTURE.md 3.14): qué tasas hay, cuál se propone y cuánto ITBIS va del mes.
//
// - Los impuestos se activan por espacio: sin filas en `taxes` nada de esto se ve ni cuesta un viaje.
// - Una tasa no se edita: cambiarla crea otra fila y le pone fin a la anterior. Lo ya anotado no se mueve, y un
//   movimiento de antes se puede anotar con la tasa de su día.
// - `position` es la ÚNICA cifra de ITBIS del mes. Va por la fecha del documento, como los libros: la factura, al emitirla;
//   la compra o venta a crédito, al hacerla. Abonar algo que ya contó su ITBIS no lo cuenta otra vez (aunque el movimiento lo
//   traiga para calcular una retención), pero sí lo que se retuvo. El ITBIS llevado al costo no se adelanta, y una nota de
//   crédito resta. La misma cuenta por mes de informe, que es la de los envíos, la hace `cuadra.fiscal` con `positionOf`.
import { addDays, isIsoDate, monthRange } from '../dates';
import { DomainError } from '../errors';
import { isLateNote, shareCost } from '../fiscal/do/vat-credit';
import { isCreditNote, parseVoucher, looksLikeVoucher, type VoucherType } from '../fiscal/voucher';
import { DOMINICAN_TAX_SET } from '../fiscal/tax-set';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, parseTaxes, recordValues, selectColumns, taxesJsonSql, toTax, vatAlreadyCountedSql, type TaxRecord } from '../sql/rows';
import { NO_TAX_DEFAULTS, taxDefaultsOf, usualTaxes, type TaxDefaults, type TaxHint } from '../tax-defaults';
import { inForce, isVatWithholding, readBreakdown, taxRejected, VAT_WITHHOLDING_PREFIX, type TaxBreakdown, type TaxInput } from '../tax-math';
import type { AppliesTo, Direction, Id, IsoDate, Minor, Mutation, Tax, TaxIdKind, TaxKind, Timestamp, VoucherExtra, Warning } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { assertMaxLength, MAX_LABEL_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

export type { TaxHint } from '../tax-defaults';

/** El papel que respalda una venta o una compra. */
export interface TaxVoucher {
  /** null: está escrito en el movimiento y no llegó a `vouchers` (se anotó antes, o no tiene forma de NCF). */
  id: Id | null;
  /** NCF, e-NCF u otra referencia, tal como está anotada. null: la persona dijo que no tiene. */
  number: string | null;
  docDate: IsoDate;
  /** Mes en que se informa. */
  reportMonth: string;
  modifies: string | null;
  /** Tipo de gasto (606) o de ingreso (607): el del comprobante o, si no, el de la categoría. */
  purchaseType: number | null;
  incomeType: number | null;
  goodsMinor: Minor;
  servicesMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  vatToCostMinor: Minor;
  extra: VoucherExtra;
  source: string;
  updatedAt: Timestamp | null;
  /** Cuántas cosas respalda: con más de una, el documento es la suma de ellas. */
  links: number;
}

/** Una venta o una compra con todo lo que un impuesto necesita saber de ella. La base de los reportes y de los envíos. */
export interface TaxDocument {
  /** 'debt_entry': compra o venta a crédito, sin movimiento todavía. */
  source: 'transaction' | 'invoice' | 'credit_note' | 'debt_entry';
  id: Id;
  /** N.º del movimiento en su cuenta, o el de la factura. 0 en los cargos. */
  number: number;
  accountId: Id | null;
  /** La deuda del cargo, para abrirla. */
  debtId: Id | null;
  date: IsoDate;
  /** 'in': es una venta. En una nota de crédito anotada como movimiento va al revés que el dinero. */
  direction: Direction;
  /** −1 en una nota de crédito: resta de lo que suma una venta o una compra. `breakdown` va siempre en positivo. */
  sign: 1 | -1;
  description: string;
  categoryOptionId: Id | null;
  contact: { id: Id; name: string; legalName: string; taxId: { kind: TaxIdKind; value: string } | null } | null;
  voucher: TaxVoucher | null;
  /** El movimiento abona una venta o compra a crédito cuyo ITBIS ya se contó el día en que se hizo. */
  alreadyTaxed: boolean;
  /** Del movimiento: la deuda que abona. No es otra venta ni otra compra. */
  paysDebtId: Id | null;
  /** De una nota de crédito: la fecha de lo que corrige, si está en el libro. */
  originalDate: IsoDate | null;
  /** De la factura o la nota: su línea en la deuda. */
  debtEntryId: Id | null;
  breakdown: TaxBreakdown;
  /** Cuánto de su ITBIS va al costo. Lo dice el comprobante; si respalda varias cosas, a cada una le toca su parte, estén o no en lo que se pidió. */
  toCost: Array<{ taxId: Id; amountMinor: Minor }>;
}

export type TaxFigure =
  | 'charged' // ITBIS de lo que se vendió
  | 'advanced' // ITBIS de lo que se compró
  | 'withheld' // ITBIS que me retuvieron
  | 'isr_withheld' // ISR que me retuvieron: pago a cuenta
  | 'vat_to_remit' // ITBIS que retuve a otros
  | 'isr_to_remit'; // ISR que retuve a otros

export interface TaxPositionLine {
  figure: TaxFigure;
  taxId: Id;
  /** Con signo: lo de una nota de crédito resta. */
  baseMinor: Minor;
  amountMinor: Minor;
  document: TaxDocument;
}

/** Por qué conviene mirar un ITBIS adelantado antes de descontarlo. */
export type TaxDoubtCode =
  | 'no_voucher' // compra con ITBIS y sin comprobante
  | 'voucher_invalid' // parece un NCF y no lo es
  | 'voucher_repeated' // el mismo comprobante del mismo proveedor en otro movimiento
  | 'no_credit' // ese tipo de comprobante no da crédito (consumo, gastos menores…)
  | 'credit_unclear' // depende del caso: que lo mire el contador
  | 'no_tax_id'; // el proveedor no tiene RNC o cédula
export interface TaxDoubt {
  code: TaxDoubtCode;
  document: TaxDocument;
  /** El ITBIS en juego. */
  amountMinor: Minor;
  /** voucher_repeated: los otros movimientos. */
  otherIds: Id[];
}

export interface TaxPosition {
  month: string;
  from: IsoDate;
  to: IsoDate;
  chargedMinor: Minor;
  advancedMinor: Minor;
  withheldMinor: Minor;
  /** cobrado − adelantado − retenido. Negativo: queda a favor. No arrastra lo de meses anteriores. */
  payableMinor: Minor;
  salesBaseMinor: Minor;
  purchasesBaseMinor: Minor;
  isrWithheldMinor: Minor;
  /** Lo que se retuvo a otros y hay que entregar. */
  toRemit: { vatMinor: Minor; isrMinor: Minor };
  /** De dónde sale cada cifra: la suma de sus líneas es la cifra. */
  lines: TaxPositionLine[];
  doubts: TaxDoubt[];
  /** ITBIS que se pagó o se devolvió y no cuenta: lo llevado al costo y las notas de más de 30 días. */
  excluded: Array<{ reason: 'to_cost' | 'late_note'; amountMinor: Minor; document: TaxDocument }>;
  /** Cuánto del ITBIS adelantado tiene alguna duda (cada compra, una vez). Sigue sumado en `advancedMinor`. */
  doubtfulMinor: Minor;
}

/**
 * `month`: lo que se informa ese mes y, además, lo que tiene su fecha en él. `ids`: esas cosas, sean de cuando sean.
 * `vouchers`: todo lo que respaldan esos comprobantes.
 */
export type TaxRange = { from: IsoDate; to: IsoDate } | { reportMonth: string } | { month: string } | { ids: readonly Id[] } | { vouchers: readonly Id[] };
export interface OptionTaxes {
  optionId: Id;
  direction: Direction;
  taxIds: Id[];
}

export interface TaxesService {
  /** Los que valen en `date` (por defecto hoy), por orden del juego. Vacío: el espacio no usa impuestos. */
  list(workspaceId: Id, opts?: { date?: IsoDate; includeInactive?: boolean }): Promise<Tax[]>;
  /** Crea el juego dominicano. Si ya hay parte, crea lo que falte. */
  enable(workspaceId: Id): Promise<Mutation<Tax[]>>;
  /** Una tasa propia. `over: 'vat'`: retención que se calcula sobre el ITBIS y no sobre la base. */
  create(input: { workspaceId: Id; name: string; kind: TaxKind; rateBp: number; appliesTo?: AppliesTo; over?: 'base' | 'vat' }): Promise<Mutation<Tax>>;
  update(id: Id, patch: Partial<Pick<Tax, 'name' | 'appliesTo'>>): Promise<Mutation<Tax>>;
  /** Cambió la ley: otra fila desde `from` (por defecto hoy; puede ser una fecha futura) y fin para la anterior. */
  changeRate(id: Id, input: { rateBp: number; name?: string; from?: IsoDate }): Promise<Mutation<{ previous: Tax; current: Tax }>>;
  deactivate(id: Id): Promise<Mutation<Tax>>;
  reactivate(id: Id): Promise<Mutation<Tax>>;
  /**
   * Los impuestos que suele llevar algo así, con la tasa de su fecha. Una respuesta por pregunta, en una consulta.
   * Es solo una propuesta: quien la muestra (formulario, tabla, importar) la pone en `TxDraft.taxes`.
   */
  suggest(workspaceId: Id, hints: readonly TaxHint[]): Promise<TaxInput[][]>;
  /** El ITBIS del mes ('YYYY-MM') y lo que forma cada cifra. */
  position(workspaceId: Id, month: string): Promise<TaxPosition>;
  /** Los impuestos puestos a mano en cada categoría. */
  defaults(workspaceId: Id): Promise<OptionTaxes[]>;
  /** Qué impuestos se proponen al anotar con esa categoría en ese sentido. [] los quita. */
  setDefaults(input: OptionTaxes): Promise<Mutation<OptionTaxes>>;
  /**
   * Todas las ventas y compras con impuesto o comprobante: de contado, a crédito y facturadas. Por la fecha de cada una
   * (`from`, `to`) o por el mes en que se informa su comprobante (`reportMonth`), que es lo que piden los envíos.
   */
  documents(workspaceId: Id, range: TaxRange): Promise<TaxDocument[]>;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

export async function loadTaxes(tx: SqlExecutor, workspaceId: Id): Promise<Tax[]> {
  const rows = await tx.all<TaxRecord>(
    `SELECT ${selectColumns('taxes')} FROM taxes WHERE workspace_id = ? ORDER BY sort_order, deactivated_at IS NOT NULL, created_at, id`,
    [workspaceId],
  );
  return rows.map(toTax);
}

/** La opción de un campo con papel en un movimiento (alias t); si se fusionó, la que quedó. */
const usedOption = (role: 'category' | 'contact'): string =>
  `(SELECT COALESCE(o.merged_into_id, o.id) FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = '${role}'
     JOIN field_options o ON o.id = v.value_option_id WHERE v.transaction_id = t.id ORDER BY f.sort_order LIMIT 1)`;

/** La costumbre se aprende de los movimientos más recientes: en un libro grande, leerlos todos tardaría segundos. */
export const LEARNED_FROM = 20_000;
/** Hasta aquí (la categoría y la persona de un apunte) se va a los movimientos de cada una; con más preguntas se miran los recientes. */
const BY_OPTION_UP_TO = 2;

const RECENT = "FROM transactions WHERE workspace_id = :ws AND status = 'active' AND kind IN ('income', 'expense') ORDER BY date DESC, recorded_at DESC, id DESC";
/** Las opciones preguntadas y las que se fusionaron en ellas. */
const ASKED_OPTIONS = `SELECT id FROM field_options WHERE id IN (SELECT value FROM json_each(:asked)) OR merged_into_id IN (SELECT value FROM json_each(:asked))`;

/**
 * Lo que necesita `usualTaxes` (core/tax-defaults.ts), en una consulta; en un espacio sin impuestos, ninguna. Con
 * `hints` solo se trae lo que contesta a esas preguntas, y si son pocas se leen solo los movimientos de esa categoría
 * y esa persona, por su índice.
 * Pagar una deuda no enseña nada: el impuesto lo llevó la compra.
 */
export async function loadTaxDefaults(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, hints?: readonly TaxHint[]): Promise<TaxDefaults> {
  const asked = hints === undefined ? null : [...new Set(hints.flatMap((h) => [h.categoryOptionId, h.contactId].filter((id): id is Id => id != null)))];
  if (taxes.size === 0 || asked?.length === 0) return NO_TAX_DEFAULTS;
  const params = { ws: workspaceId, ...(asked === null ? {} : { asked: JSON.stringify(asked) }) };
  const recent = `(SELECT id, direction, date, recorded_at ${RECENT} LIMIT ${LEARNED_FROM}) t WHERE`;
  // Los de las opciones preguntadas, desde el más viejo de los que se miran; o los que se miran.
  const source =
    asked === null
      ? recent
      : asked.length <= BY_OPTION_UP_TO
        ? `(SELECT DISTINCT transaction_id AS id FROM transaction_field_values WHERE value_option_id IN (${ASKED_OPTIONS})) x CROSS JOIN transactions t ON t.id = x.id
           WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind IN ('income', 'expense')
             AND t.date || char(1) || t.recorded_at || char(1) || t.id >= COALESCE((SELECT date || char(1) || recorded_at || char(1) || id ${RECENT} LIMIT 1 OFFSET ${LEARNED_FROM - 1}), '')
             AND`
        : `${recent} EXISTS (SELECT 1 FROM transaction_field_values v WHERE v.transaction_id = t.id AND v.value_option_id IN (${ASKED_OPTIONS})) AND`;
  const rows = await tx.all<{ what: 'own' | 'last'; direction: Direction; category: Id | null; contact: Id | null; taxes: string }>(
    `WITH m AS (
       SELECT t.id, t.direction, ${usedOption('category')} AS category, ${usedOption('contact')} AS contact, t.date || t.recorded_at || t.id AS at
       FROM ${source} NOT EXISTS (SELECT 1 FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment')
     ), l AS (SELECT id, direction, category, contact, MAX(at) AS at FROM m
         WHERE ${asked === null ? 'COALESCE(category, contact) IS NOT NULL' : 'category IN (SELECT value FROM json_each(:asked)) OR contact IN (SELECT value FROM json_each(:asked))'}
         GROUP BY direction, category, contact)
     SELECT 'last' AS what, l.direction, l.category, l.contact, (SELECT json_group_array(x.tax_id) FROM transaction_taxes x WHERE x.transaction_id = l.id) AS taxes, l.at FROM l
     UNION ALL
     SELECT 'own', o.direction, o.option_id, NULL, json_group_array(o.tax_id), '' FROM taxes k JOIN option_taxes o ON o.tax_id = k.id WHERE k.workspace_id = :ws GROUP BY o.direction, o.option_id
     ORDER BY at DESC`,
    params,
  );
  const read = (what: 'own' | 'last') => rows.filter((r) => r.what === what).map((r) => ({ ...r, optionId: r.category!, taxIds: JSON.parse(r.taxes) as Id[] }));
  return taxDefaultsOf(taxes, read('own'), read('last'));
}

/** Una respuesta por pregunta. */
export async function defaultTaxes(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, hints: readonly TaxHint[]): Promise<TaxInput[][]> {
  const defaults = await loadTaxDefaults(tx, taxes, workspaceId, hints);
  return hints.map((h) => usualTaxes(defaults, h).map((taxId) => ({ taxId })));
}

type DocumentRow = {
  source: TaxDocument['source'];
  id: Id;
  number: number;
  account_id: Id | null;
  debt_id: Id | null;
  date: IsoDate;
  direction: Direction;
  description: string;
  total: number;
  category: Id | null;
  contact: string | null;
  voucher: string | null;
  reference: string | null;
  purchase_type: number | null;
  income_type: number | null;
  already_taxed: number;
  pays: Id | null;
  original: IsoDate | null;
  entry: Id | null;
  taxes: string;
};
type VoucherJson = Omit<TaxVoucher, 'links' | 'extra'> & { contact: Id | null; links: number; extra: string; original: IsoDate | null };

// La opción de un campo con papel en un movimiento, y la ficha del contacto siguiendo la fusión (un salto).
const roleOption = (role: 'category' | 'contact'): string =>
  `(SELECT v.value_option_id FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = '${role}' WHERE v.transaction_id = t.id ORDER BY f.sort_order LIMIT 1)`;
const contactJson = (option: string): string =>
  `(SELECT json_object('id', o.id, 'name', o.label, 'legalName', COALESCE(c.legal_name, ''), 'kind', c.tax_id_kind, 'value', c.tax_id)
    FROM field_options s JOIN field_options o ON o.id = COALESCE(s.merged_into_id, s.id) LEFT JOIN contacts c ON c.option_id = o.id WHERE s.id = ${option})`;

/** Lo escrito en el campo con papel de referencia; si hay varios, el que parece un NCF. Con comprobante enlazado, manda él. */
const REFERENCE = `(SELECT v.value_text FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = 'reference'
  WHERE v.transaction_id = t.id AND v.value_text IS NOT NULL AND NOT EXISTS (SELECT 1 FROM voucher_links l WHERE l.transaction_id = t.id) ORDER BY v.value_text GLOB '[BE][0-9]*' DESC, f.sort_order LIMIT 1)`;
/** El comprobante vigente de algo: el primero que se le enlazó. */
const voucherJson = (column: 'transaction_id' | 'debt_entry_id' | 'invoice_id', id: string): string =>
  `(SELECT json_object('id', v.id, 'number', v.number, 'docDate', v.doc_date, 'reportMonth', v.report_month, 'contact', v.contact_option_id,
      'modifies', v.modifies, 'purchaseType', v.purchase_type, 'incomeType', v.income_type, 'goodsMinor', v.goods_minor, 'servicesMinor', v.services_minor,
      'selectiveMinor', v.selective_minor, 'otherTaxesMinor', v.other_taxes_minor, 'tipMinor', v.tip_minor, 'vatToCostMinor', v.vat_to_cost_minor, 'extra', v.details, 'source', v.source, 'updatedAt', v.updated_at,
      'original', CASE WHEN v.modifies IS NOT NULL THEN (SELECT o.doc_date FROM vouchers o WHERE o.workspace_id = v.workspace_id AND o.number = v.modifies AND o.side = v.side AND o.voided_at IS NULL ORDER BY o.doc_date LIMIT 1) END,
      'links', (SELECT COUNT(*) FROM voucher_links x WHERE x.voucher_id = v.id))
    FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id WHERE l.${column} = ${id} AND v.voided_at IS NULL ORDER BY v.created_at, v.id LIMIT 1)`;

/** Los comprobantes que respaldan algo más de lo que hay en la lista. */
export function incompleteVouchers(documents: readonly TaxDocument[]): Id[] {
  const here = new Map<Id, number>();
  for (const { voucher } of documents) if (voucher?.id != null && voucher.links > 1) here.set(voucher.id, (here.get(voucher.id) ?? 0) + 1);
  return [...new Set(documents.flatMap(({ voucher }) => (voucher?.id != null && voucher.links > (here.get(voucher.id) ?? 1) ? [voucher.id] : [])))];
}

export async function loadTaxDocuments(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, range: TaxRange): Promise<TaxDocument[]> {
  const documents = await readDocuments(tx, taxes, workspaceId, range);
  // Con el papel a medias el reparto saldría otro en cada mes: se trae lo demás que respalda. Pocas veces hace falta.
  const partial = incompleteVouchers(documents.filter((d) => d.voucher !== null && d.voucher.vatToCostMinor > 0));
  const have = new Set(documents.map((d) => d.id));
  const others = partial.length === 0 ? [] : (await readDocuments(tx, taxes, workspaceId, { vouchers: partial })).filter((d) => !have.has(d.id));
  putCosts([...documents, ...others], taxes);
  return documents;
}

async function readDocuments(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, range: TaxRange): Promise<TaxDocument[]> {
  const month = 'reportMonth' in range ? range.reportMonth : 'month' in range ? range.month : null;
  if (month !== null && !isIsoDate(`${month}-01`)) throw new DomainError('invalid_date', { month });
  const ids = 'ids' in range ? JSON.stringify(range.ids) : 'vouchers' in range ? JSON.stringify(range.vouchers) : null;
  const { from, to } = month !== null ? monthRange(month) : 'from' in range ? range : { from: '', to: '' };
  // Por mes de informe entran además los de otra fecha que se informan en él; los de aquí que se informan en otro salen al final.
  const within = (date: string, id: string, column: 'transaction_id' | 'debt_entry_id' | 'invoice_id'): string =>
    'vouchers' in range
      ? `${id} IN (SELECT l.${column} FROM voucher_links l WHERE l.voucher_id IN (SELECT value FROM json_each(:ids)) AND l.${column} IS NOT NULL)`
    : ids !== null
      ? `${id} IN (SELECT value FROM json_each(:ids))`
      : month === null
      ? `${date} BETWEEN :from AND :to`
      : `(${date} BETWEEN :from AND :to OR ${id} IN (SELECT l.${column} FROM vouchers v JOIN voucher_links l ON l.voucher_id = v.id
           WHERE v.workspace_id = :ws AND v.report_month = :month AND v.voided_at IS NULL AND l.${column} IS NOT NULL))`;
  const rows = await tx.all<DocumentRow>(
    `SELECT d.source, d.id, d.number, d.account_id, d.debt_id, d.date, d.direction, d.description, d.total, d.category, d.voucher, d.reference,
       d.already_taxed, d.pays, d.original, d.entry, d.taxes, ${contactJson("COALESCE(json_extract(d.voucher, '$.contact'), d.contact_id)")} AS contact, of.purchase_type, of.income_type
     FROM (
       SELECT 'transaction' AS source, t.id, t.seq AS number, t.account_id, NULL AS debt_id, t.date, t.direction, t.description, t.amount_minor AS total,
         ${roleOption('category')} AS category, ${roleOption('contact')} AS contact_id, ${voucherJson('transaction_id', 't.id')} AS voucher, ${REFERENCE} AS reference,
         ${vatAlreadyCountedSql('t')} AS already_taxed,
         (SELECT e.debt_id FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment') AS pays, NULL AS original, NULL AS entry,
         ${taxesJsonSql('t.id')} AS taxes
       FROM transactions t
       WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind IN ('income', 'expense') AND ${within('t.date', 't.id', 'transaction_id')}
       UNION ALL
       SELECT i.kind, i.id, i.number, NULL, NULL, i.issue_date, 'in', COALESCE((SELECT l.description FROM invoice_lines l WHERE l.invoice_id = i.id ORDER BY l.ord LIMIT 1), ''),
         i.total_minor, i.category_option_id, i.contact_option_id, ${voucherJson('invoice_id', 'i.id')}, i.fiscal_number, 0, NULL, (SELECT o.issue_date FROM invoices o WHERE o.id = i.related_invoice_id), i.debt_entry_id,
         (SELECT json_group_array(json_array(y.tax_id, y.base, y.tax)) FROM (
            SELECT l.tax_id, SUM(l.total_minor - l.tax_minor) AS base, SUM(l.tax_minor) AS tax
            FROM invoice_lines l WHERE l.invoice_id = i.id AND l.tax_id IS NOT NULL GROUP BY l.tax_id) y)
       FROM invoices i WHERE i.workspace_id = :ws AND i.kind IN ('invoice', 'credit_note') AND i.status = 'issued' AND ${within('i.issue_date', 'i.id', 'invoice_id')}
       UNION ALL
       SELECT 'debt_entry', e.id, 0, NULL, e.debt_id, e.date, CASE b.side WHEN 'owe' THEN 'out' ELSE 'in' END, COALESCE(NULLIF(e.note, ''), b.name),
         e.amount_minor, e.category_option_id, b.contact_option_id, ${voucherJson('debt_entry_id', 'e.id')}, NULL, 0, NULL, NULL, e.id,
         (SELECT json_group_array(json_array(y.tax_id, y.base_minor, y.amount_minor)) FROM debt_entry_taxes y WHERE y.debt_entry_id = e.id)
       FROM debts b JOIN debt_entries e ON e.debt_id = b.id
       WHERE b.workspace_id = :ws AND e.kind = 'charge' AND e.transaction_id IS NULL AND e.voided_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.debt_entry_id = e.id) AND ${within('e.date', 'e.id', 'debt_entry_id')}
     ) d LEFT JOIN option_fiscal of ON of.option_id = d.category
     WHERE d.source IN ('invoice', 'credit_note') OR d.voucher IS NOT NULL OR d.reference IS NOT NULL OR d.taxes <> '[]'
     ORDER BY d.date, d.source, d.number, d.id`,
    { ws: workspaceId, ...(ids === null ? { from, to } : { ids }), ...(month === null ? {} : { month }) },
  );
  const documents = rows.map((r): TaxDocument => {
    const c = r.contact === null ? null : (JSON.parse(r.contact) as { id: Id; name: string; legalName: string; kind: TaxIdKind | null; value: string | null });
    const voucher = voucherOf(r);
    // El número dice que es una nota; en una factura ya lo dice su clase.
    const turned = r.source !== 'invoice' && r.source !== 'credit_note' && isCreditNote(voucher?.number ?? null);
    return {
      source: r.source,
      id: r.id,
      number: Number(r.number),
      accountId: r.account_id,
      debtId: r.debt_id,
      date: r.date,
      direction: turned ? (r.direction === 'in' ? 'out' : 'in') : r.direction,
      sign: r.source === 'credit_note' || turned ? -1 : 1,
      description: r.description,
      categoryOptionId: r.category,
      contact: c === null ? null : { id: c.id, name: c.name, legalName: c.legalName, taxId: c.kind === null || c.value === null ? null : { kind: c.kind, value: c.value } },
      voucher,
      alreadyTaxed: Number(r.already_taxed) === 1,
      paysDebtId: r.pays,
      originalDate: r.original ?? (r.voucher === null ? null : (JSON.parse(r.voucher) as VoucherJson).original),
      debtEntryId: r.entry,
      breakdown: readBreakdown(Number(r.total), parseTaxes(r.taxes), taxes),
      toCost: [],
    };
  });
  return 'reportMonth' in range ? documents.filter((d) => reportMonthOf(d) === month) : documents;
}

/** El mes en que se informa: el de su comprobante o, sin él, el de su fecha. */
export const reportMonthOf = (d: Pick<TaxDocument, 'voucher' | 'date'>): string => d.voucher?.reportMonth ?? d.date.slice(0, 7);

function voucherOf(r: DocumentRow): TaxVoucher | null {
  if (r.voucher !== null) {
    const { contact: _contact, original: _original, extra, ...v } = JSON.parse(r.voucher) as VoucherJson;
    return { ...v, extra: JSON.parse(extra) as VoucherExtra, purchaseType: v.purchaseType ?? r.purchase_type, incomeType: v.incomeType ?? r.income_type };
  }
  if (r.reference === null) return null;
  return {
    id: null, number: r.reference, docDate: r.date, reportMonth: r.date.slice(0, 7), modifies: null, purchaseType: r.purchase_type, incomeType: r.income_type,
    goodsMinor: 0, servicesMinor: 0, selectiveMinor: 0, otherTaxesMinor: 0, tipMinor: 0, vatToCostMinor: 0, extra: {}, source: 'typed', updatedAt: null, links: 1,
  };
}

/** Algo que lleva un comprobante recibido, para ver si ese número está en más de un sitio. */
export type VoucherUse = {
  source: 'transaction' | 'debt_entry';
  id: Id;
  number: string;
  /** Con el mismo comprobante enlazado no es una repetición: es una compra pagada en partes. */
  voucherId: Id | null;
  contact: Id | null;
  group: Id | null;
  /** La deuda que sube (cargo) o la que baja (abono): pagar una compra a crédito citando su NCF tampoco es repetirlo. */
  debtId: Id | null;
};

export async function loadUses(tx: SqlExecutor, workspaceId: Id, numbers: readonly string[]): Promise<VoucherUse[]> {
  if (numbers.length === 0) return [];
  const linked = (column: string): string =>
    `SELECT l.transaction_id, l.debt_entry_id, x.number, x.id AS voucher_id, x.contact_option_id FROM vouchers x JOIN voucher_links l ON l.voucher_id = x.id
     WHERE x.workspace_id = :ws AND x.side = 'received' AND x.voided_at IS NULL AND l.${column} IS NOT NULL AND x.number IN (SELECT value FROM json_each(:numbers))`;
  return tx.all<VoucherUse>(
    `SELECT 'transaction' AS source, t.id, u.number, u.voucher_id AS voucherId, COALESCE(u.contact_option_id, ${roleOption('contact')}) AS contact,
       (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = t.id) AS "group",
       (SELECT e.debt_id FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL) AS debtId
     FROM (${linked('transaction_id')}
           UNION ALL
           SELECT v.transaction_id, NULL, v.value_text, NULL, NULL FROM fields f JOIN transaction_field_values v ON v.field_id = f.id
           WHERE f.workspace_id = :ws AND f.role = 'reference' AND v.value_text IN (SELECT value FROM json_each(:numbers))
             AND NOT EXISTS (SELECT 1 FROM voucher_links l WHERE l.transaction_id = v.transaction_id)
          ) u CROSS JOIN transactions t ON t.id = u.transaction_id AND t.status = 'active' AND t.direction = 'out'
     UNION ALL
     SELECT 'debt_entry', e.id, u.number, u.voucher_id, COALESCE(u.contact_option_id, d.contact_option_id), NULL, e.debt_id
     FROM (${linked('debt_entry_id')}) u JOIN debt_entries e ON e.id = u.debt_entry_id AND e.voided_at IS NULL JOIN debts d ON d.id = e.debt_id`,
    { ws: workspaceId, numbers: JSON.stringify(numbers) },
  );
}

/** Los otros sitios donde está el comprobante de algo. El mismo número de otro proveedor es otro papel. */
export function repeatedUses(uses: readonly VoucherUse[]): (id: Id) => VoucherUse[] {
  const byId = new Map(uses.map((u) => [u.id, u]));
  const byNumber = new Map<string, VoucherUse[]>();
  for (const u of uses) {
    const same = byNumber.get(u.number);
    if (same === undefined) byNumber.set(u.number, [u]);
    else same.push(u);
  }
  return (id) => {
    const mine = byId.get(id);
    return mine === undefined ? [] : byNumber.get(mine.number)!.filter(
      (x) =>
        x.id !== mine.id &&
        (x.voucherId === null || x.voucherId !== mine.voucherId) &&
        (x.contact === null || mine.contact === null || x.contact === mine.contact) &&
        (x.group === null || x.group !== mine.group) &&
        (x.debtId === null || x.debtId !== mine.debtId),
    );
  };
}

/**
 * El aviso de una compra a crédito, como el de un gasto al contado: su comprobante ya está en un gasto, o en otra compra, de
 * la misma persona. El abono de esa libreta que lo cite no es otra compra; otro cargo suyo, sí.
 */
export async function creditVoucherWarning(tx: SqlExecutor, workspaceId: Id, debtId: Id, entryId: Id, number: string): Promise<Warning | null> {
  const uses = (await loadUses(tx, workspaceId, [number])).filter((u) => u.id === entryId || u.source === 'debt_entry' || u.debtId !== debtId);
  const others = repeatedUses(uses.map((u) => ({ ...u, debtId: null })))(entryId);
  const twin = others.find((u) => u.source === 'transaction');
  if (twin === undefined) return others.length === 0 ? null : { code: 'voucher_repeated', transactionId: null, seq: null };
  const row = await tx.get<{ seq: number }>('SELECT seq FROM transactions WHERE id = ?', [twin.id]);
  return { code: 'voucher_repeated', transactionId: twin.id, seq: Number(row!.seq) };
}

const signed = (d: Pick<TaxDocument, 'sign'>, amount: Minor): Minor => (d.sign === -1 && amount !== 0 ? -amount : amount);

const figureOf = (d: TaxDocument, tax: Tax): TaxFigure | null => {
  if (tax.kind === 'vat') return d.alreadyTaxed ? null : d.direction === 'in' ? 'charged' : 'advanced';
  const vat = isVatWithholding(tax);
  if (d.direction === 'in') return vat ? 'withheld' : 'isr_withheld';
  return vat ? 'vat_to_remit' : 'isr_to_remit';
};

/** Lo dudoso de una compra con ITBIS, sin mirar las demás. */
export function doubtsOf(d: Pick<TaxDocument, 'voucher' | 'contact'>): TaxDoubtCode[] {
  const out: TaxDoubtCode[] = [];
  const text = d.voucher?.number?.trim() ?? '';
  if (text === '') out.push('no_voucher');
  else {
    const parsed = parseVoucher(text);
    const type: VoucherType | null = parsed.ok ? parsed.value.type : null;
    if (type === null) out.push(looksLikeVoucher(text) ? 'voucher_invalid' : 'no_voucher');
    else if (type.credit === 'no') out.push('no_credit');
    else if (type.credit === 'depends') out.push('credit_unclear');
  }
  if (d.contact?.taxId == null) out.push('no_tax_id');
  return out;
}

/** Reparte lo que va al costo de cada comprobante entre todo lo que respalda, en el mismo orden que los libros (books/vat-shifts.ts). */
function putCosts(documents: readonly TaxDocument[], taxes: ReadonlyMap<Id, Tax>): void {
  const groups = new Map<Id, TaxDocument[]>();
  for (const d of documents) {
    if (d.direction !== 'out' || d.alreadyTaxed || d.voucher?.id == null || d.voucher.vatToCostMinor === 0) continue;
    groups.set(d.voucher.id, [...(groups.get(d.voucher.id) ?? []), d]);
  }
  for (const list of groups.values()) {
    const lines = list
      .toSorted((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1))
      .flatMap((d) => d.breakdown.lines.filter((x) => taxes.get(x.taxId)?.kind === 'vat').toSorted((a, b) => (a.taxId < b.taxId ? -1 : 1)).map((x) => ({ d, x })));
    shareCost(list[0]!.voucher!.vatToCostMinor, lines.map(({ x }) => x.amountMinor)).forEach((amountMinor, i) => {
      if (amountMinor !== 0) lines[i]!.d.toCost.push({ taxId: lines[i]!.x.taxId, amountMinor });
    });
  }
}

/**
 * Las cifras del mes a partir de los documentos. Pura: la misma cuenta para la pantalla, el cierre y los envíos. Con
 * `month`, el ITBIS es de lo que se informa en él y lo retenido, de lo que se pagó en él.
 */
export function positionOf(all: readonly TaxDocument[], taxes: ReadonlyMap<Id, Tax>, uses: readonly VoucherUse[], month?: string): Omit<TaxPosition, 'month' | 'from' | 'to'> {
  const documents = month === undefined ? all : all.filter((d) => reportMonthOf(d) === month);
  const lines: TaxPositionLine[] = [];
  const excluded: TaxPosition['excluded'] = [];
  for (const document of all) {
    const reported = month === undefined || reportMonthOf(document) === month;
    const paid = month === undefined || document.date.startsWith(month);
    const late = document.sign === -1 && document.direction === 'in' && isLateNote(document.originalDate, document.voucher?.docDate ?? document.date);
    for (const x of document.breakdown.lines) {
      const tax = taxes.get(x.taxId);
      const figure = tax === undefined ? null : figureOf(document, tax);
      if (figure === null || !(tax!.kind === 'vat' ? reported : paid)) continue;
      const out = figure === 'charged' ? (late ? x.amountMinor : 0) : figure === 'advanced' ? (document.toCost.find((c) => c.taxId === x.taxId)?.amountMinor ?? 0) : 0;
      if (out !== 0) excluded.push({ reason: late ? 'late_note' : 'to_cost', amountMinor: signed(document, out), document });
      lines.push({ figure, taxId: x.taxId, baseMinor: signed(document, x.baseMinor), amountMinor: signed(document, x.amountMinor - out), document });
    }
  }
  const sum = (figure: TaxFigure): Minor => lines.reduce((s, l) => (l.figure === figure ? Money.add(s, l.amountMinor) : s), 0);

  const doubts: TaxDoubt[] = [];
  let doubtfulMinor = 0;
  const repeated = repeatedUses(uses);
  const advanced = new Map<TaxDocument, Minor>();
  for (const l of lines) if (l.figure === 'advanced') advanced.set(l.document, Money.add(advanced.get(l.document) ?? 0, l.amountMinor));
  for (const document of documents) {
    const amountMinor = advanced.get(document) ?? 0;
    if (amountMinor === 0) continue;
    const others = repeated(document.id);
    const codes = [...doubtsOf(document), ...(others.length > 0 ? (['voucher_repeated'] as const) : [])];
    for (const code of codes) doubts.push({ code, document, amountMinor, otherIds: code === 'voucher_repeated' ? others.map((o) => o.id) : [] });
    if (codes.length > 0) doubtfulMinor = Money.add(doubtfulMinor, amountMinor);
  }

  // La base es lo que se vendió o compró sin ITBIS, no la suma de las bases: dos impuestos sobre lo mismo no la doblan.
  const baseOf = (direction: Direction): Minor =>
    documents.reduce(
      (s, d) => (d.direction === direction && !d.alreadyTaxed && d.breakdown.lines.some((l) => taxes.get(l.taxId)?.kind === 'vat') ? Money.add(s, signed(d, d.breakdown.baseMinor)) : s),
      0,
    );
  const chargedMinor = sum('charged');
  const advancedMinor = sum('advanced');
  const withheldMinor = sum('withheld');
  return {
    chargedMinor,
    advancedMinor,
    withheldMinor,
    payableMinor: Money.sub(Money.sub(chargedMinor, advancedMinor), withheldMinor),
    salesBaseMinor: baseOf('in'),
    purchasesBaseMinor: baseOf('out'),
    isrWithheldMinor: sum('isr_withheld'),
    toRemit: { vatMinor: sum('vat_to_remit'), isrMinor: sum('isr_to_remit') },
    lines,
    excluded,
    doubts,
    doubtfulMinor,
  };
}

/** `taxes.position` dentro de una transacción ajena (cierres, libros). */
export async function taxPosition(tx: SqlExecutor, workspaceId: Id, month: string): Promise<TaxPosition> {
  if (!isIsoDate(`${month}-01`)) throw new DomainError('invalid_date', { month });
  const range = monthRange(month);
  const taxes = new Map((await loadTaxes(tx, workspaceId)).map((x) => [x.id, x]));
  const documents = taxes.size === 0 ? [] : await loadTaxDocuments(tx, taxes, workspaceId, range);
  return { month, ...range, ...positionOf(documents, taxes, await loadUses(tx, workspaceId, receivedNumbers(documents))) };
}
/** Los números de comprobante de lo que se compró, para `loadUses`. */
export const receivedNumbers = (documents: readonly TaxDocument[]): string[] =>
  documents.flatMap((d) => (d.direction === 'out' && d.voucher?.number != null && looksLikeVoucher(d.voucher.number) ? [d.voucher.number] : []));

// ── Escritura ────────────────────────────────────────────────────────────────────────

function cleanTaxName(name: unknown): string {
  const text = typeof name === 'string' ? name.trim() : '';
  if (text === '') throw new DomainError('name_required', { field: 'name' });
  assertMaxLength(text, MAX_LABEL_LENGTH, 'label');
  return text;
}
function assertRate(rateBp: unknown): asserts rateBp is number {
  if (!Number.isInteger(rateBp) || (rateBp as number) < 0 || (rateBp as number) > 10_000) throw new DomainError('invalid_amount', { field: 'rateBp', amount: rateBp });
}
const snapshotOf = (r: TaxRecord) => ({ key: r.key, name: r.name, kind: r.kind, rateBp: r.rate_bp, appliesTo: r.applies_to, from: r.valid_from, to: r.valid_to });

export function createTaxesService(deps: CoreDeps): TaxesService {
  const requireTax = async (tx: SqlExecutor, id: Id): Promise<TaxRecord> => {
    const r = await tx.get<TaxRecord>(`SELECT ${selectColumns('taxes')} FROM taxes WHERE id = ?`, [id]);
    if (!r) throw new DomainError('not_found', { entity: 'tax', id });
    return r;
  };
  const workspaceOf = async (id: Id): Promise<Id> => (await requireTax(deps.driver, id)).workspace_id;

  const record = (ctx: UowCtx, workspaceId: Id, entityId: Id | null, entry: Pick<AuditRecordInput, 'action' | 'message' | 'params' | 'changes'>) =>
    ctx.audit.record(ctx.tx, { workspaceId, entityType: 'tax', entityId, accountId: null, batchId: null, ...entry });

  async function insert(ctx: UowCtx, rows: TaxRecord[]): Promise<void> {
    await ctx.tx.runMany(insertSql('taxes'), rows.map((r) => recordValues('taxes', r)));
    ctx.touch('taxes');
  }

  /** Una clave libre: las retenciones sobre el ITBIS la necesitan, porque es lo que dice sobre qué se calculan. */
  const keyFor = (existing: readonly Tax[], over: 'base' | 'vat', rateBp: number): string | null => {
    if (over === 'base') return null;
    const base = `${VAT_WITHHOLDING_PREFIX}_${rateBp / 100}`;
    const taken = new Set(existing.map((t) => t.key));
    for (let n = 1; ; n += 1) {
      const key = n === 1 ? base : `${base}_${n}`;
      if (!taken.has(key)) return key;
    }
  };

  async function setActive(id: Id, active: boolean): Promise<Mutation<Tax>> {
    return mutate(deps, await workspaceOf(id), active ? 'taxes.reactivate' : 'taxes.deactivate', async (ctx) => {
      const r = await requireTax(ctx.tx, id);
      if ((r.deactivated_at === null) === active) return toTax(r);
      const now = ctx.clock.now().toISOString();
      const next: TaxRecord = { ...r, deactivated_at: active ? null : now, updated_at: now };
      await ctx.tx.run('UPDATE taxes SET deactivated_at = ?, updated_at = ? WHERE id = ?', [next.deactivated_at, now, id]);
      ctx.touch('taxes');
      await record(ctx, r.workspace_id, id, {
        action: 'config',
        message: active ? 'audit.tax.reactivate' : 'audit.tax.deactivate',
        params: { name: r.name },
        changes: [{ entityId: id, path: 'deactivated_at', old: r.deactivated_at, new: next.deactivated_at }],
      });
      return toTax(next);
    });
  }

  return {
    async list(workspaceId, opts = {}) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const all = await loadTaxes(tx, workspaceId);
        const date = opts.date ?? deps.clock.today();
        return opts.includeInactive === true ? all : all.filter((t) => inForce(t, date));
      });
    },

    async enable(workspaceId) {
      return mutate(deps, workspaceId, 'taxes.enable', async (ctx) => {
        const ws = await requireWorkspace(ctx.tx, workspaceId);
        if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        const existing = await loadTaxes(ctx.tx, workspaceId);
        const have = new Set(existing.map((t) => t.key));
        const now = ctx.clock.now().toISOString();
        const rows = DOMINICAN_TAX_SET.filter((t) => !have.has(t.key)).map(
          (t): TaxRecord => ({
            id: ctx.ids.next(),
            workspace_id: workspaceId,
            key: t.key,
            name: t.name,
            kind: t.kind,
            rate_bp: t.rateBp,
            applies_to: t.appliesTo,
            sort_order: t.slot,
            deactivated_at: null,
            created_at: now,
            updated_at: now,
            valid_from: t.from,
            valid_to: t.to,
          }),
        );
        if (rows.length > 0) {
          await insert(ctx, rows);
          await record(ctx, workspaceId, null, {
            action: 'config',
            message: 'audit.tax.enable',
            params: { count: rows.length },
            changes: rows.map((r) => ({ entityId: r.id, path: '*', new: snapshotOf(r) })),
          });
        }
        return (await loadTaxes(ctx.tx, workspaceId)).filter((t) => inForce(t, ctx.clock.today()));
      });
    },

    async create(input) {
      const name = cleanTaxName(input.name);
      assertRate(input.rateBp);
      const over = input.over ?? 'base';
      if ((input.kind !== 'vat' && input.kind !== 'withholding') || (over === 'vat' && input.kind === 'vat')) throw new RangeError(`impuesto inválido: ${String(input.kind)}`);
      return mutate(deps, input.workspaceId, 'taxes.create', async (ctx) => {
        await requireWorkspace(ctx.tx, input.workspaceId);
        const existing = await loadTaxes(ctx.tx, input.workspaceId);
        const now = ctx.clock.now().toISOString();
        const row: TaxRecord = {
          id: ctx.ids.next(),
          workspace_id: input.workspaceId,
          key: keyFor(existing, over, input.rateBp),
          name,
          kind: input.kind,
          rate_bp: input.rateBp,
          applies_to: input.appliesTo ?? 'both',
          // Detrás de todo, también de los sitios del juego que aún no se haya creado.
          sort_order: Math.max(...existing.map((t) => t.sortOrder), ...DOMINICAN_TAX_SET.map((t) => t.slot)) + 1,
          deactivated_at: null,
          created_at: now,
          updated_at: now,
          valid_from: null,
          valid_to: null,
        };
        await insert(ctx, [row]);
        await record(ctx, input.workspaceId, row.id, { action: 'create', message: 'audit.tax.create', params: { name }, changes: [{ entityId: row.id, path: '*', new: snapshotOf(row) }] });
        return toTax(row);
      });
    },

    async update(id, patch) {
      return mutate(deps, await workspaceOf(id), 'taxes.update', async (ctx) => {
        const r = await requireTax(ctx.tx, id);
        const next: TaxRecord = {
          ...r,
          name: patch.name === undefined ? r.name : cleanTaxName(patch.name),
          applies_to: patch.appliesTo ?? r.applies_to,
          updated_at: ctx.clock.now().toISOString(),
        };
        const changes = [
          { path: 'name', old: r.name, new: next.name },
          { path: 'applies_to', old: r.applies_to, new: next.applies_to },
        ].filter((c) => c.old !== c.new);
        if (changes.length === 0) return toTax(r);
        await ctx.tx.run('UPDATE taxes SET name = ?, applies_to = ?, updated_at = ? WHERE id = ?', [next.name, next.applies_to, next.updated_at, id]);
        ctx.touch('taxes');
        await record(ctx, r.workspace_id, id, { action: 'edit', message: 'audit.tax.edit', params: { name: next.name }, changes: changes.map((c) => ({ entityId: id, ...c })) });
        return toTax(next);
      });
    },

    async changeRate(id, input) {
      assertRate(input.rateBp);
      return mutate(deps, await workspaceOf(id), 'taxes.changeRate', async (ctx) => {
        const r = await requireTax(ctx.tx, id);
        const from = input.from ?? ctx.clock.today();
        if (!isIsoDate(from) || (r.valid_from !== null && from <= r.valid_from)) throw new DomainError('invalid_date', { date: from });
        if (r.deactivated_at !== null || r.valid_to !== null) throw taxInactive(id); // ya tiene quien la sustituye
        const existing = await loadTaxes(ctx.tx, r.workspace_id);
        const now = ctx.clock.now().toISOString();
        const current: TaxRecord = {
          ...r,
          id: ctx.ids.next(),
          key: keyFor(existing, isVatWithholding(toTax(r)) ? 'vat' : 'base', input.rateBp),
          name: input.name === undefined ? renamed(r.name, r.rate_bp, input.rateBp) : cleanTaxName(input.name),
          rate_bp: input.rateBp,
          created_at: now,
          updated_at: now,
          valid_from: from,
        };
        const to = addDays(from, -1);
        await ctx.tx.run('UPDATE taxes SET valid_to = ?, updated_at = ? WHERE id = ?', [to, now, id]);
        await insert(ctx, [current]);
        await record(ctx, r.workspace_id, current.id, {
          action: 'edit',
          message: 'audit.tax.rate',
          params: { name: current.name, oldName: r.name, from },
          changes: [
            { entityId: id, path: 'valid_to', old: null, new: to },
            { entityId: current.id, path: '*', new: snapshotOf(current) },
          ],
        });
        return { previous: toTax({ ...r, valid_to: to }), current: toTax(current) };
      });
    },

    deactivate: (id) => setActive(id, false),
    reactivate: (id) => setActive(id, true),

    async suggest(workspaceId, hints) {
      return readTx(deps, async (tx) => defaultTaxes(tx, new Map((await loadTaxes(tx, workspaceId)).map((t) => [t.id, t])), workspaceId, hints));
    },

    async defaults(workspaceId) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const rows = await tx.all<{ option_id: Id; direction: Direction; ids: string }>(
          `SELECT o.option_id, o.direction, json_group_array(o.tax_id) AS ids FROM option_taxes o JOIN taxes t ON t.id = o.tax_id
           WHERE t.workspace_id = ? GROUP BY o.option_id, o.direction ORDER BY o.option_id, o.direction`,
          [workspaceId],
        );
        return rows.map((r) => ({ optionId: r.option_id, direction: r.direction, taxIds: JSON.parse(r.ids) as Id[] }));
      });
    },

    async setDefaults({ optionId, direction, taxIds }) {
      const option = await deps.driver.get<{ workspace_id: string; label: string; role: string | null }>(
        'SELECT f.workspace_id, f.role, o.label FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = ?',
        [optionId],
      );
      if (!option || option.role !== 'category') throw new DomainError('not_found', { entity: 'category', id: optionId });
      const next = [...new Set(taxIds)].sort();
      return mutate(deps, option.workspace_id, 'taxes.setDefaults', async (ctx) => {
        const rules = new Map((await loadTaxes(ctx.tx, option.workspace_id)).map((t) => [t.id, t]));
        for (const taxId of next) {
          const tax = rules.get(taxId);
          if (tax === undefined) throw new DomainError('not_found', { entity: 'tax', id: taxId });
          if (tax.appliesTo !== 'both' && tax.appliesTo !== direction) throw taxRejected('direction', { taxId });
        }
        const old = (await ctx.tx.all<{ tax_id: string }>('SELECT tax_id FROM option_taxes WHERE option_id = ? AND direction = ? ORDER BY tax_id', [optionId, direction])).map((r) => r.tax_id);
        const value = { optionId, direction, taxIds: next };
        if (old.join() === next.join()) return value;
        await ctx.tx.run('DELETE FROM option_taxes WHERE option_id = ? AND direction = ?', [optionId, direction]);
        if (next.length > 0) await ctx.tx.runMany(insertSql('option_taxes'), next.map((taxId) => recordValues('option_taxes', { option_id: optionId, direction, tax_id: taxId })));
        ctx.touch('option_taxes');
        await record(ctx, option.workspace_id, optionId, {
          action: 'config',
          message: next.length === 0 ? 'audit.tax.clear_default' : 'audit.tax.set_default',
          params: { label: option.label },
          changes: [{ entityId: optionId, path: `taxes:${direction}`, old, new: next }],
        });
        return value;
      });
    },

    async position(workspaceId, month) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return taxPosition(tx, workspaceId, month);
      });
    },

    async documents(workspaceId, range) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return loadTaxDocuments(tx, new Map((await loadTaxes(tx, workspaceId)).map((t) => [t.id, t])), workspaceId, range);
      });
    },
  };
}

const taxInactive = (taxId: Id) => new DomainError('tax_not_applicable', { reason: 'inactive', taxId });

/** «Retención de ISR 15 %» → «Retención de ISR 20 %» cuando el nombre dice la tasa; si no, se queda igual. */
function renamed(name: string, oldBp: number, newBp: number): string {
  const text = (bp: number) => String(bp / 100);
  return name.replace(new RegExp(`(^|\\D)${text(oldBp).replace('.', '[.,]')}(\\s*%)`), (_m, before: string, after: string) => `${before}${text(newBp)}${after}`);
}

