// Impuestos de un espacio (ARCHITECTURE.md 3.14): qué tasas hay, cuál se propone y cuánto ITBIS va del mes.
//
// - Los impuestos se activan por espacio: sin filas en `taxes` nada de esto se ve ni cuesta un viaje.
// - Una tasa no se edita: cambiarla crea otra fila y le pone fin a la anterior. Lo ya anotado no se mueve, y un
//   movimiento de antes se puede anotar con la tasa de su día.
// - `position` es la ÚNICA cifra de ITBIS del mes. La factura cuenta en su fecha de emisión; la compra o venta a
//   crédito, el día en que se hizo; lo demás, en la fecha del movimiento. Abonar algo que ya contó su ITBIS no lo cuenta
//   otra vez (aunque el movimiento lo traiga para calcular una retención), pero sí lo que se retuvo.
import { addDays, isIsoDate, monthRange } from '../dates';
import { DomainError } from '../errors';
import { parseVoucher, looksLikeVoucher, type VoucherType } from '../fiscal/voucher';
import { DOMINICAN_TAX_SET } from '../fiscal/tax-set';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, parseTaxes, recordValues, selectColumns, taxesJsonSql, toTax, type TaxRecord } from '../sql/rows';
import { inForce, isVatWithholding, readBreakdown, taxInForce, taxRejected, VAT_WITHHOLDING_PREFIX, type TaxBreakdown, type TaxInput } from '../tax-math';
import type { AppliesTo, Direction, Id, IsoDate, Minor, Mutation, Tax, TaxIdKind, TaxKind } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { assertMaxLength, MAX_LABEL_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

export interface TaxHint {
  direction: Direction;
  date: IsoDate;
  categoryOptionId?: Id | null;
  contactId?: Id | null;
}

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
  direction: Direction;
  /** −1 en una nota de crédito: resta de lo que suma una venta. `breakdown` va siempre en positivo. */
  sign: 1 | -1;
  description: string;
  categoryOptionId: Id | null;
  contact: { id: Id; name: string; legalName: string; taxId: { kind: TaxIdKind; value: string } | null } | null;
  voucher: TaxVoucher | null;
  /** El movimiento abona una venta o compra a crédito cuyo ITBIS ya se contó el día en que se hizo. */
  alreadyTaxed: boolean;
  breakdown: TaxBreakdown;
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
  /** Cuánto del ITBIS adelantado tiene alguna duda (cada compra, una vez). Sigue sumado en `advancedMinor`. */
  doubtfulMinor: Minor;
}

export type TaxRange = { from: IsoDate; to: IsoDate } | { reportMonth: string };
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

/**
 * La ÚNICA lectura de «qué impuestos le tocan a esto». Por orden:
 *   1. los del último movimiento con esa categoría y ese contacto, si llevaba alguno (a esta persona se le retiene);
 *   2. los que la categoría tiene puestos para ese sentido (`option_taxes`);
 *   3. la costumbre: los del último movimiento con esa categoría o, sin categoría, con ese contacto.
 * Cada uno con la tasa que vale en su fecha.
 */
export async function defaultTaxes(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, hints: readonly TaxHint[]): Promise<TaxInput[][]> {
  if (taxes.size === 0 || hints.length === 0) return hints.map(() => []);
  const rows = await tx.all<{ i: number; own: string; same_contact: number | null; taxes: string | null }>(
    `SELECT CAST(j.key AS INTEGER) AS i,
       (SELECT json_group_array(o.tax_id) FROM option_taxes o
        WHERE o.option_id = json_extract(j.value, '$.category') AND o.direction = json_extract(j.value, '$.direction')) AS own,
       json_extract(j.value, '$.contact') IS NOT NULL AND EXISTS (SELECT 1 FROM transaction_field_values c WHERE c.transaction_id = l.id
         AND c.value_option_id = json_extract(j.value, '$.contact')) AS same_contact,
       CASE WHEN l.id IS NOT NULL THEN ${taxesJsonSql('l.id')} END AS taxes
     FROM json_each(:hints) j LEFT JOIN transactions l ON l.id = (SELECT t.id
        FROM transaction_field_values v JOIN transactions t ON t.id = v.transaction_id
        WHERE v.value_option_id = COALESCE(json_extract(j.value, '$.category'), json_extract(j.value, '$.contact'))
          AND t.workspace_id = :ws AND t.status = 'active' AND t.kind IN ('income', 'expense')
          AND t.direction = json_extract(j.value, '$.direction')
          AND NOT EXISTS (SELECT 1 FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment')
        ORDER BY EXISTS (SELECT 1 FROM transaction_field_values c
                         WHERE c.transaction_id = t.id AND c.value_option_id = json_extract(j.value, '$.contact')) DESC,
          t.date DESC, t.recorded_at DESC, t.id DESC
        LIMIT 1)
     ORDER BY i`,
    { ws: workspaceId, hints: JSON.stringify(hints.map((h) => ({ category: h.categoryOptionId ?? null, contact: h.contactId ?? null, direction: h.direction }))) },
  );
  return hints.map((h, i) => {
    const last = parseTaxes(rows[i]?.taxes).map((x) => x.taxId);
    const own = JSON.parse(rows[i]?.own ?? '[]') as Id[];
    const personal = Number(rows[i]?.same_contact ?? 0) === 1 && last.length > 0;
    const ids = (own.length === 0 || personal ? last : own).flatMap((taxId) => {
      const now = taxInForce(taxes, taxId, h.date);
      return now === null ? [] : [now];
    });
    return [...new Set(ids)].map((taxId) => ({ taxId }));
  });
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
  taxes: string;
};
type VoucherJson = Omit<TaxVoucher, 'links'> & { contact: Id | null; links: number };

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
      'selectiveMinor', v.selective_minor, 'otherTaxesMinor', v.other_taxes_minor, 'tipMinor', v.tip_minor, 'vatToCostMinor', v.vat_to_cost_minor,
      'links', (SELECT COUNT(*) FROM voucher_links x WHERE x.voucher_id = v.id))
    FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id WHERE l.${column} = ${id} AND v.voided_at IS NULL ORDER BY v.created_at, v.id LIMIT 1)`;

export async function loadTaxDocuments(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, range: TaxRange): Promise<TaxDocument[]> {
  const month = 'reportMonth' in range ? range.reportMonth : null;
  if (month !== null && !isIsoDate(`${month}-01`)) throw new DomainError('invalid_date', { month });
  const { from, to } = 'reportMonth' in range ? monthRange(range.reportMonth) : range;
  // Por mes de informe entran además los de otra fecha que se informan en él; los de aquí que se informan en otro salen al final.
  const within = (date: string, id: string, column: 'transaction_id' | 'debt_entry_id' | 'invoice_id'): string =>
    month === null
      ? `${date} BETWEEN :from AND :to`
      : `(${date} BETWEEN :from AND :to OR ${id} IN (SELECT l.${column} FROM vouchers v JOIN voucher_links l ON l.voucher_id = v.id
           WHERE v.workspace_id = :ws AND v.report_month = :month AND v.voided_at IS NULL AND l.${column} IS NOT NULL))`;
  const rows = await tx.all<DocumentRow>(
    `SELECT d.source, d.id, d.number, d.account_id, d.debt_id, d.date, d.direction, d.description, d.total, d.category, d.voucher, d.reference,
       d.already_taxed, d.taxes, ${contactJson("COALESCE(json_extract(d.voucher, '$.contact'), d.contact_id)")} AS contact, of.purchase_type, of.income_type
     FROM (
       SELECT 'transaction' AS source, t.id, t.seq AS number, t.account_id, NULL AS debt_id, t.date, t.direction, t.description, t.amount_minor AS total,
         ${roleOption('category')} AS category, ${roleOption('contact')} AS contact_id, ${voucherJson('transaction_id', 't.id')} AS voucher, ${REFERENCE} AS reference,
         EXISTS (SELECT 1 FROM debt_entries e JOIN debt_entries c ON c.debt_id = e.debt_id AND c.kind = 'charge' AND c.voided_at IS NULL
                 WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment'
                   AND (EXISTS (SELECT 1 FROM debt_entry_taxes y JOIN taxes k ON k.id = y.tax_id AND k.kind = 'vat' WHERE y.debt_entry_id = c.id)
                     OR EXISTS (SELECT 1 FROM invoice_lines n JOIN invoices i ON i.id = n.invoice_id WHERE i.debt_entry_id = c.id AND n.tax_id IS NOT NULL))) AS already_taxed,
         ${taxesJsonSql('t.id')} AS taxes
       FROM transactions t
       WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind IN ('income', 'expense') AND ${within('t.date', 't.id', 'transaction_id')}
       UNION ALL
       SELECT i.kind, i.id, i.number, NULL, NULL, i.issue_date, 'in', COALESCE((SELECT l.description FROM invoice_lines l WHERE l.invoice_id = i.id ORDER BY l.ord LIMIT 1), ''),
         i.total_minor, i.category_option_id, i.contact_option_id, ${voucherJson('invoice_id', 'i.id')}, i.fiscal_number, 0,
         (SELECT json_group_array(json_array(y.tax_id, y.base, y.tax)) FROM (
            SELECT l.tax_id, SUM(l.total_minor - l.tax_minor) AS base, SUM(l.tax_minor) AS tax
            FROM invoice_lines l WHERE l.invoice_id = i.id AND l.tax_id IS NOT NULL GROUP BY l.tax_id) y)
       FROM invoices i WHERE i.workspace_id = :ws AND i.kind IN ('invoice', 'credit_note') AND i.status = 'issued' AND ${within('i.issue_date', 'i.id', 'invoice_id')}
       UNION ALL
       SELECT 'debt_entry', e.id, 0, NULL, e.debt_id, e.date, CASE b.side WHEN 'owe' THEN 'out' ELSE 'in' END, COALESCE(NULLIF(e.note, ''), b.name),
         e.amount_minor, e.category_option_id, b.contact_option_id, ${voucherJson('debt_entry_id', 'e.id')}, NULL, 0,
         (SELECT json_group_array(json_array(y.tax_id, y.base_minor, y.amount_minor)) FROM debt_entry_taxes y WHERE y.debt_entry_id = e.id)
       FROM debts b JOIN debt_entries e ON e.debt_id = b.id
       WHERE b.workspace_id = :ws AND e.kind = 'charge' AND e.transaction_id IS NULL AND e.voided_at IS NULL
         AND NOT EXISTS (SELECT 1 FROM invoices i WHERE i.debt_entry_id = e.id) AND ${within('e.date', 'e.id', 'debt_entry_id')}
     ) d LEFT JOIN option_fiscal of ON of.option_id = d.category
     WHERE d.source IN ('invoice', 'credit_note') OR d.voucher IS NOT NULL OR d.reference IS NOT NULL OR d.taxes <> '[]'
     ORDER BY d.date, d.source, d.number, d.id`,
    { ws: workspaceId, from, to, ...(month === null ? {} : { month }) },
  );
  const documents = rows.map((r): TaxDocument => {
    const c = r.contact === null ? null : (JSON.parse(r.contact) as { id: Id; name: string; legalName: string; kind: TaxIdKind | null; value: string | null });
    return {
      source: r.source,
      id: r.id,
      number: Number(r.number),
      accountId: r.account_id,
      debtId: r.debt_id,
      date: r.date,
      direction: r.direction,
      sign: r.source === 'credit_note' ? -1 : 1,
      description: r.description,
      categoryOptionId: r.category,
      contact: c === null ? null : { id: c.id, name: c.name, legalName: c.legalName, taxId: c.kind === null || c.value === null ? null : { kind: c.kind, value: c.value } },
      voucher: voucherOf(r),
      alreadyTaxed: Number(r.already_taxed) === 1,
      breakdown: readBreakdown(Number(r.total), parseTaxes(r.taxes), taxes),
    };
  });
  return month === null ? documents : documents.filter((d) => (d.voucher?.reportMonth ?? d.date.slice(0, 7)) === month);
}

function voucherOf(r: DocumentRow): TaxVoucher | null {
  if (r.voucher !== null) {
    const { contact: _contact, ...v } = JSON.parse(r.voucher) as VoucherJson;
    return { ...v, purchaseType: v.purchaseType ?? r.purchase_type, incomeType: v.incomeType ?? r.income_type };
  }
  if (r.reference === null) return null;
  return {
    id: null, number: r.reference, docDate: r.date, reportMonth: r.date.slice(0, 7), modifies: null, purchaseType: r.purchase_type, incomeType: r.income_type,
    goodsMinor: 0, servicesMinor: 0, selectiveMinor: 0, otherTaxesMinor: 0, tipMinor: 0, vatToCostMinor: 0, links: 1,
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

async function loadUses(tx: SqlExecutor, workspaceId: Id, numbers: readonly string[]): Promise<VoucherUse[]> {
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
          ) u JOIN transactions t ON t.id = u.transaction_id AND t.status = 'active' AND t.direction = 'out'
     UNION ALL
     SELECT 'debt_entry', e.id, u.number, u.voucher_id, COALESCE(u.contact_option_id, d.contact_option_id), NULL, e.debt_id
     FROM (${linked('debt_entry_id')}) u JOIN debt_entries e ON e.id = u.debt_entry_id AND e.voided_at IS NULL JOIN debts d ON d.id = e.debt_id`,
    { ws: workspaceId, numbers: JSON.stringify(numbers) },
  );
}

/** Los otros sitios donde está el comprobante de `mine`. El mismo número de otro proveedor es otro papel. */
export const repeatedUses = (mine: VoucherUse, uses: readonly VoucherUse[]): VoucherUse[] =>
  uses.filter(
    (x) =>
      x.id !== mine.id &&
      x.number === mine.number &&
      (x.voucherId === null || x.voucherId !== mine.voucherId) &&
      (x.contact === null || mine.contact === null || x.contact === mine.contact) &&
      (x.group === null || x.group !== mine.group) &&
      (x.debtId === null || x.debtId !== mine.debtId),
  );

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

/** Las cifras del mes a partir de los documentos. Pura: la misma cuenta para la pantalla, el cierre y los envíos. */
export function positionOf(documents: readonly TaxDocument[], taxes: ReadonlyMap<Id, Tax>, uses: readonly VoucherUse[]): Omit<TaxPosition, 'month' | 'from' | 'to'> {
  const lines: TaxPositionLine[] = [];
  for (const document of documents) {
    for (const x of document.breakdown.lines) {
      const tax = taxes.get(x.taxId);
      const figure = tax === undefined ? null : figureOf(document, tax);
      if (figure !== null) lines.push({ figure, taxId: x.taxId, baseMinor: signed(document, x.baseMinor), amountMinor: signed(document, x.amountMinor), document });
    }
  }
  const sum = (figure: TaxFigure): Minor => lines.reduce((s, l) => (l.figure === figure ? Money.add(s, l.amountMinor) : s), 0);

  const doubts: TaxDoubt[] = [];
  let doubtfulMinor = 0;
  const byId = new Map(uses.map((u) => [u.id, u]));
  for (const document of documents) {
    if (document.direction !== 'out') continue;
    const amountMinor = lines.reduce((s, l) => (l.document === document && l.figure === 'advanced' ? Money.add(s, l.amountMinor) : s), 0);
    if (amountMinor === 0) continue;
    const mine = byId.get(document.id);
    const others = mine === undefined ? [] : repeatedUses(mine, uses);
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
  const numbers = documents.flatMap((d) => (d.direction === 'out' && d.voucher?.number != null && looksLikeVoucher(d.voucher.number) ? [d.voucher.number] : []));
  return { month, ...range, ...positionOf(documents, taxes, await loadUses(tx, workspaceId, numbers)) };
}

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

