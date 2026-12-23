// Impuestos de un espacio (ARCHITECTURE.md 3.14): qué tasas hay, cuál se propone y cuánto ITBIS va del mes.
//
// - Los impuestos se activan por espacio: sin filas en `taxes` nada de esto se ve ni cuesta un viaje.
// - Una tasa no se edita: cambiarla crea otra fila y le pone fin a la anterior. Lo ya anotado no se mueve, y un
//   movimiento de antes se puede anotar con la tasa de su día.
// - `position` es la ÚNICA cifra de ITBIS del mes. La factura cuenta en su fecha de emisión; el movimiento sin
//   factura, en la suya; un cobro de factura no lleva ITBIS (ya se contó), pero sí lo que el cliente retuvo.
import { addDays, isIsoDate, monthRange } from '../dates';
import { DomainError } from '../errors';
import { parseVoucher, looksLikeVoucher, type VoucherType } from '../fiscal/voucher';
import { DOMINICAN_TAX_SET } from '../fiscal/tax-set';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, parseTaxes, recordValues, selectColumns, taxesJsonSql, toTax, type TaxRecord } from '../sql/rows';
import { inForce, isVatWithholding, readBreakdown, taxInForce, VAT_WITHHOLDING_PREFIX, type TaxBreakdown, type TaxInput } from '../tax-math';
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

/** Una venta o una compra con todo lo que un impuesto necesita saber de ella. La base de los reportes y de los envíos. */
export interface TaxDocument {
  source: 'transaction' | 'invoice';
  id: Id;
  /** N.º del movimiento en su cuenta, o el de la factura. */
  number: number;
  accountId: Id | null;
  date: IsoDate;
  direction: Direction;
  description: string;
  categoryOptionId: Id | null;
  contact: { id: Id; name: string; legalName: string; taxId: { kind: TaxIdKind; value: string } | null } | null;
  /** NCF, e-NCF u otra referencia, tal como está anotada. */
  voucher: string | null;
  /** El movimiento cobra una factura de aquí: su ITBIS ya se contó al emitirla. */
  paysInvoice: boolean;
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
  /** Todas las ventas y compras con impuesto o comprobante entre dos fechas. */
  documents(workspaceId: Id, range: { from: IsoDate; to: IsoDate }): Promise<TaxDocument[]>;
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
 * La ÚNICA lectura de «qué impuestos le tocan a esto». Hoy sale de la costumbre: los del último movimiento activo con
 * esa categoría y ese sentido (antes, si lo hay, el que además es del mismo contacto); sin categoría, el último del
 * contacto. Cuando la categoría traiga su impuesto (`option_taxes`), se lee aquí y manda sobre la costumbre.
 */
export async function defaultTaxes(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, hints: readonly TaxHint[]): Promise<TaxInput[][]> {
  if (taxes.size === 0 || hints.length === 0) return hints.map(() => []);
  const rows = await tx.all<{ i: number; taxes: string | null }>(
    `SELECT CAST(j.key AS INTEGER) AS i,
       (SELECT ${taxesJsonSql('t.id')}
        FROM transaction_field_values v JOIN transactions t ON t.id = v.transaction_id
        WHERE v.value_option_id = COALESCE(json_extract(j.value, '$.category'), json_extract(j.value, '$.contact'))
          AND t.workspace_id = :ws AND t.status = 'active' AND t.kind IN ('income', 'expense')
          AND t.direction = json_extract(j.value, '$.direction')
          AND NOT EXISTS (SELECT 1 FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL AND e.kind = 'payment')
        ORDER BY EXISTS (SELECT 1 FROM transaction_field_values c
                         WHERE c.transaction_id = t.id AND c.value_option_id = json_extract(j.value, '$.contact')) DESC,
          t.date DESC, t.recorded_at DESC, t.id DESC
        LIMIT 1) AS taxes
     FROM json_each(:hints) j ORDER BY i`,
    { ws: workspaceId, hints: JSON.stringify(hints.map((h) => ({ category: h.categoryOptionId ?? null, contact: h.contactId ?? null, direction: h.direction }))) },
  );
  return hints.map((h, i) => {
    const ids = parseTaxes(rows[i]?.taxes).flatMap(({ taxId }) => {
      const now = taxInForce(taxes, taxId, h.date);
      return now === null ? [] : [now];
    });
    return [...new Set(ids)].map((taxId) => ({ taxId }));
  });
}

type DocumentRow = {
  source: 'transaction' | 'invoice';
  id: Id;
  number: number;
  account_id: Id | null;
  date: IsoDate;
  direction: Direction;
  description: string;
  total: number;
  category: Id | null;
  contact: string | null;
  voucher: string | null;
  pays_invoice: number;
  taxes: string;
};

// La opción de un campo con papel en un movimiento, y la ficha del contacto siguiendo la fusión (un salto).
const roleOption = (role: 'category' | 'contact'): string =>
  `(SELECT v.value_option_id FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = '${role}' WHERE v.transaction_id = t.id ORDER BY f.sort_order LIMIT 1)`;
const contactJson = (option: string): string =>
  `(SELECT json_object('id', o.id, 'name', o.label, 'legalName', COALESCE(c.legal_name, ''), 'kind', c.tax_id_kind, 'value', c.tax_id)
    FROM field_options s JOIN field_options o ON o.id = COALESCE(s.merged_into_id, s.id) LEFT JOIN contacts c ON c.option_id = o.id WHERE s.id = ${option})`;

/** El comprobante de un movimiento: el campo con papel de referencia; si hay varios, el que parece un NCF. */
const VOUCHER = `(SELECT v.value_text FROM transaction_field_values v JOIN fields f ON f.id = v.field_id AND f.role = 'reference'
  WHERE v.transaction_id = t.id AND v.value_text IS NOT NULL ORDER BY v.value_text GLOB '[BE][0-9]*' DESC, f.sort_order LIMIT 1)`;

export async function loadTaxDocuments(tx: SqlExecutor, taxes: ReadonlyMap<Id, Tax>, workspaceId: Id, range: { from: IsoDate; to: IsoDate }): Promise<TaxDocument[]> {
  const rows = await tx.all<DocumentRow>(
    `SELECT * FROM (
       SELECT 'transaction' AS source, t.id, t.seq AS number, t.account_id, t.date, t.direction, t.description, t.amount_minor AS total,
         ${roleOption('category')} AS category, ${contactJson(roleOption('contact'))} AS contact, ${VOUCHER} AS voucher,
         EXISTS (SELECT 1 FROM debt_entries e JOIN invoice_payments p ON p.debt_entry_id = e.id
                 WHERE e.transaction_id = t.id AND e.voided_at IS NULL) AS pays_invoice,
         ${taxesJsonSql('t.id')} AS taxes
       FROM transactions t
       WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind IN ('income', 'expense') AND t.date BETWEEN :from AND :to
       UNION ALL
       SELECT 'invoice', i.id, i.number, NULL, i.issue_date, 'in', COALESCE((SELECT l.description FROM invoice_lines l WHERE l.invoice_id = i.id ORDER BY l.ord LIMIT 1), ''),
         i.total_minor, i.category_option_id, ${contactJson('i.contact_option_id')}, i.fiscal_number, 0,
         (SELECT json_group_array(json_array(y.tax_id, y.base, y.tax)) FROM (
            SELECT l.tax_id, SUM(l.total_minor - l.tax_minor) AS base, SUM(l.tax_minor) AS tax
            FROM invoice_lines l WHERE l.invoice_id = i.id AND l.tax_id IS NOT NULL GROUP BY l.tax_id) y)
       FROM invoices i WHERE i.workspace_id = :ws AND i.kind = 'invoice' AND i.status = 'issued' AND i.issue_date BETWEEN :from AND :to
     ) WHERE source = 'invoice' OR voucher IS NOT NULL OR taxes <> '[]' ORDER BY date, source, number, id`,
    { ws: workspaceId, from: range.from, to: range.to },
  );
  return rows.map((r): TaxDocument => {
    const c = r.contact === null ? null : (JSON.parse(r.contact) as { id: Id; name: string; legalName: string; kind: TaxIdKind | null; value: string | null });
    return {
      source: r.source,
      id: r.id,
      number: Number(r.number),
      accountId: r.account_id,
      date: r.date,
      direction: r.direction,
      description: r.description,
      categoryOptionId: r.category,
      contact: c === null ? null : { id: c.id, name: c.name, legalName: c.legalName, taxId: c.kind === null || c.value === null ? null : { kind: c.kind, value: c.value } },
      voucher: r.voucher,
      paysInvoice: Number(r.pays_invoice) === 1,
      breakdown: readBreakdown(Number(r.total), parseTaxes(r.taxes), taxes),
    };
  });
}

/** Otros movimientos activos, de cualquier fecha, con alguno de esos comprobantes. */
async function loadTwins(tx: SqlExecutor, workspaceId: Id, vouchers: readonly string[]): Promise<Array<{ id: Id; voucher: string; contact: Id | null; group: Id | null }>> {
  if (vouchers.length === 0) return [];
  return tx.all(
    `SELECT t.id, v.value_text AS voucher, ${roleOption('contact')} AS contact,
       (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = t.id) AS "group"
     FROM fields f JOIN transaction_field_values v ON v.field_id = f.id JOIN transactions t ON t.id = v.transaction_id
     WHERE f.workspace_id = ? AND f.role = 'reference' AND t.status = 'active' AND t.direction = 'out'
       AND v.value_text IN (SELECT value FROM json_each(?))`,
    [workspaceId, JSON.stringify(vouchers)],
  );
}

const figureOf = (d: TaxDocument, tax: Tax): TaxFigure | null => {
  if (tax.kind === 'vat') return d.paysInvoice ? null : d.direction === 'in' ? 'charged' : 'advanced';
  const vat = isVatWithholding(tax);
  if (d.direction === 'in') return vat ? 'withheld' : 'isr_withheld';
  return vat ? 'vat_to_remit' : 'isr_to_remit';
};

function doubtsOf(d: TaxDocument): TaxDoubtCode[] {
  const out: TaxDoubtCode[] = [];
  const text = d.voucher?.trim() ?? '';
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
export function positionOf(
  documents: readonly TaxDocument[],
  taxes: ReadonlyMap<Id, Tax>,
  twins: ReadonlyArray<{ id: Id; voucher: string; contact: Id | null; group: Id | null }>,
): Omit<TaxPosition, 'month' | 'from' | 'to'> {
  const lines: TaxPositionLine[] = [];
  for (const document of documents) {
    for (const x of document.breakdown.lines) {
      const tax = taxes.get(x.taxId);
      const figure = tax === undefined ? null : figureOf(document, tax);
      if (figure !== null) lines.push({ figure, taxId: x.taxId, baseMinor: x.baseMinor, amountMinor: x.amountMinor, document });
    }
  }
  const sum = (figure: TaxFigure): Minor => lines.reduce((s, l) => (l.figure === figure ? Money.add(s, l.amountMinor) : s), 0);

  const doubts: TaxDoubt[] = [];
  let doubtfulMinor = 0;
  for (const document of documents) {
    const amountMinor = lines.reduce((s, l) => (l.document === document && l.figure === 'advanced' ? Money.add(s, l.amountMinor) : s), 0);
    if (amountMinor === 0) continue;
    const mine = twins.find((x) => x.id === document.id);
    // El mismo número de otro proveedor no es el mismo comprobante. Las partes de una compra dividida, tampoco se repiten.
    const others = mine
      ? twins.filter((x) => x.id !== mine.id && x.voucher === mine.voucher && (x.contact === null || mine.contact === null || x.contact === mine.contact) && (x.group === null || x.group !== mine.group))
      : [];
    const codes = [...doubtsOf(document), ...(others.length > 0 ? (['voucher_repeated'] as const) : [])];
    for (const code of codes) doubts.push({ code, document, amountMinor, otherIds: code === 'voucher_repeated' ? others.map((o) => o.id) : [] });
    if (codes.length > 0) doubtfulMinor = Money.add(doubtfulMinor, amountMinor);
  }

  // La base es lo que se vendió o compró sin ITBIS, no la suma de las bases: dos impuestos sobre lo mismo no la doblan.
  const baseOf = (direction: Direction): Minor =>
    documents.reduce((s, d) => (d.direction === direction && !d.paysInvoice && d.breakdown.lines.some((l) => taxes.get(l.taxId)?.kind === 'vat') ? Money.add(s, d.breakdown.baseMinor) : s), 0);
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
  const vouchers = documents.flatMap((d) => (d.source === 'transaction' && d.direction === 'out' && d.voucher !== null && looksLikeVoucher(d.voucher) ? [d.voucher] : []));
  return { month, ...range, ...positionOf(documents, taxes, await loadTwins(tx, workspaceId, vouchers)) };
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

