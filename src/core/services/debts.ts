// Deudas (docs/PLAN-0.2.md §2): lo que debo y lo que me deben. Una deuda es una libreta con alguien: cargos que
// la suben y abonos que la bajan. Su saldo nunca se guarda, siempre se suma:
//   - una línea sin movimiento (fiado: no se movió dinero) cuenta por su monto;
//   - una línea con movimiento cuenta lo que diga el movimiento, o la parte indicada si el resto son intereses,
//     y nunca más que el movimiento si después se rebaja;
//   - no cuenta si se anuló, si su movimiento está anulado o si le cambiaron el sentido.
// Así, anular un pago devuelve la deuda sola y restaurarlo la vuelve a bajar.
import { DomainError } from '../errors';
import { MAX_MINOR, Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type DebtEntryRecord, type DebtRecord } from '../sql/rows';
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
  /** Parte del movimiento que no va a la deuda (intereses, mora). */
  interestMinor: Minor;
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
const AMOUNT = `(CASE WHEN t.id IS NULL THEN e.amount_minor WHEN e.amount_minor IS NULL THEN t.amount_minor
  ELSE MIN(e.amount_minor, t.amount_minor) END)`;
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
    `SELECT ${selectColumns('debt_entries', 'e')}, ${COUNTS} AS counts, ${AMOUNT} AS amount,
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
      interestMinor: movement === null ? 0 : movement.amountMinor - amountMinor,
      movement,
    };
  });
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

const invalidAmount = (amount: unknown, more: Record<string, unknown> = {}) => new DomainError('invalid_amount', { amount, ...more });

/** Monto de una línea: entero y mayor que cero (una deuda no se mueve con cero). */
function assertPositive(amount: unknown): asserts amount is Minor {
  if (!Money.isValidAmount(amount) || amount === 0) throw invalidAmount(amount);
}

/** La parte que va a la deuda, tal como se guarda: null si es todo el movimiento. */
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
      },
    })),
  };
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

type LinkedRow = { id: string; workspace_id: string; account_id: string; seq: number; kind: string; direction: string; amount_minor: number; date: string; description: string; status: string; debt_id: string | null };

/** Un movimiento que puede servir de línea de esta deuda, o el porqué de que no. */
async function requireLinkable(tx: SqlExecutor, debt: DebtSummary, kind: DebtEntry['kind'], transactionId: Id): Promise<DebtEntryMovement> {
  const r = await tx.get<LinkedRow>(
    `SELECT t.id, t.workspace_id, t.account_id, t.seq, t.kind, t.direction, t.amount_minor, t.date, t.description, t.status,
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

/** Añade una línea a la deuda, con su movimiento si hace falta. Sin historial: lo escribe quien llama. */
export async function addEntry(ctx: UowCtx, ws: WorkspaceContext, debt: DebtSummary, kind: DebtEntry['kind'], input: DebtChargeInput): Promise<AddedEntry> {
  const note = cleanNote(input.note);
  let movement: DebtEntryMovement | null = null;
  let amountMinor: Minor | null;
  let date: IsoDate;
  let changes: AuditRecordInput['changes'] = [];
  let categoryOptionId: Id | null = null;
  if (input.transactionId !== undefined) {
    movement = await requireLinkable(ctx.tx, debt, kind, input.transactionId);
    amountMinor = principalToStore(movement.amountMinor, input.principalMinor);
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
    } else {
      const values = withContact(ws, debt.contactId, input.values);
      amountMinor = principalToStore(input.amountMinor, input.principalMinor);
      const inserted = await insertMovements(ctx, ws, [
        {
          accountId: input.accountId,
          kind: debtMovementKind(debt.side, kind),
          amountMinor: input.amountMinor,
          date,
          description: input.description ?? debt.name,
          ...(values === undefined ? {} : { values }),
        },
      ]);
      movement = movementOf(inserted.items[0]![0]!);
      changes = inserted.changes;
    }
  }
  const added = await insertDebtEntries(ctx, [{ debtId: debt.id, kind, amountMinor, date, note, transactionId: movement?.id ?? null, categoryOptionId }]);
  return {
    entryId: added.ids[0]!,
    movement,
    changes: [...added.changes, ...changes],
    amountMinor: amountMinor ?? movement!.amountMinor,
    date,
  };
}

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
        assertOption(ws, 'contact', contactId);
        const name = cleanDebtName(input.name ?? (contactId === null ? undefined : ws.options.get(contactId)?.label));
        const now = ctx.clock.now().toISOString();
        const id = ctx.ids.next();
        await ctx.tx.run(
          insertSql('debts'),
          recordValues('debts', {
            id,
            workspace_id: input.workspaceId,
            side: input.side,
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
        const debt = await requireDebt(ctx.tx, id);
        const added = input.initial === undefined ? null : await addEntry(ctx, ws, debt, 'charge', input.initial);
        await record(ctx, debt, {
          action: 'create',
          message: 'audit.debt.create',
          accountId: added?.movement?.accountId ?? null,
          params: { name, side: input.side, ...(added ? { amountMinor: added.amountMinor } : {}) },
          changes: [{ entityId: id, path: '*', new: { side: input.side, name, notes, dueDate, ...(contactId === null ? {} : { contactId }) } }, ...(added?.changes ?? [])],
        });
        return requireDebt(ctx.tx, id);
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
        const line = (await loadEntries(ctx.tx, debt.id)).find((e) => e.id === entryId)!;
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE debt_entries SET voided_at = ? WHERE id = ?', [now, entryId]);
        ctx.touch('debt_entries');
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

