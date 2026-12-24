// Deudas (docs/PLAN-0.2.md §2): lo que debo y lo que me deben. Una deuda es una libreta con alguien: cargos que
// la suben y abonos que la bajan. Su saldo nunca se guarda, siempre se suma:
//   - una línea sin movimiento (fiado: no se movió dinero) cuenta por su monto;
//   - una línea con movimiento cuenta lo que diga el movimiento más lo que se le retuvo (quien paga 102.60 y retiene
//     15.40 salda 118), o la parte indicada si el resto son intereses, y nunca más que eso si después se rebaja;
//   - no cuenta si se anuló, si su movimiento está anulado o si le cambiaron el sentido.
// Así, anular un pago devuelve la deuda sola y restaurarlo la vuelve a bajar.
import { debtOutlook, debtPlan, MAX_STEPS, type DebtOutlook } from '../debt-path';
import { DomainError } from '../errors';
import { MAX_MINOR, Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, parseTaxes, recordValues, selectColumns, type DebtEntryRecord } from '../sql/rows';
import { resolveTaxes, taxRejected, type TaxInput } from '../tax-math';
import type {
  Debt,
  DebtEntry,
  DebtSide,
  DebtSummary,
  FieldValues,
  Id,
  InvoiceKind,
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
import { sameContactSql } from './contact-store';
import { AMOUNT, COUNTS, debtTotals, insertDebtEntries, loadDebtStatus, noteDebtCleared, reopenDebt, requireDebt, warnOverpaid, WITHHELD, type DebtStatus, type NewDebtEntry } from './debt-store';
import { localDay, loadOccurrences, loadSchedules, marks, openDates, rowsOf } from './schedule-store';
import { creditVoucherWarning } from './taxes';
import { insertMovements } from './transactions';
import {
  assertDate,
  assertMaxLength,
  loadWorkspaceContext,
  MAX_LABEL_LENGTH,
  MAX_NOTES_LENGTH,
  type WorkspaceContext,
} from './validation';
import { assertIssuedFree, insertVouchers, releaseVouchers, requireVoucherNumber, unreleaseVouchers } from './voucher-store';
import { requireWorkspace } from './workspaces';

/** Los libros suman con esta misma definición (core/books/facts.ts). */
export { AMOUNT as DEBT_LINE_AMOUNT, COUNTS as DEBT_LINE_COUNTS } from './debt-store';
export { debtTotals, insertDebtEntries, loadDebts, loadLedgers, noteDebtCleared, requireDebt, warnOverpaid, type DebtLedger, type DebtStatus, type NewDebtEntry } from './debt-store';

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
  /** La factura de este cargo, o la nota de crédito de este abono. Se anula desde ella. */
  invoice: { id: Id; kind: InvoiceKind; number: number | null } | null;
  /** Impuestos de un cargo sin movimiento. Con movimiento, son los suyos. */
  taxes: TaxAmount[];
  movement: DebtEntryMovement | null;
}
export interface DebtDetail extends DebtStatus {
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
  /** Cuánto falta para llegar a cero: las que van en cuotas, con su última fecha si se puede saber, y lo de cada lado. */
  outlook(workspaceId: Id): Promise<DebtOutlook>;
  /** Abiertas primero (por lo que vence antes, contando sus facturas) y luego las cerradas si se piden. */
  list(workspaceId: Id, opts?: { side?: DebtSide; includeSettled?: boolean }): Promise<DebtStatus[]>;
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
  /** La vuelta atrás de `voidEntry`: la línea vuelve a contar, con el comprobante que se quedó sin nada al anularla. */
  restoreEntry(entryId: Id): Promise<Mutation<DebtSummary>>;
  /** Cierra la deuda. Termina los fijos que la pagaban y devuelve cuáles. «Pagada» con saldo: `debt_has_balance`. */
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
  invoice_id: Id | null;
  invoice_kind: string | null;
  invoice_number: number | null;
};

async function loadEntries(tx: SqlExecutor, debtId: Id): Promise<DebtLine[]> {
  const rows = await tx.all<EntryRow>(
    `SELECT ${selectColumns('debt_entries', 'e')}, ${COUNTS} AS counts, ${AMOUNT} AS amount, ${WITHHELD} AS withheld,
       (SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor)) FROM debt_entry_taxes x WHERE x.debt_entry_id = e.id) AS taxes,
       t.account_id AS t_account, t.seq AS t_seq, t.kind AS t_kind, t.amount_minor AS t_amount, t.date AS t_date,
       t.description AS t_description, t.status AS t_status, i.id AS invoice_id, i.kind AS invoice_kind, i.number AS invoice_number
     FROM debt_entries e JOIN debts d ON d.id = e.debt_id LEFT JOIN transactions t ON t.id = e.transaction_id LEFT JOIN invoices i ON i.debt_entry_id = e.id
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
      invoice: r.invoice_id === null ? null : { id: r.invoice_id, kind: r.invoice_kind as InvoiceKind, number: r.invoice_number === null ? null : Number(r.invoice_number) },
      taxes: parseTaxes(r.taxes),
      movement,
    };
  });
}

const SAME_CONTACT = sameContactSql('contact');

/**
 * La libreta abierta de un contacto. Es una por lado; si alguien tiene varias, la que ya lleve facturas, luego la que
 * no se paga con un fijo (un préstamo por cuotas es otra cosa) y luego la más vieja.
 */
const BOOK_FIRST = `EXISTS (SELECT 1 FROM debt_entries e JOIN invoices i ON i.debt_entry_id = e.id WHERE e.debt_id = d.id AND i.status = 'issued') DESC,
       EXISTS (SELECT 1 FROM schedules s WHERE s.debt_id = d.id AND s.ended_at IS NULL), d.created_at, d.id`;
export async function openDebtOf(tx: SqlExecutor, workspaceId: Id, side: DebtSide, contactId: Id): Promise<DebtSummary | null> {
  const r = await tx.get<{ id: Id }>(
    `SELECT d.id FROM debts d WHERE d.workspace_id = :ws AND d.side = :side AND d.settled_at IS NULL AND d.contact_option_id IN ${SAME_CONTACT}
     ORDER BY ${BOOK_FIRST} LIMIT 1`,
    { ws: workspaceId, side, contact: contactId },
  );
  return r ? requireDebt(tx, r.id) : null;
}
/** Todas las suyas en una lectura y, de cada lado, la que daría `openDebtOf`. */
export async function booksOf(tx: SqlExecutor, contactId: Id): Promise<{ ids: Id[]; chargeTo: Record<DebtSide, Id | null> }> {
  const rows = await tx.all<{ id: Id; side: DebtSide; open: number }>(
    `SELECT d.id, d.side, d.settled_at IS NULL AS open FROM debts d WHERE d.contact_option_id IN ${SAME_CONTACT} ORDER BY ${BOOK_FIRST}`,
    { contact: contactId },
  );
  const first = (side: DebtSide) => rows.find((r) => r.side === side && Number(r.open) === 1)?.id ?? null;
  return { ids: rows.map((r) => r.id), chargeTo: { owed: first('owed'), owe: first('owe') } };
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
export async function assertDebtCapacity(tx: SqlExecutor, workspaceId: Id, added: Minor): Promise<void> {
  const row = await tx.get<{ over: number }>(
    `SELECT (COALESCE(SUM(e.amount_minor), 0) + ?) > ? AS over FROM debt_entries e JOIN debts d ON d.id = e.debt_id
     WHERE d.workspace_id = ? AND e.transaction_id IS NULL`,
    [added, MAX_MINOR, workspaceId],
  );
  if (Number(row?.over ?? 0) !== 0) throw invalidAmount(added, { reason: 'workspace_total_too_large', max: MAX_MINOR });
}

export const cleanNote = (note: unknown): string => {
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
export function assertOption(ws: WorkspaceContext, role: 'contact' | 'category', optionId: Id | null): void {
  if (optionId === null) return;
  const option = ws.options.get(optionId);
  const field = option && ws.fields.get(option.field_id);
  if (!field || field.role !== role) throw new DomainError('not_found', { entity: role, id: optionId });
  if (option.deactivated_at !== null) throw new DomainError('option_inactive', { fieldId: field.id, optionId });
}

/** El movimiento de una deuda lleva su contacto, para que informes y filtros por persona lo encuentren. */
export function withContact(ws: WorkspaceContext, contactId: Id | null, values: FieldValues | undefined): FieldValues | undefined {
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

export interface AddedEntry {
  entryId: Id;
  movement: DebtEntryMovement | null;
  changes: AuditRecordInput['changes'];
  amountMinor: Minor;
  date: IsoDate;
}

const withheldIn = (ws: WorkspaceContext, taxes: readonly TaxAmount[]): Minor =>
  Money.sum(taxes.filter((x) => ws.taxes.get(x.taxId)?.kind === 'withholding').map((x) => x.amountMinor));

/** Añade una línea a la deuda, con su movimiento si hace falta. Sin historial: lo escribe quien llama. Con `invoices`, un abono va primero a esas facturas. */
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
    const twice = side === 'received' && voucher !== null ? await creditVoucherWarning(ctx.tx, debt.workspaceId, debt.id, added.ids[0]!, voucher) : null;
    if (twice !== null) ctx.warn(twice);
  }
  return {
    entryId: added.ids[0]!,
    movement,
    changes: [...added.changes, ...changes],
    amountMinor: amountMinor ?? movement!.amountMinor + withheldMinor,
    date,
  };
}

/** Valida y escribe una deuda sin líneas, dentro de la transacción de quien llama. Sin historial: devuelve sus líneas. */
export async function insertDebt(
  ctx: UowCtx,
  ws: WorkspaceContext,
  input: { side: DebtSide; contactId?: Id | null; name?: string | undefined; notes?: string; dueDate?: IsoDate | null },
): Promise<{ debt: DebtSummary; changes: AuditRecordInput['changes'] }> {
  const { side, contactId = null, notes = '', dueDate = null } = input;
  assertOption(ws, 'contact', contactId);
  const name = cleanDebtName(input.name ?? (contactId === null ? undefined : ws.options.get(contactId)?.label));
  const now = ctx.clock.now().toISOString();
  const id = ctx.ids.next();
  await ctx.tx.run(
    insertSql('debts'),
    recordValues('debts', {
      id, workspace_id: ws.workspace.id, side, name, notes, due_date: dueDate, settled_at: null, settled_as: null, created_at: now, updated_at: now,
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

/** Las líneas que cuentan de unas deudas, con lo que se movió entero: lo que falta hasta el monto fueron intereses. */
async function loadPlanLines(tx: SqlExecutor, debtIds: readonly Id[]) {
  return tx.all<{ debt_id: Id; kind: string; date: IsoDate; amount: number; total: number | null; schedule_id: Id | null }>(
    `SELECT e.debt_id, e.kind, COALESCE(t.date, e.date) AS date, ${AMOUNT} AS amount, t.amount_minor + ${WITHHELD} AS total,
       (SELECT o.schedule_id FROM schedule_occurrences o WHERE o.transaction_id = t.id) AS schedule_id
     FROM debt_entries e JOIN debts d ON d.id = e.debt_id LEFT JOIN transactions t ON t.id = e.transaction_id
     WHERE e.debt_id IN (${marks(debtIds.length)}) AND ${COUNTS} ORDER BY COALESCE(t.date, e.date), e.id`,
    [...debtIds],
  );
}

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
      await noteDebtCleared(ctx, after, debt);
      const entry = (await loadEntries(ctx.tx, id)).find((e) => e.id === added.entryId)!;
      return { debt: after, entry, transaction: added.movement };
    });
  }

  return {
    async outlook(workspaceId) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const today = deps.clock.today();
        const debts = await loadDebtStatus(tx, { workspaceId, includeSettled: true }, today);
        const alive = new Set(debts.filter((d) => d.settledAt === null && d.balanceMinor > 0 && d.scheduleIds.length > 0).map((d) => d.id));
        const schedules = alive.size === 0 ? [] : (await loadSchedules(tx, workspaceId, { includeEnded: false })).filter((s) => s.debtId !== null && alive.has(s.debtId));
        const rows = schedules.length === 0 ? new Map() : await loadOccurrences(tx, { workspaceId });
        const lines = schedules.length === 0 ? [] : await loadPlanLines(tx, [...alive]);
        const plans = debts.flatMap((d) => {
          const own = schedules.filter((s) => s.debtId === d.id);
          const [s] = own;
          if (s === undefined) return [];
          const mine = lines.filter((l) => l.debt_id === d.id);
          const ids = new Set(own.map((x) => x.id));
          return [
            debtPlan(
              {
                debtId: d.id, name: d.name, side: d.side, contactId: d.contactId, chargedMinor: d.chargedMinor, paidMinor: d.paidMinor, balanceMinor: d.balanceMinor,
                schedules: own.map((x) => ({ id: x.id, amountMinor: x.amountMinor, paused: x.pausedAt !== null })),
                startDate: mine.find((l) => l.kind === 'charge')?.date ?? s.rule.startDate,
                // La cuota es la que apuntó su fijo o, si se anotó a mano, la del mismo monto. Un abono suelto no es una cuota.
                installments: mine
                  .filter((l) => l.kind === 'payment' && l.total !== null && ((l.schedule_id !== null && ids.has(l.schedule_id)) || Number(l.total) === s.amountMinor))
                  .map((l) => ({ date: l.date, totalMinor: Number(l.total), principalMinor: Number(l.amount) })),
                dates: s.pausedAt === null ? openDates(s, rowsOf(rows, s.id), MAX_STEPS + 1) : [],
                finite: s.rule.maxTimes !== null || s.rule.endDate !== null,
              },
              today,
            ),
          ];
        });
        return debtOutlook(debts.map((d) => ({ ...d, open: d.settledAt === null })), plans, today);
      });
    },

    async list(workspaceId, opts = {}) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return loadDebtStatus(tx, { workspaceId, includeSettled: opts.includeSettled ?? false, ...(opts.side === undefined ? {} : { side: opts.side }) }, deps.clock.today());
      });
    },

    async get(id) {
      return readTx(deps, async (tx) => {
        const [debt] = await loadDebtStatus(tx, { ids: [id] }, deps.clock.today());
        if (debt === undefined) throw new DomainError('not_found', { entity: 'debt', id });
        return { ...debt, entries: await loadEntries(tx, id) };
      });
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
        if (contactId !== debt.contactId) {
          assertOption(await loadWorkspaceContext(ctx.tx, workspaceId), 'contact', contactId);
          // Una factura emitida es de quien la recibió: su cuenta no puede ser de otro.
          const invoice = await ctx.tx.get<{ id: Id }>("SELECT i.id FROM invoices i JOIN debt_entries e ON e.id = i.debt_entry_id WHERE e.debt_id = ? AND i.status = 'issued' LIMIT 1", [id]);
          if (invoice) throw new DomainError('invoice_issued', { reason: 'debt_contact', invoiceId: invoice.id });
        }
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
        // El cargo de una factura (o el abono de una nota de crédito) se deshace anulándola, con su motivo.
        const invoice = await ctx.tx.get<{ id: string; number: number }>("SELECT id, number FROM invoices WHERE debt_entry_id = ? AND status = 'issued'", [entryId]);
        if (invoice) throw new DomainError('invoice_issued', { reason: 'debt_line', invoiceId: invoice.id, number: invoice.number });
        // La fecha que vale es la del movimiento: la de la línea se queda vieja cuando se corrige.
        const line = (await loadEntries(ctx.tx, debt.id)).find((e) => e.id === entryId)!;
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), [line.date]);
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE debt_entries SET voided_at = ? WHERE id = ?', [now, entryId]);
        ctx.touch('debt_entries');
        const papers = await releaseVouchers(ctx, { debtEntryId: entryId });
        await record(ctx, debt, {
          action: 'void',
          message: line.kind === 'payment' ? 'audit.debt.void_payment' : 'audit.debt.void_charge',
          accountId: line.movement?.accountId ?? null,
          params: { name: debt.name, side: debt.side, amountMinor: line.amountMinor, date: line.date },
          changes: [{ entityId: debt.id, path: `entry:${entryId}`, old: 'active', new: 'voided' }, ...papers],
        });
        return requireDebt(ctx.tx, debt.id);
      });
    },

    async restoreEntry(entryId) {
      const row = await deps.driver.get<{ debt_id: string }>('SELECT debt_id FROM debt_entries WHERE id = ?', [entryId]);
      if (!row) throw new DomainError('not_found', { entity: 'debt_entry', id: entryId });
      const workspaceId = await workspaceOf(row.debt_id);
      return mutate(deps, workspaceId, 'debts.restoreEntry', async (ctx) => {
        const debt = await requireDebt(ctx.tx, row.debt_id);
        if (debt.settledAt !== null) throw new DomainError('debt_settled', { debtId: debt.id });
        const entry = (await ctx.tx.get<DebtEntryRecord>(`SELECT ${selectColumns('debt_entries')} FROM debt_entries WHERE id = ?`, [entryId]))!;
        if (entry.voided_at === null) throw new DomainError('not_voided', { id: entryId });
        const other = entry.transaction_id === null ? undefined : await ctx.tx.get<{ debt_id: Id }>('SELECT debt_id FROM debt_entries WHERE transaction_id = ? AND voided_at IS NULL', [entry.transaction_id]);
        if (other) throw new DomainError('debt_transaction_linked', { transactionId: entry.transaction_id, debtId: other.debt_id });
        const before = (await loadEntries(ctx.tx, debt.id)).find((e) => e.id === entryId)!;
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), [before.date]);
        await ctx.tx.run('UPDATE debt_entries SET voided_at = NULL WHERE id = ?', [entryId]);
        ctx.touch('debt_entries');
        const papers = await unreleaseVouchers(ctx, workspaceId, { debtEntryId: entryId }, entry.voided_at);
        await record(ctx, debt, {
          action: 'restore',
          message: before.kind === 'payment' ? 'audit.debt.restore_payment' : 'audit.debt.restore_charge',
          accountId: before.movement?.accountId ?? null,
          params: { name: debt.name, side: debt.side, amountMinor: before.amountMinor, date: before.date },
          changes: [{ entityId: debt.id, path: `entry:${entryId}`, old: 'voided', new: 'active' }, ...papers],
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
        // «Pagada» con saldo haría desaparecer dinero sin decir a dónde fue: o se abona o se perdona el resto.
        // Lo que se retuvo al pagar ya está descontado: el saldo lo cuenta como pagado.
        if (as === 'paid' && debt.balanceMinor > 0) {
          throw new DomainError('debt_has_balance', { debtId: id, balanceMinor: debt.balanceMinor });
        }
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
        // Lo que quedó al cerrarla (perdonado, o pagado de más) es un asiento de ese día: primero se reabre el periodo.
        if (debt.balanceMinor !== 0) assertOpenDates(await closedThrough(ctx.tx, workspaceId), [localDay(debt.settledAt!)], { debtId: id });
        const { scheduleIds, changes } = await reopenDebt(ctx, debt);
        await record(ctx, debt, {
          action: 'reopen',
          message: 'audit.debt.reopen',
          params: { name: debt.name, side: debt.side, schedules: scheduleIds.length },
          changes,
        });
        return { debt: await requireDebt(ctx.tx, id), resumedScheduleIds: scheduleIds };
      });
    },
  };
}

