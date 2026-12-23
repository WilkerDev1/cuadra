// Deudas (docs/PLAN-0.2.md §2): lo que debo y lo que me deben. Una deuda es una libreta con alguien: cargos que
// la suben y abonos que la bajan. Su saldo nunca se guarda, siempre se suma:
//   - una línea sin movimiento (fiado: no se movió dinero) cuenta por su monto;
//   - una línea con movimiento cuenta lo que diga el movimiento más lo que se le retuvo (quien paga 102.60 y retiene
//     15.40 salda 118), o la parte indicada si el resto son intereses, y nunca más que eso si después se rebaja;
//   - no cuenta si se anuló, si su movimiento está anulado o si le cambiaron el sentido.
// Así, anular un pago devuelve la deuda sola y restaurarlo la vuelve a bajar.
import { DomainError } from '../errors';
import { MAX_MINOR, Money } from '../money';
import type { SqlExecutor } from '../ports';
import { planLinks, settleLedger, type LedgerCharge, type LedgerPayment, type Settlement } from '../invoice-math';
import { insertSql, parseTaxes, recordValues, selectColumns, type DebtEntryRecord, type DebtRecord } from '../sql/rows';
import { resolveTaxes, taxRejected, type TaxInput } from '../tax-math';
import type {
  Debt,
  DebtEntry,
  DebtSide,
  DebtSummary,
  FieldValues,
  Id,
  IsoDate,
  Minor,
  Mutation,
  TaxAmount,
  Transaction,
  TxKind,
} from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { cleanName } from './accounts';
import type { AuditRecordInput } from './audit';
import { localDay, requireSchedule, skipIdleDates } from './schedule-store';
import { insertMovements } from './transactions';
import {
  assertDate,
  assertMaxLength,
  loadWorkspaceContext,
  MAX_LABEL_LENGTH,
  MAX_NOTES_LENGTH,
  type WorkspaceContext,
} from './validation';
import { assertIssuedFree, insertVouchers, releaseVouchers, requireVoucherNumber } from './voucher-store';
import { requireWorkspace } from './workspaces';

/** El movimiento que hay detrás de una línea. */
export interface DebtEntryMovement {
  id: Id;
  accountId: Id;
  seq: number;
  kind: TxKind;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  status: Transaction['status'];
}
export interface DebtLine extends DebtEntry {
  /** Lo que queda de la deuda después de esta línea, en orden de fecha. Las que no cuentan repiten el anterior. */
  balanceAfterMinor: Minor;
  /** Lo que se retuvo en el movimiento: no se movió, pero salda. */
  withheldMinor: Minor;
  /** Parte del movimiento (con lo retenido) que no va a la deuda: intereses, mora. */
  interestMinor: Minor;
  /** Impuestos de un cargo sin movimiento. Con movimiento, son los suyos. */
  taxes: TaxAmount[];
  movement: DebtEntryMovement | null;
}
export interface DebtDetail extends DebtSummary {
  /** De la más vieja a la más nueva. Incluye las anuladas. */
  entries: DebtLine[];
}

/** Con dinero de por medio: se anota el movimiento en `accountId`. */
export interface DebtMovementInput {
  accountId: Id;
  amountMinor: Minor;
  /** Cuánto de ese monto va a la deuda. Por defecto, todo. El resto son intereses. */
  principalMinor?: Minor;
  date?: IsoDate; // por defecto, hoy
  /** Descripción del movimiento. Por defecto, el nombre de la deuda. */
  description?: string;
  values?: FieldValues;
  /** Lo que se retuvo al pagar o al cobrar. `amountMinor` es lo que se movió; la deuda baja eso más lo retenido. */
  taxes?: readonly TaxInput[];
  note?: string;
  transactionId?: undefined;
}
/** Con un movimiento que ya está anotado. */
export interface DebtLinkInput {
  accountId?: undefined;
  transactionId: Id;
  principalMinor?: Minor;
  note?: string;
}
/** Sin mover dinero (fiado, compra a crédito, recargo). */
export interface DebtPlainInput {
  amountMinor: Minor;
  date?: IsoDate;
  note?: string;
  /** De qué fue (venta, compra…). Sin movimiento, es lo único que lo dice. */
  categoryOptionId?: Id | null;
  /** ITBIS que va dentro del monto: una compra o venta a crédito lo lleva desde ese día, no desde que se paga. */
  taxes?: readonly TaxInput[];
  /** El NCF de esa compra o venta. null: no tiene. */
  voucher?: string | null;
  accountId?: undefined;
  transactionId?: undefined;
}
export type DebtPaymentInput = DebtMovementInput | DebtLinkInput;
export type DebtChargeInput = DebtMovementInput | DebtLinkInput | DebtPlainInput;

export interface DebtEntryResult {
  debt: DebtSummary;
  entry: DebtEntry;
  /** El movimiento anotado o enlazado; null si no se movió dinero. */
  transaction: DebtEntryMovement | null;
}

/** Lo que falta por cobrar y por pagar. Lo abonado de más no lo compensa: va aparte. */
export interface DebtTotals {
  /** «Te deben»: saldos por encima de cero de las deudas abiertas. */
  owedMinor: Minor;
  /** «Debes». */
  oweMinor: Minor;
  /** Lo que alguien te pagó de más, y lo que pagaste de más. */
  owedCreditMinor: Minor;
  oweCreditMinor: Minor;
}

export interface DebtsService {
  /** Abiertas primero (por vencimiento) y luego las cerradas si se piden. */
  list(workspaceId: Id, opts?: { side?: DebtSide; includeSettled?: boolean }): Promise<DebtSummary[]>;
  get(id: Id): Promise<DebtDetail>;
  create(input: {
    workspaceId: Id;
    side: DebtSide;
    /** Por defecto, el nombre del contacto. Sin contacto es obligatorio. */
    name?: string;
    /** Con quién es: una opción del campo de contacto. */
    contactId?: Id | null;
    notes?: string;
    dueDate?: IsoDate | null;
    /** Lo que ya se debe al empezar. Con accountId, además entra (me prestaron) o sale (presté) ese dinero. */
    initial?: DebtMovementInput | DebtPlainInput;
  }): Promise<Mutation<DebtSummary>>;
  /** La ÚNICA cifra de «te deben» y «debes», de todo el espacio o de un contacto. */
  totals(workspaceId: Id, opts?: { contactId?: Id }): Promise<DebtTotals>;
  /**
   * Fiar a alguien, o quedar debiéndole: a su libreta abierta si la tiene, y si no se abre ahora. Una por contacto y
   * lado. Pasar del límite de crédito avisa y no impide.
   */
  chargeContact(input: { workspaceId: Id; side: DebtSide; contactId: Id; dueDate?: IsoDate | null } & (DebtMovementInput | DebtPlainInput)): Promise<Mutation<DebtEntryResult>>;
  update(id: Id, patch: Partial<Pick<Debt, 'name' | 'contactId' | 'notes' | 'dueDate'>>): Promise<Mutation<DebtSummary>>;
  /** Sube la deuda: otro fiado, más préstamo, un recargo. */
  addCharge(id: Id, input: DebtChargeInput): Promise<Mutation<DebtEntryResult>>;
  /** Baja la deuda. Pagar de más avisa (debt_overpaid) pero no se impide. */
  addPayment(id: Id, input: DebtPaymentInput): Promise<Mutation<DebtEntryResult>>;
  /** Quita la línea de la deuda. El movimiento, si lo hay, sigue en el libro: para anularlo está transactions.void. */
  voidEntry(entryId: Id): Promise<Mutation<DebtSummary>>;
  /** Cierra la deuda. Termina los fijos que la pagaban y devuelve cuáles. */
  settle(id: Id, as: 'paid' | 'forgiven'): Promise<Mutation<{ debt: DebtSummary; endedScheduleIds: Id[] }>>;
  /** La reabre y pone otra vez en marcha los fijos que terminó `settle`. */
  reopen(id: Id): Promise<Mutation<{ debt: DebtSummary; resumedScheduleIds: Id[] }>>;
}

// ── Sentido del dinero ───────────────────────────────────────────────────────────────

/** Abonar lo que debo es una salida; que me abonen, una entrada. Los cargos, al revés. */
export function debtMovementKind(side: DebtSide, kind: DebtEntry['kind']): 'income' | 'expense' {
  return (side === 'owe') === (kind === 'charge') ? 'income' : 'expense';
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

// Alias fijos en todas las consultas: d = debts, e = debt_entries, t = transactions (LEFT JOIN).
const COUNTS = `(e.voided_at IS NULL AND (e.transaction_id IS NULL OR (t.status = 'active'
  AND t.direction = CASE WHEN (d.side = 'owe') = (e.kind = 'charge') THEN 'in' ELSE 'out' END)))`;
const WITHHELD = `COALESCE((SELECT SUM(x.amount_minor) FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id
  WHERE x.transaction_id = t.id AND k.kind = 'withholding'), 0)`;
const AMOUNT = `(CASE WHEN t.id IS NULL THEN e.amount_minor WHEN e.amount_minor IS NULL THEN t.amount_minor + ${WITHHELD}
  ELSE MIN(e.amount_minor, t.amount_minor + ${WITHHELD}) END)`;
/** Los libros suman con esta misma definición (core/books/facts.ts). */
export { AMOUNT as DEBT_LINE_AMOUNT, COUNTS as DEBT_LINE_COUNTS };

type DebtRow = DebtRecord & { charged: number | null; paid: number | null; last_date: string | null; schedule_ids: string };

export async function loadDebts(
  tx: SqlExecutor,
  where: { workspaceId: Id; includeSettled: boolean; side?: DebtSide } | { id: Id },
): Promise<DebtSummary[]> {
  const conds: string[] = [];
  const params: string[] = [];
  if ('id' in where) {
    conds.push('d.id = ?');
    params.push(where.id);
  } else {
    conds.push('d.workspace_id = ?');
    params.push(where.workspaceId);
    if (!where.includeSettled) conds.push('d.settled_at IS NULL');
    if (where.side !== undefined) {
      conds.push('d.side = ?');
      params.push(where.side);
    }
  }
  const rows = await tx.all<DebtRow>(
    `SELECT ${selectColumns('debts', 'd')},
       SUM(CASE WHEN e.kind = 'charge' AND ${COUNTS} THEN ${AMOUNT} END) AS charged,
       SUM(CASE WHEN e.kind = 'payment' AND ${COUNTS} THEN ${AMOUNT} END) AS paid,
       MAX(CASE WHEN ${COUNTS} THEN COALESCE(t.date, e.date) END) AS last_date,
       (SELECT json_group_array(s.id) FROM (SELECT id FROM schedules WHERE debt_id = d.id AND ended_at IS NULL ORDER BY created_at, id) s) AS schedule_ids
     FROM debts d
     LEFT JOIN debt_entries e ON e.debt_id = d.id
     LEFT JOIN transactions t ON t.id = e.transaction_id
     WHERE ${conds.join(' AND ')}
     GROUP BY d.id
     ORDER BY d.settled_at IS NOT NULL, d.due_date IS NULL, d.due_date, d.name COLLATE NOCASE, d.id`,
    params,
  );
  return rows.map((r) => {
    const chargedMinor = Number(r.charged ?? 0);
    const paidMinor = Number(r.paid ?? 0);
    return {
      ...toDebt(r),
      chargedMinor,
      paidMinor,
      balanceMinor: Money.sub(chargedMinor, paidMinor),
      lastEntryDate: r.last_date,
      scheduleIds: JSON.parse(r.schedule_ids) as Id[],
    };
  });
}

function toDebt(r: DebtRecord): Debt {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    side: r.side as DebtSide,
    name: r.name,
    notes: r.notes,
    dueDate: r.due_date,
    settledAt: r.settled_at,
    settledAs: r.settled_as as Debt['settledAs'],
    contactId: r.contact_option_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function requireDebt(tx: SqlExecutor, id: Id): Promise<DebtSummary> {
  const [debt] = await loadDebts(tx, { id });
  if (!debt) throw new DomainError('not_found', { entity: 'debt', id });
  return debt;
}

type EntryRow = DebtEntryRecord & {
  counts: number;
  amount: number;
  withheld: number;
  taxes: string;
  t_account: string | null;
  t_seq: number | null;
  t_kind: string | null;
  t_amount: number | null;
  t_date: string | null;
  t_description: string | null;
  t_status: string | null;
};

async function loadEntries(tx: SqlExecutor, debtId: Id): Promise<DebtLine[]> {
  const rows = await tx.all<EntryRow>(
    `SELECT ${selectColumns('debt_entries', 'e')}, ${COUNTS} AS counts, ${AMOUNT} AS amount, ${WITHHELD} AS withheld,
       (SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor)) FROM debt_entry_taxes x WHERE x.debt_entry_id = e.id) AS taxes,
       t.account_id AS t_account, t.seq AS t_seq, t.kind AS t_kind, t.amount_minor AS t_amount, t.date AS t_date,
       t.description AS t_description, t.status AS t_status
     FROM debt_entries e JOIN debts d ON d.id = e.debt_id LEFT JOIN transactions t ON t.id = e.transaction_id
     WHERE e.debt_id = ? ORDER BY COALESCE(t.date, e.date), e.created_at, e.id`,
    [debtId],
  );
  let balance = 0;
  return rows.map((r) => {
    const amountMinor = Number(r.amount);
    const counts = Number(r.counts) === 1;
    if (counts) balance = r.kind === 'charge' ? Money.add(balance, amountMinor) : Money.sub(balance, amountMinor);
    const movement: DebtEntryMovement | null =
      r.transaction_id === null
        ? null
        : {
            id: r.transaction_id,
            accountId: r.t_account as Id,
            seq: Number(r.t_seq),
            kind: r.t_kind as TxKind,
            amountMinor: Number(r.t_amount),
            date: r.t_date as IsoDate,
            description: r.t_description ?? '',
            status: r.t_status as Transaction['status'],
          };
    return {
      id: r.id,
      debtId: r.debt_id,
      kind: r.kind as DebtEntry['kind'],
      amountMinor,
      date: movement?.date ?? r.date,
      note: r.note,
      transactionId: r.transaction_id,
      categoryOptionId: r.category_option_id,
      voided: !counts,
      createdAt: r.created_at,
      balanceAfterMinor: balance,
      withheldMinor: Number(r.withheld),
      interestMinor: movement === null ? 0 : movement.amountMinor + Number(r.withheld) - amountMinor,
      taxes: parseTaxes(r.taxes),
      movement,
    };
  });
}

/** Un contacto y los que se fundieron en él. */
const SAME_CONTACT = '(SELECT id FROM field_options WHERE id = :contact OR merged_into_id = :contact)';

/** La ÚNICA cifra de «te deben» y «debes» (docs/ARCHITECTURE.md 3.14). */
export async function debtTotals(tx: SqlExecutor, workspaceId: Id, opts: { contactId?: Id } = {}): Promise<DebtTotals> {
  const rows = await tx.all<{ side: string; above: number; below: number }>(
    `SELECT side, SUM(MAX(b, 0)) AS above, SUM(MAX(-b, 0)) AS below FROM (
       SELECT d.side AS side, COALESCE(SUM(CASE WHEN ${COUNTS} THEN CASE e.kind WHEN 'charge' THEN 1 ELSE -1 END * ${AMOUNT} END), 0) AS b
       FROM debts d LEFT JOIN debt_entries e ON e.debt_id = d.id LEFT JOIN transactions t ON t.id = e.transaction_id
       WHERE d.workspace_id = :ws AND d.settled_at IS NULL${opts.contactId === undefined ? '' : ` AND d.contact_option_id IN ${SAME_CONTACT}`}
       GROUP BY d.id
     ) GROUP BY side`,
    { ws: workspaceId, ...(opts.contactId === undefined ? {} : { contact: opts.contactId }) },
  );
  const of = (side: DebtSide) => rows.find((r) => r.side === side);
  return {
    owedMinor: Number(of('owed')?.above ?? 0),
    oweMinor: Number(of('owe')?.above ?? 0),
    owedCreditMinor: Number(of('owed')?.below ?? 0),
    oweCreditMinor: Number(of('owe')?.below ?? 0),
  };
}

/** Una deuda por dentro: cada cargo activo, cada abono y a qué fue. */
export interface DebtLedger {
  debtId: Id;
  contactId: Id | null;
  settledAs: Debt['settledAs'];
  charges: Array<LedgerCharge & { dueDate: IsoDate | null; note: string }>;
  payments: Array<LedgerPayment & { transactionId: Id | null }>;
  settlement: Settlement;
}

/** El reparto de unas deudas, en una consulta. Con `withInvoices`, solo las que tienen alguna factura emitida. */
export async function loadLedgers(tx: SqlExecutor, where: { workspaceId: Id } | { debtIds: readonly Id[] }, opts: { withInvoices?: boolean } = {}): Promise<Map<Id, DebtLedger>> {
  const rows = await tx.all<{
    debt_id: Id; contact: Id | null; settled_as: string | null; debt_due: IsoDate | null; id: Id; kind: string; amount: number; date: IsoDate;
    created_at: string; note: string; transaction_id: Id | null; invoice_id: Id | null; due_date: IsoDate | null; links: string;
  }>(
    `SELECT d.id AS debt_id, d.contact_option_id AS contact, d.settled_as, d.due_date AS debt_due, e.id, e.kind, ${AMOUNT} AS amount,
       COALESCE(t.date, e.date) AS date, e.created_at, e.note, e.transaction_id, i.id AS invoice_id, i.due_date,
       (SELECT json_group_array(json_object('invoiceId', p.invoice_id, 'amountMinor', p.amount_minor)) FROM invoice_payments p WHERE p.debt_entry_id = e.id) AS links
     FROM debts d JOIN debt_entries e ON e.debt_id = d.id LEFT JOIN transactions t ON t.id = e.transaction_id
     LEFT JOIN invoices i ON i.debt_entry_id = e.id AND i.kind = 'invoice'
     WHERE ${'workspaceId' in where ? 'd.workspace_id = :ws' : 'd.id IN (SELECT value FROM json_each(:ids))'} AND ${COUNTS}
       ${opts.withInvoices === true ? "AND d.id IN (SELECT x.debt_id FROM invoices n JOIN debt_entries x ON x.id = n.debt_entry_id WHERE n.workspace_id = d.workspace_id AND n.status = 'issued')" : ''}
     ORDER BY d.id, date, e.created_at, e.id`,
    'workspaceId' in where ? { ws: where.workspaceId } : { ids: JSON.stringify(where.debtIds) },
  );
  const out = new Map<Id, DebtLedger>();
  for (const r of rows) {
    let l = out.get(r.debt_id);
    if (l === undefined) {
      l = { debtId: r.debt_id, contactId: r.contact, settledAs: r.settled_as as Debt['settledAs'], charges: [], payments: [], settlement: { applications: [], pending: new Map(), creditMinor: 0 } };
      out.set(r.debt_id, l);
    }
    const common = { id: r.id, date: r.date, createdAt: r.created_at, amountMinor: Number(r.amount) };
    if (r.kind === 'charge') l.charges.push({ ...common, invoiceId: r.invoice_id, dueDate: r.invoice_id === null ? r.debt_due : r.due_date, note: r.note });
    else l.payments.push({ ...common, links: JSON.parse(r.links) as LedgerPayment['links'], transactionId: r.transaction_id });
  }
  for (const l of out.values()) l.settlement = settleLedger(l.charges, l.payments);
  return out;
}

/**
 * La libreta abierta de un contacto. Es una por lado; si alguien tiene varias, la que ya lleve facturas, luego la que
 * no se paga con un fijo (un préstamo por cuotas es otra cosa) y luego la más vieja.
 */
export async function openDebtOf(tx: SqlExecutor, workspaceId: Id, side: DebtSide, contactId: Id): Promise<DebtSummary | null> {
  const r = await tx.get<{ id: Id }>(
    `SELECT d.id FROM debts d WHERE d.workspace_id = :ws AND d.side = :side AND d.settled_at IS NULL AND d.contact_option_id IN ${SAME_CONTACT}
     ORDER BY EXISTS (SELECT 1 FROM debt_entries e JOIN invoices i ON i.debt_entry_id = e.id WHERE e.debt_id = d.id AND i.status = 'issued') DESC,
       EXISTS (SELECT 1 FROM schedules s WHERE s.debt_id = d.id AND s.ended_at IS NULL), d.created_at, d.id LIMIT 1`,
    { ws: workspaceId, side, contact: contactId },
  );
  return r ? requireDebt(tx, r.id) : null;
}

/** Avisa si ese contacto ya debe más de lo que se le deja deber. No lo impide: lo decide quien vende. */
export async function warnCreditLimit(ctx: UowCtx, workspaceId: Id, contactId: Id | null): Promise<void> {
  if (contactId === null) return;
  const r = await ctx.tx.get<{ m: number | null }>('SELECT credit_limit_minor AS m FROM contacts WHERE option_id = ?', [contactId]);
  if (r?.m == null) return;
  const { owedMinor } = await debtTotals(ctx.tx, workspaceId, { contactId });
  if (owedMinor > Number(r.m)) ctx.warn({ code: 'credit_limit_exceeded', contactId, limitMinor: Number(r.m), balanceMinor: owedMinor });
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

const invalidAmount = (amount: unknown, more: Record<string, unknown> = {}) => new DomainError('invalid_amount', { amount, ...more });

/** Monto de una línea: entero y mayor que cero (una deuda no se mueve con cero). */
function assertPositive(amount: unknown): asserts amount is Minor {
  if (!Money.isValidAmount(amount) || amount === 0) throw invalidAmount(amount);
}

/** La parte que va a la deuda, tal como se guarda: null si es todo (lo que se movió más lo que se retuvo). */
export function principalToStore(amountMinor: Minor, principalMinor: Minor | undefined): Minor | null {
  if (principalMinor === undefined || principalMinor === amountMinor) return null;
  if (!Money.isValidAmount(principalMinor) || principalMinor === 0 || principalMinor > amountMinor) {
    throw invalidAmount(principalMinor, { reason: 'principal_out_of_range', max: amountMinor });
  }
  return principalMinor;
}

/** Techo de las líneas sin movimiento: su suma en el espacio cabe en un entero seguro (como assertWorkspaceCapacity). */
async function assertDebtCapacity(tx: SqlExecutor, workspaceId: Id, added: Minor): Promise<void> {
  const row = await tx.get<{ over: number }>(
    `SELECT (COALESCE(SUM(e.amount_minor), 0) + ?) > ? AS over FROM debt_entries e JOIN debts d ON d.id = e.debt_id
     WHERE d.workspace_id = ? AND e.transaction_id IS NULL`,
    [added, MAX_MINOR, workspaceId],
  );
  if (Number(row?.over ?? 0) !== 0) throw invalidAmount(added, { reason: 'workspace_total_too_large', max: MAX_MINOR });
}

export interface NewDebtEntry {
  debtId: Id;
  kind: DebtEntry['kind'];
  /** null: lo que diga el movimiento. */
  amountMinor: Minor | null;
  date: IsoDate;
  note: string;
  transactionId: Id | null;
  /** Solo sin movimiento: con él, la categoría es la suya. */
  categoryOptionId?: Id | null;
  /** Solo en cargos sin movimiento. */
  taxes?: readonly TaxAmount[];
  /** En un abono: a qué facturas va primero, y cuánto como mucho a cada una. Lo que sobre, a lo más viejo. */
  invoices?: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }>;
}

/** Inserta líneas ya validadas dentro de la transacción de quien llama. Devuelve sus líneas de historial. */
export async function insertDebtEntries(ctx: UowCtx, entries: readonly NewDebtEntry[]): Promise<{ ids: Id[]; changes: AuditRecordInput['changes'] }> {
  if (entries.length === 0) return { ids: [], changes: [] };
  const at = ctx.clock.now().toISOString();
  const records = entries.map((e) => ({
    id: ctx.ids.next(),
    debt_id: e.debtId,
    kind: e.kind,
    amount_minor: e.amountMinor,
    date: e.date,
    note: e.note,
    transaction_id: e.transactionId,
    voided_at: null,
    created_at: at,
    category_option_id: e.categoryOptionId ?? null,
  }));
  await ctx.tx.runMany(insertSql('debt_entries'), records.map((r) => recordValues('debt_entries', r)));
  ctx.touch('debt_entries');
  const taxes = entries.flatMap((e, i) => (e.taxes ?? []).map((x) => ({ debt_entry_id: records[i]!.id, tax_id: x.taxId, base_minor: x.baseMinor, amount_minor: x.amountMinor })));
  if (taxes.length > 0) {
    await ctx.tx.runMany(insertSql('debt_entry_taxes'), taxes.map((x) => recordValues('debt_entry_taxes', x)));
    ctx.touch('debt_entry_taxes');
  }
  const links = await linkPayments(ctx, entries.flatMap((e, i) => (e.kind === 'payment' ? [{ id: records[i]!.id, debtId: e.debtId, invoices: e.invoices ?? [] }] : [])), at);
  return {
    ids: records.map((r) => r.id),
    changes: entries.map((e, i) => ({
      entityId: e.debtId,
      path: `entry:${records[i]!.id}`,
      new: {
        kind: e.kind,
        amountMinor: e.amountMinor,
        date: e.date,
        note: e.note,
        transactionId: e.transactionId,
        ...(e.categoryOptionId ? { categoryOptionId: e.categoryOptionId } : {}),
        ...(e.taxes && e.taxes.length > 0 ? { taxes: e.taxes } : {}),
        ...(links.has(records[i]!.id) ? { invoices: links.get(records[i]!.id) } : {}),
      },
    })),
  };
}

/**
 * Deja escrito a qué facturas va cada abono nuevo: las pedidas y, con lo que sobre, las más viejas. Si no se guardara,
 * un fiado anotado mañana con fecha de ayer cambiaría qué factura quedó cobrada.
 */
async function linkPayments(
  ctx: UowCtx,
  payments: ReadonlyArray<{ id: Id; debtId: Id; invoices: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }> }>,
  at: string,
): Promise<Map<Id, Array<{ invoiceId: Id; amountMinor: Minor }>>> {
  const out = new Map<Id, Array<{ invoiceId: Id; amountMinor: Minor }>>();
  if (payments.length === 0) return out;
  const ledgers = await loadLedgers(ctx.tx, { debtIds: [...new Set(payments.map((p) => p.debtId))] }, { withInvoices: true });
  for (const [debtId, ledger] of ledgers) {
    const mine = payments.filter((p) => p.debtId === debtId);
    const known = ledger.payments.filter((p) => !mine.some((m) => m.id === p.id));
    for (const m of mine) {
      const payment = ledger.payments.find((p) => p.id === m.id);
      if (payment === undefined) continue; // su movimiento no cuenta
      const planned = planLinks(ledger.charges, [...known, { ...payment, links: m.invoices }], m.id);
      known.push({ ...payment, links: planned });
      if (planned.length > 0) out.set(m.id, planned);
    }
  }
  const rows = [...out].flatMap(([id, links]) => links.map((l) => ({ invoice_id: l.invoiceId, debt_entry_id: id, amount_minor: l.amountMinor, created_at: at })));
  if (rows.length > 0) {
    await ctx.tx.runMany(insertSql('invoice_payments'), rows.map((r) => recordValues('invoice_payments', r)));
    ctx.touch('invoice_payments');
  }
  return out;
}

/** Avisa si con lo que se acaba de abonar la deuda quedó por debajo de cero. */
export function warnOverpaid(ctx: UowCtx, debt: DebtSummary): void {
  if (debt.balanceMinor < 0) ctx.warn({ code: 'debt_overpaid', debtId: debt.id, balanceMinor: debt.balanceMinor });
}

const cleanNote = (note: unknown): string => {
  const text = typeof note === 'string' ? note.trim() : '';
  assertMaxLength(text, MAX_NOTES_LENGTH, 'notes');
  return text;
};
function cleanDebtName(name: unknown): string {
  const text = cleanName(name, 'name');
  assertMaxLength(text, MAX_LABEL_LENGTH, 'label');
  return text;
}

/** Una opción activa del campo con ese papel. */
function assertOption(ws: WorkspaceContext, role: 'contact' | 'category', optionId: Id | null): void {
  if (optionId === null) return;
  const option = ws.options.get(optionId);
  const field = option && ws.fields.get(option.field_id);
  if (!field || field.role !== role) throw new DomainError('not_found', { entity: role, id: optionId });
  if (option.deactivated_at !== null) throw new DomainError('option_inactive', { fieldId: field.id, optionId });
}

/** El movimiento de una deuda lleva su contacto, para que informes y filtros por persona lo encuentren. */
function withContact(ws: WorkspaceContext, contactId: Id | null, values: FieldValues | undefined): FieldValues | undefined {
  const option = contactId === null ? undefined : ws.options.get(contactId);
  const field = option && ws.fields.get(option.field_id);
  if (!field || field.deactivated_at !== null || option.deactivated_at !== null || values?.[field.id] !== undefined) return values;
  return { ...values, [field.id]: { type: 'list', optionId: option.id } };
}

type LinkedRow = { id: string; workspace_id: string; account_id: string; seq: number; kind: string; direction: string; amount_minor: number; withheld: number; date: string; description: string; status: string; debt_id: string | null };

/** Un movimiento que puede servir de línea de esta deuda, o el porqué de que no. */
async function requireLinkable(tx: SqlExecutor, debt: DebtSummary, kind: DebtEntry['kind'], transactionId: Id): Promise<DebtEntryMovement & { withheldMinor: Minor }> {
  const r = await tx.get<LinkedRow>(
    `SELECT t.id, t.workspace_id, t.account_id, t.seq, t.kind, t.direction, t.amount_minor, ${WITHHELD} AS withheld, t.date, t.description, t.status,
       (SELECT e.debt_id FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL) AS debt_id
     FROM transactions t WHERE t.id = ?`,
    [transactionId],
  );
  if (!r) throw new DomainError('not_found', { entity: 'transaction', id: transactionId });
  if (r.workspace_id !== debt.workspaceId) throw new DomainError('workspace_mismatch', { transactionId });
  if (r.status !== 'active') throw new DomainError('already_voided', { id: transactionId });
  const expected = debtMovementKind(debt.side, kind);
  if (r.kind !== expected) throw new DomainError('debt_side_mismatch', { transactionId, expected, kind: r.kind });
  if (r.debt_id !== null) throw new DomainError('debt_transaction_linked', { transactionId, debtId: r.debt_id });
  assertPositive(Number(r.amount_minor));
  return {
    id: r.id,
    accountId: r.account_id,
    seq: Number(r.seq),
    kind: r.kind as TxKind,
    amountMinor: Number(r.amount_minor),
    withheldMinor: Number(r.withheld),
    date: r.date,
    description: r.description,
    status: 'active',
  };
}

const movementOf = (t: Transaction): DebtEntryMovement => ({
  id: t.id,
  accountId: t.accountId,
  seq: t.seq,
  kind: t.kind,
  amountMinor: t.amountMinor,
  date: t.date,
  description: t.description,
  status: t.status,
});

interface AddedEntry {
  entryId: Id;
  movement: DebtEntryMovement | null;
  changes: AuditRecordInput['changes'];
  amountMinor: Minor;
  date: IsoDate;
}

const withheldIn = (ws: WorkspaceContext, taxes: readonly TaxAmount[]): Minor =>
  Money.sum(taxes.filter((x) => ws.taxes.get(x.taxId)?.kind === 'withholding').map((x) => x.amountMinor));

/** Con `invoices`, un abono va primero a esas facturas. */
export async function addEntry(ctx: UowCtx, ws: WorkspaceContext, debt: DebtSummary, kind: DebtEntry['kind'], input: DebtChargeInput, invoices: NewDebtEntry['invoices'] = []): Promise<AddedEntry> {
  const note = cleanNote(input.note);
  let movement: DebtEntryMovement | null = null;
  let amountMinor: Minor | null;
  let date: IsoDate;
  let changes: AuditRecordInput['changes'] = [];
  let categoryOptionId: Id | null = null;
  let withheldMinor: Minor = 0;
  let taxes: TaxAmount[] = [];
  let voucher: string | null | undefined;
  if (input.transactionId !== undefined) {
    const linked = await requireLinkable(ctx.tx, debt, kind, input.transactionId);
    withheldMinor = linked.withheldMinor;
    movement = linked;
    amountMinor = principalToStore(movement.amountMinor + withheldMinor, input.principalMinor);
    date = movement.date;
    assertOpenDates(ws.closedThrough, [date]);
  } else {
    date = input.date ?? ctx.clock.today();
    assertDate(date);
    assertPositive(input.amountMinor);
    assertOpenDates(ws.closedThrough, [date]);
    if (input.accountId === undefined) {
      await assertDebtCapacity(ctx.tx, debt.workspaceId, input.amountMinor);
      amountMinor = input.amountMinor;
      categoryOptionId = input.categoryOptionId ?? null;
      assertOption(ws, 'category', categoryOptionId);
      const direction = debtMovementKind(debt.side === 'owe' ? 'owed' : 'owe', kind) === 'income' ? 'in' : 'out';
      taxes = resolveTaxes({ amountMinor, direction, date, taxes: input.taxes ?? [] }, ws.taxes);
      if (withheldIn(ws, taxes) > 0) throw taxRejected('on_payment');
      voucher = input.voucher == null ? input.voucher : requireVoucherNumber(input.voucher);
      if (voucher != null && direction === 'in') await assertIssuedFree(ctx.tx, debt.workspaceId, voucher);
      if (voucher === null && direction === 'in') voucher = undefined; // «no tiene» solo se dice de lo que me dan
    } else {
      const values = withContact(ws, debt.contactId, input.values);
      const inserted = await insertMovements(ctx, ws, [
        {
          accountId: input.accountId,
          kind: debtMovementKind(debt.side, kind),
          amountMinor: input.amountMinor,
          date,
          description: input.description ?? debt.name,
          ...(values === undefined ? {} : { values }),
          ...(input.taxes === undefined ? {} : { taxes: input.taxes }),
        },
      ]);
      const created = inserted.items[0]![0]!;
      movement = movementOf(created);
      withheldMinor = withheldIn(ws, created.taxes);
      amountMinor = principalToStore(input.amountMinor + withheldMinor, input.principalMinor);
      changes = inserted.changes;
    }
  }
  const added = await insertDebtEntries(ctx, [{ debtId: debt.id, kind, amountMinor, date, note, transactionId: movement?.id ?? null, categoryOptionId, taxes, invoices }]);
  if (voucher !== undefined) {
    const side = debt.side === 'owe' ? 'received' : 'issued';
    await insertVouchers(ctx, debt.workspaceId, [{ side, number: voucher, docDate: date, target: { debtEntryId: added.ids[0]! } }]);
    changes.push({ entityId: debt.id, path: `voucher:${added.ids[0]!}`, old: null, new: voucher ?? 'none' });
  }
  return {
    entryId: added.ids[0]!,
    movement,
    changes: [...added.changes, ...changes],
    amountMinor: amountMinor ?? movement!.amountMinor + withheldMinor,
    date,
  };
}

/** Abre una deuda y devuelve sus líneas de historial. La acción la escribe quien llama. */
export async function insertDebt(
  ctx: UowCtx,
  ws: WorkspaceContext,
  input: { side: DebtSide; name?: string | undefined; contactId: Id | null; notes?: string; dueDate?: IsoDate | null },
): Promise<{ debt: DebtSummary; changes: AuditRecordInput['changes'] }> {
  const { side, contactId, notes = '', dueDate = null } = input;
  assertOption(ws, 'contact', contactId);
  const name = cleanDebtName(input.name ?? (contactId === null ? undefined : ws.options.get(contactId)?.label));
  const now = ctx.clock.now().toISOString();
  const id = ctx.ids.next();
  await ctx.tx.run(
    insertSql('debts'),
    recordValues('debts', {
      id,
      workspace_id: ws.workspace.id,
      side,
      name,
      notes,
      due_date: dueDate,
      settled_at: null,
      settled_as: null,
      created_at: now,
      updated_at: now,
      contact_option_id: contactId,
    }),
  );
  ctx.touch('debts');
  return {
    debt: await requireDebt(ctx.tx, id),
    changes: [{ entityId: id, path: '*', new: { side, name, notes, dueDate, ...(contactId === null ? {} : { contactId }) } }],
  };
}

/** El contacto que manda después de una fusión. */
export const currentOption = (ws: WorkspaceContext, optionId: Id): Id => ws.options.get(optionId)?.merged_into_id ?? optionId;

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createDebtsService(deps: CoreDeps): DebtsService {
  const workspaceOf = async (id: Id): Promise<Id> => {
    const r = await deps.driver.get<{ workspace_id: string }>('SELECT workspace_id FROM debts WHERE id = ?', [id]);
    if (!r) throw new DomainError('not_found', { entity: 'debt', id });
    return r.workspace_id;
  };

  const record = (
    ctx: UowCtx,
    debt: Pick<Debt, 'id' | 'workspaceId'>,
    entry: Pick<AuditRecordInput, 'action' | 'message' | 'params' | 'changes'> & { accountId?: Id | null },
  ) =>
    ctx.audit.record(ctx.tx, {
      workspaceId: debt.workspaceId,
      entityType: 'debt',
      entityId: debt.id,
      batchId: null,
      ...entry,
      accountId: entry.accountId ?? null,
    });

  async function add(id: Id, kind: DebtEntry['kind'], input: DebtChargeInput): Promise<Mutation<DebtEntryResult>> {
    // Un abono siempre es dinero: o se anota el movimiento o se enlaza uno.
    if (kind === 'payment' && input.transactionId === undefined && input.accountId === undefined) {
      throw new DomainError('not_found', { entity: 'account', field: 'accountId' });
    }
    const workspaceId = await workspaceOf(id);
    return mutate(deps, workspaceId, kind === 'payment' ? 'debts.addPayment' : 'debts.addCharge', async (ctx) => {
      const debt = await requireDebt(ctx.tx, id);
      if (debt.settledAt !== null) throw new DomainError('debt_settled', { debtId: id });
      const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
      if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
      const added = await addEntry(ctx, ws, debt, kind, input);
      const linked = input.transactionId !== undefined;
      await record(ctx, debt, {
        action: linked ? 'edit' : 'create',
        message: linked
          ? kind === 'payment' ? 'audit.debt.link_payment' : 'audit.debt.link_charge'
          : kind === 'payment' ? 'audit.debt.payment' : 'audit.debt.charge',
        accountId: added.movement?.accountId ?? null,
        params: { name: debt.name, side: debt.side, amountMinor: added.amountMinor, date: added.date, ...(added.movement ? { seq: added.movement.seq } : {}) },
        changes: added.changes,
      });
      const after = await requireDebt(ctx.tx, id);
      if (kind === 'payment') warnOverpaid(ctx, after);
      else if (debt.side === 'owed') await warnCreditLimit(ctx, workspaceId, debt.contactId);
      const entry = (await loadEntries(ctx.tx, id)).find((e) => e.id === added.entryId)!;
      return { debt: after, entry, transaction: added.movement };
    });
  }

  return {
    async list(workspaceId, opts = {}) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return loadDebts(tx, { workspaceId, includeSettled: opts.includeSettled ?? false, ...(opts.side === undefined ? {} : { side: opts.side }) });
      });
    },

    async get(id) {
      return readTx(deps, async (tx) => ({ ...(await requireDebt(tx, id)), entries: await loadEntries(tx, id) }));
    },

    async create(input) {
      const contactId = input.contactId ?? null;
      const notes = cleanNote(input.notes);
      const dueDate = input.dueDate ?? null;
      if (dueDate !== null) assertDate(dueDate, { field: 'dueDate' });
      if (input.side !== 'owe' && input.side !== 'owed') throw new DomainError('debt_side_mismatch', { side: input.side });
      return mutate(deps, input.workspaceId, 'debts.create', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, input.workspaceId);
        if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId: input.workspaceId });
        const { debt, changes } = await insertDebt(ctx, ws, { side: input.side, name: input.name, contactId, notes, dueDate });
        const added = input.initial === undefined ? null : await addEntry(ctx, ws, debt, 'charge', input.initial);
        await record(ctx, debt, {
          action: 'create',
          message: 'audit.debt.create',
          accountId: added?.movement?.accountId ?? null,
          params: { name: debt.name, side: input.side, ...(added ? { amountMinor: added.amountMinor } : {}) },
          changes: [...changes, ...(added?.changes ?? [])],
        });
        if (added !== null && input.side === 'owed') await warnCreditLimit(ctx, input.workspaceId, contactId);
        return requireDebt(ctx.tx, debt.id);
      });
    },

    async totals(workspaceId, opts = {}) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return debtTotals(tx, workspaceId, opts);
      });
    },

    async chargeContact({ workspaceId, side, contactId, dueDate, ...charge }) {
      if (side !== 'owe' && side !== 'owed') throw new DomainError('debt_side_mismatch', { side });
      if (dueDate != null) assertDate(dueDate, { field: 'dueDate' });
      return mutate(deps, workspaceId, 'debts.chargeContact', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        const who = currentOption(ws, contactId);
        assertOption(ws, 'contact', who);
        const open = await openDebtOf(ctx.tx, workspaceId, side, who);
        const { debt, changes } = open === null ? await insertDebt(ctx, ws, { side, contactId: who, dueDate: dueDate ?? null }) : { debt: open, changes: [] };
        const added = await addEntry(ctx, ws, debt, 'charge', charge as DebtMovementInput | DebtPlainInput);
        await record(ctx, debt, {
          action: 'create',
          message: open === null ? 'audit.debt.create' : 'audit.debt.charge',
          accountId: added.movement?.accountId ?? null,
          params: { name: debt.name, side, amountMinor: added.amountMinor, date: added.date, ...(added.movement ? { seq: added.movement.seq } : {}) },
          changes: [...changes, ...added.changes],
        });
        if (side === 'owed') await warnCreditLimit(ctx, workspaceId, who);
        return { debt: await requireDebt(ctx.tx, debt.id), entry: (await loadEntries(ctx.tx, debt.id)).find((e) => e.id === added.entryId)!, transaction: added.movement };
      });
    },

    async update(id, patch) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'debts.update', async (ctx) => {
        const debt = await requireDebt(ctx.tx, id);
        const name = patch.name === undefined ? debt.name : cleanDebtName(patch.name);
        const notes = patch.notes === undefined ? debt.notes : cleanNote(patch.notes);
        const dueDate = patch.dueDate === undefined ? debt.dueDate : patch.dueDate;
        if (dueDate !== null) assertDate(dueDate, { field: 'dueDate' });
        const contactId = patch.contactId === undefined ? debt.contactId : patch.contactId;
        if (contactId !== debt.contactId) assertOption(await loadWorkspaceContext(ctx.tx, workspaceId), 'contact', contactId);
        const changes = [
          { path: 'name', old: debt.name, new: name },
          { path: 'notes', old: debt.notes, new: notes },
          { path: 'due_date', old: debt.dueDate, new: dueDate },
          { path: 'contact_option_id', old: debt.contactId, new: contactId },
        ]
          .filter((c) => c.old !== c.new)
          .map((c) => ({ entityId: id, ...c }));
        if (changes.length === 0) return debt;
        await ctx.tx.run('UPDATE debts SET name = ?, notes = ?, due_date = ?, contact_option_id = ?, updated_at = ? WHERE id = ?', [
          name,
          notes,
          dueDate,
          contactId,
          ctx.clock.now().toISOString(),
          id,
        ]);
        ctx.touch('debts');
        await record(ctx, debt, { action: 'edit', message: 'audit.debt.edit', params: { name }, changes });
        return requireDebt(ctx.tx, id);
      });
    },

    addCharge: (id, input) => add(id, 'charge', input),
    addPayment: (id, input) => add(id, 'payment', input),

    async voidEntry(entryId) {
      const row = await deps.driver.get<{ debt_id: string }>('SELECT debt_id FROM debt_entries WHERE id = ?', [entryId]);
      if (!row) throw new DomainError('not_found', { entity: 'debt_entry', id: entryId });
      const workspaceId = await workspaceOf(row.debt_id);
      return mutate(deps, workspaceId, 'debts.voidEntry', async (ctx) => {
        const debt = await requireDebt(ctx.tx, row.debt_id);
        if (debt.settledAt !== null) throw new DomainError('debt_settled', { debtId: debt.id });
        const entry = (await ctx.tx.get<DebtEntryRecord>(`SELECT ${selectColumns('debt_entries')} FROM debt_entries WHERE id = ?`, [entryId]))!;
        if (entry.voided_at !== null) throw new DomainError('already_voided', { id: entryId });
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), [entry.date]);
        // El cargo de una factura (o el abono de una nota de crédito) se deshace anulándola, con su motivo.
        const invoice = await ctx.tx.get<{ id: string }>("SELECT id FROM invoices WHERE debt_entry_id = ? AND status = 'issued'", [entryId]);
        if (invoice) throw new DomainError('invoice_issued', { invoiceId: invoice.id });
        const line = (await loadEntries(ctx.tx, debt.id)).find((e) => e.id === entryId)!;
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE debt_entries SET voided_at = ? WHERE id = ?', [now, entryId]);
        ctx.touch('debt_entries');
        await releaseVouchers(ctx, { debtEntryId: entryId });
        await record(ctx, debt, {
          action: 'void',
          message: line.kind === 'payment' ? 'audit.debt.void_payment' : 'audit.debt.void_charge',
          accountId: line.movement?.accountId ?? null,
          params: { name: debt.name, side: debt.side, amountMinor: line.amountMinor, date: line.date },
          changes: [{ entityId: debt.id, path: `entry:${entryId}`, old: 'active', new: 'voided' }],
        });
        return requireDebt(ctx.tx, debt.id);
      });
    },

    async settle(id, as) {
      if (as !== 'paid' && as !== 'forgiven') throw new RangeError(`cierre de deuda inválido: ${String(as)}`);
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'debts.settle', async (ctx) => {
        const debt = await requireDebt(ctx.tx, id);
        if (debt.settledAt !== null) throw new DomainError('debt_settled', { debtId: id });
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE debts SET settled_at = ?, settled_as = ?, updated_at = ? WHERE id = ?', [now, as, now, id]);
        ctx.touch('debts');
        if (debt.scheduleIds.length > 0) {
          // Misma marca que settled_at: así reopen sabe cuáles terminó este cierre y cuáles ya estaban terminados.
          await ctx.tx.run('UPDATE schedules SET ended_at = ?, updated_at = ? WHERE debt_id = ? AND ended_at IS NULL', [now, now, id]);
          ctx.touch('schedules');
        }
        await record(ctx, debt, {
          action: 'settle',
          message: as === 'paid' ? 'audit.debt.paid' : 'audit.debt.forgiven',
          params: { name: debt.name, side: debt.side, balanceMinor: debt.balanceMinor, schedules: debt.scheduleIds.length },
          changes: [
            { entityId: id, path: 'settled_as', old: null, new: as },
            ...debt.scheduleIds.map((s) => ({ entityId: s, path: 'ended_at', old: null, new: now })),
          ],
        });
        return { debt: await requireDebt(ctx.tx, id), endedScheduleIds: debt.scheduleIds };
      });
    },

    async reopen(id) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'debts.reopen', async (ctx) => {
        const debt = await requireDebt(ctx.tx, id);
        if (debt.settledAt === null) throw new DomainError('debt_not_settled', { debtId: id });
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE debts SET settled_at = NULL, settled_as = NULL, updated_at = ? WHERE id = ?', [now, id]);
        ctx.touch('debts');
        const ended = await ctx.tx.all<{ id: string }>('SELECT id FROM schedules WHERE debt_id = ? AND ended_at = ? ORDER BY created_at, id', [
          id,
          debt.settledAt,
        ]);
        for (const { id: scheduleId } of ended) {
          await ctx.tx.run('UPDATE schedules SET ended_at = NULL, updated_at = ? WHERE id = ?', [now, scheduleId]);
          ctx.touch('schedules');
          // Como al reanudar una pausa: lo que cayó con la deuda cerrada no se reclama ahora.
          await skipIdleDates(ctx, await requireSchedule(ctx.tx, scheduleId), localDay(debt.settledAt), ctx.clock.today());
        }
        await record(ctx, debt, {
          action: 'reopen',
          message: 'audit.debt.reopen',
          params: { name: debt.name, side: debt.side, schedules: ended.length },
          changes: [
            { entityId: id, path: 'settled_as', old: debt.settledAs, new: null },
            ...ended.map((s) => ({ entityId: s.id, path: 'ended_at', old: debt.settledAt, new: null })),
          ],
        });
        return { debt: await requireDebt(ctx.tx, id), resumedScheduleIds: ended.map((s) => s.id) };
      });
    },
  };
}

