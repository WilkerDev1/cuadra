// Movimientos (ARCHITECTURE.md 3.5): entradas, salidas, transferencias y saldo inicial.
//
// Reglas que este módulo hace cumplir (4.1):
// - I-6  un único saldo inicial por cuenta en toda su vida (se edita, se anula y se restaura).
// - I-7  seq por cuenta reservado con UPDATE … RETURNING en la misma transacción del INSERT: sin huecos,
//        sin reutilización; la cuenta y el seq de un movimiento no cambian nunca.
// - I-9  una transferencia son dos filas out/in con el mismo grupo; editar o anular afecta a las dos.
// - I-10 un guardado = una transacción SQL + como mucho una acción de historial (mutate).
// Todo error previsible sale como DomainError ANTES de escribir: nunca dejamos que un UNIQUE o un CHECK
// del esquema llegue como SqlError.
import type { FillContext, Habit } from '../autofill';
import { DomainError, isDomainError, type ErrorCode } from '../errors';
import { looksLikeVoucher } from '../fiscal/voucher';
import { batchBalanced } from '../facts';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { Money } from '../money';
import { paperSum, type PaperItem, type PaperMode } from '../paper-sum';
import type { Pace } from '../pace';
import { ROWS_PER_TRIP, runSeries, type SqlExecutor, type SqlStep } from '../ports';
import {
  fieldValueToRecord,
  groupFieldValues,
  insertSql,
  jsonObjectSql,
  multiInsertSteps,
  parseTaxes,
  recordValues,
  selectColumns,
  taxesJsonSql,
  toJson,
  toTransaction,
  type BatchRecord,
  type FieldValueRecord,
  type TransactionRecord,
  type TransactionTaxRecord,
} from '../sql/rows';
import { followsRates, readBreakdown, rescaleTaxes, resolveTaxes, sameTaxes, taxInForce, taxRejected, type TaxInput } from '../tax-math';
import { statementOfRowSql, toStatementMark } from '../sql/statements';
import { buildSearchText, escapeLike, normalizeSearch } from '../text';
import type {
  AuditEntry,
  Batch,
  Direction,
  FieldValue,
  FieldValues,
  Id,
  IsoDate,
  Minor,
  Mutation,
  TaxAmount,
  Transaction,
  TxKind,
  Warning,
} from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { lastValuesOf, loadFillContext, loadHabits } from './habits';
import { kinSql, receiptHeadSql } from './receipts';
import { OPENING_DESCRIPTION, type OpeningInput } from './accounts';
import { diffTransaction, transactionHistory, type AuditRecordInput } from './audit';
import type { ControlMeta } from './batch-paper';
import { accountMoney } from './balances';
import { applyEffects, applyRules, inheritLinks, linksOf, NO_LINKS, rulesFor, type MovementLinks } from './movement-guard';
import {
  assertAccount,
  assertAmount,
  assertDate,
  assertLeg,
  assertMaxLength,
  assertWorkspaceCapacity,
  computeWarnings,
  createValidationService,
  draftLegs,
  fieldValueEquals,
  loadWorkspaceContext,
  loadWorkspaceContextByAccount,
  MAX_NOTES_LENGTH,
  lowBalance,
  normalizeValues,
  parseWorkspaceContext,
  resolveForeignAccounts,
  sumAmountsOrThrow,
  voucherWarnings,
  workspaceContextColumnsSql,
  type Contribution,
  type Leg,
  type WarnItem,
  type WorkspaceContext,
  type WorkspaceContextRow,
} from './validation';
import { canonicalVouchers, insertVouchers, syncVouchers, vouchersOf } from './voucher-store';

export interface TxDraft {
  accountId: Id;
  kind: 'income' | 'expense';
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  notes?: string;
  values?: FieldValues;
  /**
   * ITBIS que va dentro del monto y retenciones que se le descontaron. Sin montos se calculan con su tasa; con ellos,
   * el recibo manda (ver core/tax-math). `amountMinor` es siempre lo que se movió de verdad.
   */
  taxes?: readonly TaxInput[];
}
export interface TransferDraft {
  fromAccountId: Id;
  toAccountId: Id;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
  notes?: string;
  values?: FieldValues;
}
/** Una parte de un recibo dividido. */
export interface SplitPartInput {
  /** Movimiento que ya es parte del recibo. Sin él, la parte ocupa el primero libre o nace. */
  id?: Id;
  amountMinor: Minor;
  /** Lo propio de la parte (su categoría). Se suma a los valores del recibo; null vacía. */
  values?: Record<Id, FieldValue | null>;
  notes?: string;
  /**
   * Los impuestos de esta parte sola ([] ninguno). Sin darlos se le reparten los del recibo: los de una tasa se calculan
   * sobre su monto y la última parte cuadra el centavo, de modo que la suma es la del recibo.
   */
  taxes?: readonly TaxInput[];
}
/** Una compra que va a varias categorías. `amountMinor` es el total del recibo y las partes lo suman; `taxes`, los de las partes que no traen los suyos. */
export interface SplitDraft extends TxDraft {
  parts: SplitPartInput[];
}
export type TxPatch = Partial<Pick<TxDraft, 'kind' | 'amountMinor' | 'date' | 'description' | 'notes'>> & {
  values?: Record<Id, FieldValue | null>; // null = vaciar
  /**
   * Los impuestos que quedan ([] los quita). Sin darlos, si cambia el monto se recalculan los que seguían su tasa y se
   * respetan los escritos a mano.
   */
  taxes?: readonly TaxInput[];
};

/** Un elemento de createMany: movimiento, transferencia o saldo inicial. */
export type CreateManyDraft =
  | TxDraft
  | (TransferDraft & { kind: 'transfer' })
  | ({ kind: 'opening'; accountId: Id } & OpeningInput & { description?: string });

export interface CreateManyInput {
  workspaceId: Id;
  batch: {
    source: Batch['source'];
    accountId: Id | null;
    label: string;
    /** El total del papel. Negativo solo con `mode: 'net'`: una mezcla en la que salió más de lo que entró. */
    controlTotalMinor?: Minor | null;
    controlMismatchAccepted?: boolean;
    /** Qué suma el papel (core/paper-sum.ts). Sin decirlo, lo de siempre. */
    mode?: PaperMode;
    /** Guardar aunque no cuadre y sin darlo por aceptado: quedaron filas fuera. */
    keepMismatch?: boolean;
    meta?: Record<string, unknown>;
  };
  /** Borradores, por su posición, que se anotan en el lote y no están en el papel (el 0.15 % del banco). */
  aside?: readonly number[];
  drafts: CreateManyDraft[];
  voids?: Array<{ index: number; reason: string }>; // demo: anulados creíbles
  audit: { action: 'batch_create' | 'import' | 'demo_seed'; message: string; params?: unknown };
}

/** Algo ya anotado antes con esa descripción, y cómo fue la última vez. El comprobante no se propone: es de aquel papel. */
export interface DescriptionSuggestion {
  description: string;
  uses: number;
  kind: 'income' | 'expense';
  accountId: Id;
  lastValues: FieldValues;
  /** Los impuestos que llevó, sin montos: con el nuevo se calculan. */
  lastTaxes: TaxInput[];
  /** Cuándo fue la última vez. */
  last: string;
  /** El monto que más se repite con esa descripción, si se repite (3 veces o más): «Café · 75». */
  usualMinor: Minor | null;
}

export interface TransactionsService {
  get(id: Id): Promise<Transaction>;
  /** Avisos suaves sin guardar (el formulario los muestra mientras se escribe). */
  check(workspaceId: Id, draft: TxDraft | TransferDraft, opts?: { editingId?: Id }): Promise<Warning[]>;
  create(draft: TxDraft): Promise<Mutation<Transaction>>;
  createTransfer(draft: TransferDraft): Promise<Mutation<{ out: Transaction; in: Transaction }>>;
  /** Crea o edita el único saldo inicial de la cuenta. */
  setOpening(accountId: Id, input: OpeningInput): Promise<Mutation<Transaction>>;
  /**
   * En transferencias aplica a los dos lados (monto, fecha, descripción, notas, valores). En una compra dividida, fecha,
   * descripción, tipo y comprobante van a todas las partes, y notas, impuestos y los demás valores solo a esta; su monto
   * se cambia con split. Cambiar de cuenta es `account_change_forbidden`: para eso está `moveToAccount`.
   */
  update(id: Id, patch: TxPatch): Promise<Mutation<Transaction>>;
  /**
   * Anula. Los vínculos responden en la misma acción (movement-guard.ts): la deuda que saldaba se reabre, y lo cerrado
   * o conciliado lo impide. Anular o restaurar una parte de una compra dividida anula o restaura la compra entera.
   */
  void(id: Id, reason?: string): Promise<Mutation<Transaction>>;
  restore(id: Id): Promise<Mutation<Transaction>>;
  /** El motivo de una anulación, escrito después: anular no espera por él. Vacío lo quita. */
  setVoidReason(id: Id, reason: string): Promise<Mutation<Transaction>>;
  /**
   * Lo pasa a otra cuenta en una acción: anula el de aquí y anota uno igual allí, que hereda deuda, fecha del fijo,
   * cobros de factura, impuestos, comprobante y fotos. En una transferencia mueve el lado pedido. Devuelve el nuevo.
   */
  moveToAccount(id: Id, accountId: Id): Promise<Mutation<Transaction>>;
  /**
   * Devuelve un borrador (no guarda, no consume seq) con fecha de hoy y los mismos valores activos. De una compra
   * dividida, el recibo entero con sus `parts`, listo para createSplit (también en otra cuenta).
   */
  duplicate(id: Id, opts?: { date?: IsoDate }): Promise<TxDraft | TransferDraft | SplitDraft>;
  history(id: Id): Promise<AuditEntry[]>; // incluye el otro lado si es transferencia
  suggestDescriptions(
    workspaceId: Id,
    prefix: string,
    opts?: { kind?: TxKind; limit?: number },
  ): Promise<DescriptionSuggestion[]>;
  /** Los 500 conceptos más usados, con lo último que se hizo con cada uno. */
  habits(workspaceId: Id): Promise<Habit[]>;
  /** Todo lo que pide `autofill` para rellenar un movimiento de este espacio. Se lee una vez y vale para cada tecla. */
  fillContext(workspaceId: Id, opts?: { taxes?: boolean }): Promise<FillContext>;
  /** Interno-público: inserción masiva en UNA transacción SQL y UNA acción de historial.
   *  Lo usan batches, importCsv y demo. */
  createMany(input: CreateManyInput): Promise<Mutation<{ batchId: Id; ids: Id[] }>>;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

export interface Loaded {
  tx: Transaction;
  /** El otro lado si es transferencia. */
  other: { tx: Transaction } | null;
  /** Si alguna vez se dividió: su grupo y todas sus partes por número, también las juntadas (monto 0). */
  receipt: { groupId: Id; members: Transaction[] } | null;
}

const TX_COLUMNS = selectColumns('transactions');
const LOAD_VALUE_JSON = `json_object('transaction_id', v.transaction_id, 'field_id', v.field_id, 'value_text', v.value_text, 'value_number', CASE WHEN v.value_number IS NOT NULL THEN quote(v.value_number) END, 'value_date', v.value_date, 'value_option_id', v.value_option_id, 'value_bool', v.value_bool)`;

type LoadedRow = TransactionRecord & {
  split_group: string | null;
  taxes: string;
  mark: string | null;
  field_values: string;
};

type RawFieldValueJson = Omit<FieldValueRecord, 'value_number'> & { value_number: string | null };

function buildLoaded(id: Id, records: readonly LoadedRow[]): Loaded {
  const record = records.find((r) => r.id === id);
  if (!record) throw new DomainError('not_found', { entity: 'transaction', id });
  const allValues: FieldValueRecord[] = [];
  for (const r of records) {
    if (r.field_values === '[]') continue;
    for (const v of JSON.parse(r.field_values) as RawFieldValueJson[]) {
      allValues.push({ ...v, value_number: v.value_number === null ? null : Number(v.value_number) });
    }
  }
  const values = groupFieldValues(allValues);
  const cp = (r: TransactionRecord) => ({ accountId: r.account_id, transactionId: r.id, seq: Number(r.seq) });
  if (record.transfer_group_id !== null) {
    const pair = records.find((r) => r.id !== id);
    const tx = toTransaction(record, values.get(id) ?? {}, pair ? cp(pair) : null, [], toStatementMark(record.mark));
    return { tx, other: pair ? { tx: toTransaction(pair, values.get(pair.id) ?? {}, cp(record), [], toStatementMark(pair.mark)) } : null, receipt: null };
  }
  const members = records.map((r) => toTransaction(r, values.get(r.id) ?? {}, null, parseTaxes(r.taxes), toStatementMark(r.mark)));
  return {
    tx: members.find((m) => m.id === id)!,
    other: null,
    receipt: record.split_group === null ? null : { groupId: record.split_group, members },
  };
}

/** Un viaje: el movimiento con los que van con él (otro lado o partes) y los valores de todos. */
export async function loadOne(ex: SqlExecutor, id: Id): Promise<Loaded> {
  const records = await ex.all<LoadedRow>(
    `SELECT ${TX_COLUMNS}, (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = transactions.id) AS split_group,
       ${taxesJsonSql('transactions.id')} AS taxes, ${statementOfRowSql('transactions')} AS mark,
       (SELECT json_group_array(${LOAD_VALUE_JSON}) FROM transaction_field_values v WHERE v.transaction_id = transactions.id) AS field_values
     FROM transactions WHERE id IN (${kinSql(':id')}) ORDER BY account_id, seq`,
    { id },
  );
  return buildLoaded(id, records);
}

/** Movimiento + contexto del espacio (+ volumen opcional) en UNA sola consulta (para editar, anular y restaurar). */
async function loadOneWithWorkspace(
  ex: SqlExecutor,
  id: Id,
  withVolume = true,
): Promise<{ loaded: Loaded; ws: WorkspaceContext }> {
  // `|| ''`: buildLoaded espera texto, y según la versión de SQLite el JSON de una subconsulta entra como texto o como lista.
  const row = await ex.get<WorkspaceContextRow & { rows: string }>(
    `WITH ws AS (SELECT workspace_id AS id FROM transactions WHERE id = :id)
     SELECT
       (SELECT json_group_array(json_object(
         't', ${jsonObjectSql('transactions', 'k')},
         'split_group', (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = k.id),
         'taxes', ${taxesJsonSql('k.id')} || '',
         'mark', ${statementOfRowSql('k')} || '',
         'field_values', (SELECT json_group_array(${LOAD_VALUE_JSON}) FROM transaction_field_values v WHERE v.transaction_id = k.id) || ''
       )) FROM (SELECT ${TX_COLUMNS} FROM transactions WHERE id IN (${kinSql(':id')}) ORDER BY account_id, seq) k) AS rows,
       ${workspaceContextColumnsSql('(SELECT id FROM ws)', withVolume)}`,
    { id },
  );
  if (!row || row.workspace === null) throw new DomainError('not_found', { entity: 'transaction', id });
  const parsed = JSON.parse(row.rows) as Array<{
    t: TransactionRecord;
    split_group: string | null;
    taxes: string;
    mark: string | null;
    field_values: string;
  }>;
  const records: LoadedRow[] = parsed.map((p) => ({
    ...p.t,
    split_group: p.split_group,
    taxes: p.taxes,
    mark: p.mark,
    field_values: p.field_values,
  }));
  return { loaded: buildLoaded(id, records), ws: parseWorkspaceContext(row) };
}

/** Espacio de un movimiento (inmutable: se puede leer fuera de la transacción). */
export async function workspaceOfTransaction(ex: Pick<SqlExecutor, 'get'>, id: Id): Promise<Id> {
  const row = await ex.get<{ workspace_id: string }>('SELECT workspace_id FROM transactions WHERE id = ?', [id]);
  if (!row) throw new DomainError('not_found', { entity: 'transaction', id });
  return row.workspace_id;
}

/** El movimiento y todo lo que cambia con él: el otro lado, o las demás partes de su recibo. */
export const legsOf = (l: Loaded): Transaction[] =>
  l.other ? [l.tx, l.other.tx] : [l.tx, ...(l.receipt?.members ?? []).filter((m) => m.id !== l.tx.id)];

/** Las partes vivas de un recibo. Las que se juntaron quedaron con monto 0 (receipts.ts). */
export const livePartsOf = (members: readonly Transaction[]): Transaction[] => members.filter((m, i) => i === 0 || m.amountMinor > 0);

/** ¿Está dividido ahora mismo? */
const isDivided = (l: Loaded): boolean => l.receipt !== null && livePartsOf(l.receipt.members).length > 1;

/** Una parte que se juntó con las demás: existe para que no falte su número. */
const isJoined = (l: Loaded, t: Transaction): boolean => t.amountMinor === 0 && l.receipt !== null && l.receipt.members[0]!.id !== t.id;

export const contributionOf = (t: Pick<Transaction, 'accountId' | 'amountMinor' | 'direction' | 'status' | 'date'>): Contribution[] =>
  t.status === 'active' ? [{ accountId: t.accountId, date: t.date, signedMinor: Money.signed(t.amountMinor, t.direction) }] : [];

export const asLeg = (t: Transaction): Leg => ({
  accountId: t.accountId,
  kind: t.kind,
  direction: t.direction,
  amountMinor: t.amountMinor,
  date: t.date,
  description: t.description,
  notes: t.notes,
  values: t.values,
});

// ── Escritura de filas nuevas ────────────────────────────────────────────────────────

/** Fila nueva aún sin seq. */
export interface PendingRow extends Leg {
  id: Id;
  transferGroupId: Id | null;
  status: 'active' | 'voided';
  voidReason: string | null;
  /** Ya calculados: los pone assertItems, que es quien tiene las tasas del espacio. */
  taxes: TaxAmount[];
}

/** Elemento normalizado: 1 fila (entrada/salida/saldo inicial) o 2 (transferencia, out primero). */
export interface PendingItem {
  type: 'tx' | 'transfer' | 'opening';
  rows: PendingRow[];
  rawValues: Record<Id, FieldValue | null>;
  taxInputs: readonly TaxInput[];
}

function normalizeItem(draft: CreateManyDraft | TxDraft | TransferDraft, ids: UowCtx['ids']): PendingItem {
  const rawValues = normalizeValues('values' in draft ? draft.values : undefined);
  const base = { status: 'active' as const, voidReason: null, taxes: [] };
  if ('fromAccountId' in draft) {
    const groupId = ids.next();
    const [out, inn] = draftLegs(draft) as [Leg, Leg];
    return {
      type: 'transfer',
      rawValues,
      taxInputs: [],
      rows: [
        { ...out, ...base, id: ids.next(), transferGroupId: groupId },
        { ...inn, ...base, id: ids.next(), transferGroupId: groupId },
      ],
    };
  }
  if (draft.kind === 'opening') {
    const description = (draft.description ?? '').trim() || OPENING_DESCRIPTION;
    return {
      type: 'opening',
      rawValues,
      taxInputs: [],
      rows: [
        {
          accountId: draft.accountId,
          kind: 'opening',
          direction: draft.direction,
          amountMinor: draft.amountMinor,
          date: draft.date,
          description,
          notes: '',
          values: {},
          ...base,
          id: ids.next(),
          transferGroupId: null,
        },
      ],
    };
  }
  if (draft.kind !== 'income' && draft.kind !== 'expense') {
    throw new DomainError('kind_change_forbidden', { kind: (draft as { kind: unknown }).kind });
  }
  const [leg] = draftLegs(draft) as [Leg];
  return { type: 'tx', rawValues, taxInputs: draft.taxes ?? [], rows: [{ ...leg, ...base, id: ids.next(), transferGroupId: null }] };
}

/** Las reglas de un elemento nuevo, sin consultar nada; deja sus comprobantes en limpio y sus impuestos calculados. */
function assertItem(ctx: WorkspaceContext, it: PendingItem, opts: { inherited?: boolean } = {}): void {
  if (it.type === 'transfer' && it.rows[0]!.accountId === it.rows[1]!.accountId) {
    throw new DomainError('transfer_same_account', { accountId: it.rows[0]!.accountId });
  }
  for (const row of it.rows) {
    assertLeg(ctx, row, { isNew: true, rawValues: it.rawValues, ...(opts.inherited === true ? { previousValues: row.values } : {}) });
    row.values = canonicalVouchers(ctx, row.values);
    row.taxes = resolveTaxes({ ...row, taxes: it.taxInputs }, ctx.taxes);
  }
}

/** ¿Entraría? Las mismas reglas que al escribirlo, sin escribir: el motivo, o `null`. */
export function draftProblem(ctx: WorkspaceContext, draft: CreateManyDraft): ErrorCode | null {
  try {
    assertItem(ctx, normalizeItem(draft, { next: () => '' }));
    return null;
  } catch (error) {
    if (isDomainError(error)) return error.code;
    throw error;
  }
}

/** Valida todos los elementos en memoria sobre `ctx` y calcula sus impuestos; devuelve qué cuentas piden saldo inicial. */
function validateItemsInContext(ctx: WorkspaceContext, items: readonly PendingItem[], opts: { inherited?: boolean } = {}): Set<Id> {
  const openingAccounts = new Set<Id>();
  items.forEach((it, index) => {
    try {
      if (it.type === 'opening') {
        const row = it.rows[0]!;
        if (row.direction !== 'in' && row.direction !== 'out') throw new DomainError('invalid_amount', { direction: row.direction });
        if (openingAccounts.has(row.accountId)) throw new DomainError('opening_exists', { accountId: row.accountId });
        openingAccounts.add(row.accountId);
      }
      assertItem(ctx, it, opts);
    } catch (error) {
      if (error instanceof DomainError && items.length > 1) throw new DomainError(error.code, { ...error.details, index });
      throw error;
    }
  });
  return openingAccounts;
}

/** Validación dura de todos los elementos en memoria (más una consulta para saldos iniciales) y cálculo de sus impuestos. */
async function assertItems(tx: SqlExecutor, ctx: WorkspaceContext, items: readonly PendingItem[], opts: { inherited?: boolean } = {}): Promise<void> {
  await resolveForeignAccounts(tx, ctx, items.flatMap((it) => it.rows.map((r) => r.accountId)));
  const openingAccounts = validateItemsInContext(ctx, items, opts);
  if (openingAccounts.size > 0) {
    const ids = [...openingAccounts];
    const existing = await tx.get<{ id: string; account_id: string }>(
      `SELECT id, account_id FROM transactions WHERE kind = 'opening' AND account_id IN (${ids.map(() => '?').join(', ')}) LIMIT 1`,
      ids,
    );
    if (existing) {
      throw new DomainError('opening_exists', { accountId: existing.account_id, transactionId: existing.id });
    }
  }
  // Techo de volumen del espacio: saldos y totales siempre en enteros seguros (antes de calcular avisos).
  await assertWorkspaceCapacity(tx, ctx.workspace.id, sumAmountsOrThrow(items.flatMap((it) => it.rows.map((r) => r.amountMinor))), ctx.volume);
}

const taxToRecord = (transactionId: Id, x: TaxAmount): TransactionTaxRecord => ({ transaction_id: transactionId, tax_id: x.taxId, base_minor: x.baseMinor, amount_minor: x.amountMinor });

/** Dos por fila: reservar su número e insertarla. */
const STEPS_PER_TRIP = 2 * ROWS_PER_TRIP;

/**
 * Las filas tal como se guardan, con su número: sin SQL. `nextSeq` es el siguiente de cada cuenta y queda avanzado.
 * La comparten `insertRows` y la carga en bloque del ejemplo (demo-bulk.ts).
 */
export function buildRows(
  workspaceId: Id,
  rows: readonly PendingRow[],
  batchId: Id | null,
  now: string,
  nextSeq: Map<Id, number>,
): { records: TransactionRecord[]; values: FieldValueRecord[]; taxes: TransactionTaxRecord[] } {
  const records: TransactionRecord[] = [];
  const values: FieldValueRecord[] = [];
  const taxes: TransactionTaxRecord[] = [];
  for (const row of rows) {
    const seq = nextSeq.get(row.accountId);
    if (seq === undefined) throw new DomainError('not_found', { entity: 'account', id: row.accountId });
    nextSeq.set(row.accountId, seq + 1);
    records.push({
      id: row.id,
      workspace_id: workspaceId,
      account_id: row.accountId,
      seq,
      kind: row.kind,
      direction: row.direction,
      amount_minor: row.amountMinor,
      date: row.date,
      description: row.description,
      notes: row.notes,
      search_text: buildSearchText(row.description, row.notes),
      status: row.status,
      void_reason: row.status === 'voided' ? row.voidReason : null,
      voided_at: row.status === 'voided' ? now : null,
      voided_with_batch: 0,
      batch_id: batchId,
      transfer_group_id: row.transferGroupId,
      recorded_at: now,
      updated_at: now,
    });
    for (const [fieldId, v] of Object.entries(row.values)) values.push(fieldValueToRecord(row.id, fieldId, v));
    for (const x of row.taxes) taxes.push(taxToRecord(row.id, x));
  }
  return { records, values, taxes };
}

/** Deja el contexto como quedará la base con esas filas dentro, por si se vuelve a anotar en la misma transacción. */
export function advanceContext(ws: WorkspaceContext, rows: readonly PendingRow[], nextSeq: ReadonlyMap<Id, number>): void {
  for (const [id, seq] of nextSeq) {
    const known = ws.accounts.get(id);
    if (known !== undefined) ws.accounts.set(id, { ...known, next_seq: seq });
  }
  if (ws.volume !== undefined) {
    for (const r of rows) ws.volume += BigInt(r.amountMinor);
  }
}

/**
 * Inserta las filas. El trigger tx_seq_reserved exige que cada INSERT lleve seq = next_seq − 1 de su cuenta,
 * así que cada fila sigue siendo «reservar (UPDATE next_seq + 1) y luego insertar», en ese orden. Pero los
 * seq se conocen de antemano (una lectura de next_seq por cuenta, dentro de la misma transacción de
 * escritura) y todos los pares van en UNA ida al worker con runSeries; los valores de campos en un runMany.
 * Si algo no cuadra, el trigger aborta y la transacción entera se deshace. Devuelve los registros.
 */
export async function insertRows(
  uow: Pick<UowCtx, 'tx' | 'clock' | 'touch' | 'ids'>,
  workspace: WorkspaceContext,
  rows: readonly PendingRow[],
  batchId: Id | null,
  /** Sentencias que deben ir antes en el mismo viaje (el INSERT del lote, al que apuntan las filas). */
  before: readonly SqlStep[] = [],
  /** El papel de un recibo dividido es uno para todas sus partes: `shared` si nace ahora, `later` si ya existe y lo enlaza quien llama. */
  vouchers: 'each' | 'shared' | 'later' = 'each',
  pace?: Pace,
): Promise<TransactionRecord[]> {
  const workspaceId = workspace.workspace.id;
  const now = uow.clock.now().toISOString();
  // next_seq sale del contexto, leído en esta misma transacción de escritura justo antes (nada lo cambió
  // desde entonces); si una cuenta no está, se lee. Un valor desfasado no pasaría: el trigger abortaría.
  const nextSeq = new Map<Id, number>();
  const missing: Id[] = [];
  for (const id of new Set(rows.map((r) => r.accountId))) {
    const known = workspace.accounts.get(id);
    if (known === undefined) missing.push(id);
    else nextSeq.set(id, Number(known.next_seq));
  }
  if (missing.length > 0) {
    const current = await uow.tx.all<{ id: string; next_seq: number }>(
      `SELECT id, next_seq FROM accounts WHERE id IN (${missing.map(() => '?').join(', ')})`,
      missing,
    );
    for (const a of current) nextSeq.set(a.id, Number(a.next_seq));
  }
  const { records, values, taxes } = buildRows(workspaceId, rows, batchId, now, nextSeq);
  const reserve = 'UPDATE accounts SET next_seq = next_seq + 1 WHERE id = ?';
  const insert = insertSql('transactions');
  const steps: SqlStep[] = [...before];
  for (const [i, row] of rows.entries()) {
    steps.push({ sql: reserve, params: [row.accountId] }, { sql: insert, params: recordValues('transactions', records[i]!) });
  }
  const valueSteps = values.length > 0 ? multiInsertSteps('transaction_field_values', values.map((v) => recordValues('transaction_field_values', v)), 100) : [];
  const taxSteps = taxes.length > 0 ? multiInsertSteps('transaction_taxes', taxes.map((x) => recordValues('transaction_taxes', x)), 100) : [];
  const canCombine = pace === undefined && steps.length + valueSteps.length + taxSteps.length <= STEPS_PER_TRIP;
  const allSteps = canCombine ? [...steps, ...valueSteps, ...taxSteps] : steps;

  // En varias idas: cada una es un SAVEPOINT y su tiempo crece con el cuadrado de las filas. Deshacer lo garantiza la transacción.
  const changes: number[] = [];
  for (let at = 0; at < allSteps.length; at += STEPS_PER_TRIP) {
    changes.push(...(await runSeries(uow.tx, allSteps.slice(at, at + STEPS_PER_TRIP))).changes);
    await pace?.('save', Math.min(rows.length, Math.floor((at + STEPS_PER_TRIP) / 2)), rows.length);
  }
  // Cada reserva debe tocar exactamente su cuenta (si no, el trigger ya habría abortado el INSERT). Y el
  // contexto queda al día por si quien llama vuelve a insertar en la misma transacción.
  for (let i = 0; i < rows.length; i++) {
    if (changes[before.length + i * 2] !== 1) throw new DomainError('not_found', { entity: 'account' });
  }
  advanceContext(workspace, rows, nextSeq);
  if (!canCombine) {
    const extraSteps = [...valueSteps, ...taxSteps];
    for (let at = 0; at < extraSteps.length; at += 10) {
      await runSeries(uow.tx, extraSteps.slice(at, at + 10));
    }
  }
  if (values.length > 0) uow.touch('transaction_field_values');
  if (taxes.length > 0) uow.touch('transaction_taxes');
  uow.touch('transactions', 'accounts');
  if (vouchers !== 'later') await insertVouchers(uow, workspaceId, vouchersOf(workspace, rows), { shared: vouchers === 'shared' });
  return records;
}

/** Instantánea para la línea '*' del historial al crear. */
export function snapshot(r: TransactionRecord, { values, taxes }: Pick<PendingRow, 'values' | 'taxes'>): Record<string, unknown> {
  return {
    accountId: r.account_id,
    seq: Number(r.seq),
    kind: r.kind,
    direction: r.direction,
    amountMinor: Number(r.amount_minor),
    date: r.date,
    description: r.description,
    notes: r.notes,
    status: r.status,
    values,
    ...(taxes.length > 0 ? { taxes } : {}),
  };
}

export function toTransactions(records: readonly TransactionRecord[], rows: readonly PendingRow[]): Transaction[] {
  return records.map((r, i) => {
    const other = r.transfer_group_id === null ? undefined : records.find((o) => o.transfer_group_id === r.transfer_group_id && o.id !== r.id);
    const { values, taxes } = rows[i]!;
    return toTransaction(r, values, other ? { accountId: other.account_id, transactionId: other.id, seq: Number(other.seq) } : null, taxes);
  });
}

// ── Alta dentro de una unidad de trabajo ajena ────────────────────────────────────────

export interface InsertedMovements {
  /** Un elemento por borrador: un movimiento, o los dos lados de una transferencia (la salida primero). */
  items: Transaction[][];
  /** Líneas '*' para la acción de historial de quien llama. */
  changes: AuditRecordInput['changes'];
}

/**
 * Valida todo, avisa y anota los borradores (seq, transferencias, texto de búsqueda y valores). No abre
 * transacción ni escribe la acción: eso es de quien llama, que puede guardar más cosas en el mismo paso
 * (la fecha de un fijo, el abono de una deuda).
 */
export async function insertMovements(
  ctx: UowCtx,
  ws: WorkspaceContext,
  drafts: ReadonlyArray<TxDraft | TransferDraft | CreateManyDraft>,
  /** inherited: son copia de otros, así que pueden llevar una opción o un campo que ya está desactivado, y su comprobante ya existe. */
  opts: { inherited?: boolean } = {},
): Promise<InsertedMovements> {
  const items = drafts.map((d) => normalizeItem(d, ctx.ids));
  await assertItems(ctx.tx, ws, items, opts);
  const warnings = await computeWarnings(ctx.tx, items.map((it) => ({ legs: it.rows })), { today: ctx.clock.today() });
  for (const w of [...warnings.flat(), ...(await voucherWarnings(ctx.tx, ws.workspace.id, items.flatMap((it) => it.rows)))]) ctx.warn(w);
  const rows = items.flatMap((it) => it.rows);
  const records = await insertRows(ctx, ws, rows, null, [], opts.inherited === true ? 'later' : 'each');
  const created = toTransactions(records, rows);
  let at = 0;
  return {
    items: items.map((it) => created.slice(at, (at += it.rows.length))),
    changes: records.map((r, i) => ({ entityId: r.id, path: '*', new: snapshot(r, rows[i]!) })),
  };
}

// ── Lote (createMany) dentro de una unidad de trabajo ajena ───────────────────────────

export interface InsertBatchResult {
  batchId: Id;
  /** Un id por borrador, en el mismo orden (transferencia → su lado de salida). */
  ids: Id[];
  /** Todas las filas creadas (transferencia: dos), en orden. */
  transactions: Transaction[];
  sumMinor: Minor;
}

/** Las líneas del papel que van a ser estos borradores: lo anulado al nacer no está. */
function paperOfItems(items: readonly PendingItem[], aside: ReadonlySet<number>): PaperItem[] {
  return items.flatMap((it, index): PaperItem[] => {
    const [row, other] = it.rows;
    if (row === undefined || row.status !== 'active') return [];
    const flag = aside.has(index) ? { aside: true } : {};
    const { amountMinor, accountId, direction } = row;
    if (it.type === 'transfer') return [{ kind: 'transfer', fromAccountId: accountId, toAccountId: other!.accountId, amountMinor, ...flag }];
    return [{ kind: row.kind as Exclude<TxKind, 'transfer'>, direction, accountId, amountMinor, ...flag }];
  });
}

/** Saldo final negativo por cuenta (una consulta, y solo si alguna cuenta baja: las que suben no avisan). */
async function warnLowBalances(ctx: Pick<UowCtx, 'tx' | 'clock' | 'warn'>, rows: readonly PendingRow[]): Promise<void> {
  const deltas = new Map<Id, Minor>();
  for (const r of rows) {
    if (r.status !== 'active' || r.date > ctx.clock.today()) continue;
    deltas.set(r.accountId, Money.add(deltas.get(r.accountId) ?? 0, Money.signed(r.amountMinor, r.direction)));
  }
  const accountIds = [...deltas.keys()].filter((id) => (deltas.get(id) ?? 0) < 0);
  if (accountIds.length === 0) return;
  for (const m of (await accountMoney(ctx.tx, accountIds, ctx.clock.today())).values()) {
    for (const w of lowBalance(m, m.balanceMinor)) ctx.warn(w);
  }
}

/** Más movimientos en un lote que ya existe: las mismas reglas que al crearlo, y las líneas para su historial. */
export async function appendToBatch(
  ctx: Pick<UowCtx, 'tx' | 'clock' | 'ids' | 'touch' | 'warn'>,
  workspaceId: Id,
  batchId: Id,
  drafts: readonly CreateManyDraft[],
): Promise<Pick<InsertBatchResult, 'ids' | 'transactions'> & { changes: AuditRecordInput['changes'] }> {
  const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
  const items = drafts.map((d) => normalizeItem(d, ctx.ids));
  await assertItems(ctx.tx, ws, items);
  const rows = items.flatMap((it) => it.rows);
  const records = await insertRows(ctx, ws, rows, batchId);
  await warnLowBalances(ctx, rows);
  return {
    ids: items.map((it) => it.rows[0]!.id),
    transactions: toTransactions(records, rows),
    changes: records.map((r, i) => ({ entityId: r.id, path: '*', new: snapshot(r, rows[i]!) })),
  };
}

/** Un lote ya comprobado y calculado, sin escribir. */
export interface PlannedBatch {
  batchId: Id;
  record: BatchRecord;
  control: Minor | null;
  sumMinor: Minor;
  items: PendingItem[];
  /** Todas las filas, en orden (transferencia: dos). */
  rows: PendingRow[];
}

/**
 * Las reglas de un lote: la cuenta, cada borrador, el volumen del espacio, el total de control y las anulaciones.
 * Escribe nada; `ws` es el contexto leído en la misma transacción. Un solo sitio para `insertBatch` y la carga en
 * bloque del ejemplo (demo-bulk.ts).
 */
export async function planBatch(
  ctx: Pick<UowCtx, 'tx' | 'clock' | 'ids'>,
  ws: WorkspaceContext,
  input: Omit<CreateManyInput, 'audit'>,
): Promise<PlannedBatch> {
  if (input.drafts.length === 0) throw new DomainError('batch_empty');
  if (input.batch.accountId !== null) {
    await resolveForeignAccounts(ctx.tx, ws, [input.batch.accountId]);
    // Que la cuenta se pueda usar lo exige cada fila que la use; aquí solo, que sea de este espacio.
    assertAccount(ws, input.batch.accountId, { isNew: false });
  }
  const items = input.drafts.map((d) => normalizeItem(d, ctx.ids));
  await assertItems(ctx.tx, ws, items);
  for (const v of input.voids ?? []) {
    const item = items[v.index];
    if (!Number.isInteger(v.index) || item === undefined) throw new DomainError('not_found', { entity: 'draft', index: v.index });
    const reason = typeof v.reason === 'string' && v.reason.trim() !== '' ? v.reason.trim() : null;
    for (const row of item.rows) {
      row.status = 'voided';
      row.voidReason = reason;
    }
  }

  const mode = input.batch.mode ?? 'net';
  const control = input.batch.controlTotalMinor ?? null;
  if (control !== null) {
    assertAmount(Math.abs(control), { field: 'controlTotalMinor' });
    if (control < 0 && mode !== 'net') throw new DomainError('invalid_amount', { field: 'controlTotalMinor' });
  }
  const aside = new Set(input.aside ?? []);
  const sumMinor = paperSum(paperOfItems(items, aside), input.batch.accountId, mode).sumMinor;
  const mismatch = control !== null && control !== sumMinor;
  if (mismatch && input.batch.controlMismatchAccepted !== true && input.batch.keepMismatch !== true) {
    throw new DomainError('control_total_mismatch', {
      sumMinor,
      controlTotalMinor: control,
      differenceMinor: Money.sub(sumMinor, control),
    });
  }
  const asideIds = [...aside].flatMap((i) => items[i]?.rows.map((r) => r.id) ?? []);
  const remember: ControlMeta = {
    mode,
    ...(control !== null && control < 0 ? { negative: true } : {}),
    ...(mismatch && input.batch.controlMismatchAccepted === true ? { accepted: [sumMinor] } : {}),
    ...(asideIds.length > 0 ? { aside: asideIds } : {}),
  };
  const meta = control === null && mode === 'net' && asideIds.length === 0 ? (input.batch.meta ?? null) : { ...input.batch.meta, control: remember };

  const batchId = ctx.ids.next();
  const record: BatchRecord = {
    id: batchId,
    workspace_id: input.workspaceId,
    account_id: input.batch.accountId,
    source: input.batch.source,
    label: input.batch.label ?? '',
    control_total_minor: control === null ? null : Math.abs(control),
    control_mismatch_accepted: mismatch && input.batch.controlMismatchAccepted === true ? 1 : 0,
    meta: meta === null ? null : toJson(meta),
    created_at: ctx.clock.now().toISOString(),
  };
  return { batchId, record, control, sumMinor, items, rows: items.flatMap((it) => it.rows) };
}

/**
 * createMany sin abrir transacción ni escribir historial: valida TODO antes de escribir, crea el lote y
 * las filas con ctx.tx y marca las tablas tocadas. Para servicios que componen un guardado mayor con UNA
 * sola acción propia (importCsv.commit crea opciones + lote; demo). Añade a ctx los avisos de saldo final
 * negativo por cuenta; los avisos por fila los calcula quien llama (computeWarnings).
 */
export async function insertBatch(
  ctx: Pick<UowCtx, 'tx' | 'clock' | 'ids' | 'touch' | 'warn' | 'fact'>,
  input: Omit<CreateManyInput, 'audit'>,
  pace?: Pace,
  /**
   * Lo que quien llama ya tiene: el contexto del espacio leído en esta misma transacción y, si avisa fila por fila,
   * que aquí no haga falta mirar los saldos finales. Cada cosa es una ida menos a la base.
   */
  has: { ws?: WorkspaceContext; rowWarnings?: boolean } = {},
): Promise<InsertBatchResult> {
  const ws = has.ws ?? (await loadWorkspaceContext(ctx.tx, input.workspaceId, { withVolume: true }));
  const { batchId, record, control, sumMinor, items, rows } = await planBatch(ctx, ws, input);
  ctx.touch('batches');
  ctx.fact(batchBalanced(batchId, sumMinor, control));

  // El lote y sus filas en un solo viaje (el lote primero: las filas lo referencian).
  const batchStep: SqlStep = { sql: insertSql('batches'), params: recordValues('batches', record) };
  const records = await insertRows(ctx, ws, rows, batchId, [batchStep], 'each', pace);

  // Quien avisa fila por fila ya miró los saldos: una ida menos.
  if (has.rowWarnings !== true) await warnLowBalances(ctx, rows);

  return {
    batchId,
    ids: items.map((it) => it.rows[0]!.id),
    transactions: toTransactions(records, rows),
    sumMinor,
  };
}

/** Entrada de historial de un lote guardado (un solo sitio para recordBatch y demo). */
export function batchAuditEntry(
  input: Pick<CreateManyInput, 'workspaceId' | 'batch' | 'drafts' | 'audit'>,
  result: Pick<InsertBatchResult, 'batchId' | 'sumMinor'>,
  changes: AuditRecordInput['changes'] = [],
): AuditRecordInput {
  const { params } = input.audit;
  const extra = params !== null && typeof params === 'object' && !Array.isArray(params) ? (params as Record<string, unknown>) : params === undefined ? {} : { value: params };
  return {
    workspaceId: input.workspaceId,
    action: input.audit.action,
    entityType: 'batch',
    entityId: result.batchId,
    accountId: input.batch.accountId,
    batchId: result.batchId,
    message: input.audit.message,
    params: { count: input.drafts.length, sumMinor: result.sumMinor, source: input.batch.source, ...extra },
    changes,
  };
}

/** La acción de historial de un lote guardado con insertBatch. */
export async function recordBatch(ctx: UowCtx, input: Pick<CreateManyInput, 'workspaceId' | 'batch' | 'drafts' | 'audit'>, result: InsertBatchResult, changes: AuditRecordInput['changes'] = []): Promise<void> {
  await ctx.audit.record(ctx.tx, batchAuditEntry(input, result, changes));
}

// ── Actualizaciones ──────────────────────────────────────────────────────────────────

/** Escribe el estado `after` de un lado (y sus valores de campos que cambiaron). */
export async function writeEdits(
  uow: Pick<UowCtx, 'tx' | 'touch'>,
  before: Transaction,
  after: Transaction,
  now: string,
): Promise<void> {
  // voided_with_batch vuelve a 0: anular o restaurar a mano deja de ser "cosa del lote".
  const steps: SqlStep[] = [
    {
      sql: `UPDATE transactions SET kind = ?, direction = ?, amount_minor = ?, date = ?, description = ?, notes = ?,
       search_text = ?, status = ?, void_reason = ?, voided_at = ?, voided_with_batch = 0, updated_at = ?
     WHERE id = ?`,
      params: [
        after.kind,
        after.direction,
        after.amountMinor,
        after.date,
        after.description,
        after.notes,
        buildSearchText(after.description, after.notes),
        after.status,
        after.voidReason,
        after.voidedAt,
        now,
        after.id,
      ],
    },
  ];
  const fieldIds = new Set([...Object.keys(before.values), ...Object.keys(after.values)]);
  for (const fieldId of fieldIds) {
    const oldV = before.values[fieldId];
    const newV = after.values[fieldId];
    if (fieldValueEquals(oldV, newV)) continue;
    if (newV === undefined) {
      steps.push({ sql: 'DELETE FROM transaction_field_values WHERE transaction_id = ? AND field_id = ?', params: [after.id, fieldId] });
    } else {
      const r = fieldValueToRecord(after.id, fieldId, newV);
      steps.push({
        sql: `${insertSql('transaction_field_values')}
         ON CONFLICT (transaction_id, field_id) DO UPDATE SET value_text = excluded.value_text,
           value_number = excluded.value_number, value_date = excluded.value_date,
           value_option_id = excluded.value_option_id, value_bool = excluded.value_bool`,
        params: recordValues('transaction_field_values', r),
      });
    }
    uow.touch('transaction_field_values');
  }
  const kept = new Set(after.taxes.map((x) => x.taxId));
  for (const { taxId } of before.taxes) {
    if (kept.has(taxId)) continue;
    steps.push({ sql: 'DELETE FROM transaction_taxes WHERE transaction_id = ? AND tax_id = ?', params: [after.id, taxId] });
    uow.touch('transaction_taxes');
  }
  for (const x of after.taxes) {
    const old = before.taxes.find((b) => b.taxId === x.taxId);
    if (old?.baseMinor === x.baseMinor && old.amountMinor === x.amountMinor) continue;
    steps.push({
      sql: `${insertSql('transaction_taxes')} ON CONFLICT (transaction_id, tax_id) DO UPDATE SET base_minor = excluded.base_minor, amount_minor = excluded.amount_minor`,
      params: recordValues('transaction_taxes', taxToRecord(after.id, x)),
    });
    uow.touch('transaction_taxes');
  }
  if (steps.length === 1) await uow.tx.run(steps[0]!.sql, steps[0]!.params);
  else await runSeries(uow.tx, steps);
  uow.touch('transactions');
}

/** Los lados activos para avisar: un recibo dividido es una sola compra, con su total. */
export const asOneLeg = (parts: readonly Transaction[]): Leg[] =>
  parts.length === 0 ? [] : [{ ...asLeg(parts[0]!), amountMinor: sumAmountsOrThrow(parts.map((p) => p.amountMinor)) }];

/** Un movimiento y, si es transferencia, su otro lado. */
type Sides = { tx: Transaction; other: { tx: Transaction } | null };

function auditTarget(l: Sides): { entityType: 'transaction' | 'transfer'; entityId: Id; accountId: Id } {
  if (l.tx.transferGroupId !== null) {
    const out = l.tx.direction === 'out' ? l.tx : (l.other?.tx ?? l.tx);
    return { entityType: 'transfer', entityId: l.tx.transferGroupId, accountId: out.accountId };
  }
  return { entityType: 'transaction', entityId: l.tx.id, accountId: l.tx.accountId };
}

const messageKey = (l: Sides, verb: 'create' | 'edit' | 'void' | 'restore') =>
  `audit.${l.tx.kind === 'transfer' ? 'transfer' : l.tx.kind === 'opening' ? 'opening' : 'tx'}.${verb}`;

/** Desde cuántas veces un monto repetido es «lo de siempre». */
const USUAL_TIMES = 3;

const cleanReason = (reason: unknown): string | null => {
  const text = typeof reason === 'string' ? reason.trim() : '';
  assertMaxLength(text, MAX_NOTES_LENGTH, 'notes');
  return text === '' ? null : text;
};

/** ¿Cambia algo de lo que depende otra cosa? El concepto, las notas y los campos, no. */
const movesLinks = (b: Transaction, a: Transaction): boolean =>
  b.amountMinor !== a.amountMinor || b.date !== a.date || b.direction !== a.direction || b.status !== a.status || !sameTaxes(b.taxes, a.taxes);

export function auditParams(t: Transaction, extra: Record<string, unknown> = {}): Record<string, unknown> {
  return { seq: t.seq, kind: t.kind, amountMinor: t.amountMinor, description: t.description, date: t.date, ...extra };
}

/** Los impuestos de un movimiento, pedidos otra vez para otra fecha: con su tasa de ese día, o tal cual si eran a mano. */
function taxesAt(t: Pick<Transaction, 'amountMinor' | 'taxes'>, ws: WorkspaceContext, date: IsoDate): TaxInput[] {
  const calculated = followsRates(t.amountMinor, t.taxes, ws.taxes);
  return t.taxes.flatMap((x): TaxInput[] => {
    const taxId = taxInForce(ws.taxes, x.taxId, date);
    if (taxId === null) return [];
    return [calculated || taxId !== x.taxId ? { taxId } : { ...x }];
  });
}

/** Transformación pura de un cambio (`edit` / `void` / `restore`) sobre un movimiento cargado. */
type ChangeBuilder = (
  l: Loaded,
  ws: WorkspaceContext,
  now: string,
) => { afters: Transaction[]; params?: Record<string, unknown> };

function buildUpdateChange(id: Id, patch: TxPatch): ChangeBuilder {
  return (l, ws, now) => {
    const p = patch as TxPatch & { accountId?: unknown; fromAccountId?: unknown; toAccountId?: unknown };
    const accounts = new Set(legsOf(l).map((t) => t.accountId));
    for (const key of ['accountId', 'fromAccountId', 'toAccountId'] as const) {
      if (p[key] !== undefined && !accounts.has(p[key] as Id)) {
        throw new DomainError('account_change_forbidden', { id });
      }
    }
    if (l.tx.status === 'voided') throw new DomainError('already_voided', { id });
    let kind: TxKind = l.tx.kind;
    if (p.kind !== undefined && p.kind !== l.tx.kind) {
      const allowed = (k: unknown) => k === 'income' || k === 'expense';
      if (!allowed(l.tx.kind) || !allowed(p.kind)) {
        throw new DomainError('kind_change_forbidden', { from: l.tx.kind, to: p.kind });
      }
      kind = p.kind;
    }
    if (p.amountMinor !== undefined && p.amountMinor !== l.tx.amountMinor && isDivided(l)) {
      throw new DomainError('split_mismatch', { reason: 'part', id });
    }
    const asked = canonicalVouchers(ws, normalizeValues(p.values));
    // El papel es del recibo entero: en una compra dividida se corrige en todas sus partes.
    const shared = Object.fromEntries(Object.entries(asked).filter(([fieldId]) => ws.fields.get(fieldId)?.role === 'reference'));
    // Al quitar los impuestos con el cambio de tipo, se quitan de la compra entera.
    const stripped = kind !== l.tx.kind && p.taxes?.length === 0;
    if (p.taxes !== undefined && p.taxes.length > 0 && l.tx.kind !== 'income' && l.tx.kind !== 'expense') throw taxRejected('movement', { id });
    // El impuesto de una venta no es el de una compra: al cambiar el sentido, la persona dice cuál va.
    const held = kind === l.tx.kind || stripped ? undefined : legsOf(l).find((b) => b.taxes.length > 0 && (b.id !== id || p.taxes === undefined));
    if (held) throw taxRejected('direction', { id: held.id, taxIds: held.taxes.map((x) => x.taxId) });
    const afters = legsOf(l).map((b) => {
      // De un recibo, las notas y los valores son de cada parte; en una transferencia, de los dos lados.
      const own = l.receipt === null || b.id === id;
      const rawValues = own ? asked : shared;
      const values: FieldValues = { ...b.values };
      for (const [fieldId, v] of Object.entries(rawValues)) {
        if (v === null) delete values[fieldId];
        else values[fieldId] = v;
      }
      const direction: Direction = kind === 'income' ? 'in' : kind === 'expense' ? 'out' : b.direction;
      const after: Transaction = {
        ...b,
        kind,
        direction,
        amountMinor: own ? (p.amountMinor ?? b.amountMinor) : b.amountMinor,
        date: p.date ?? b.date,
        description: p.description !== undefined ? (typeof p.description === 'string' ? p.description.trim() : '') : b.description,
        notes: own && p.notes !== undefined ? (p.notes ?? '').trim() : b.notes,
        values,
        updatedAt: now,
      };
      assertLeg(ws, asLeg(after), { isNew: false, previousValues: b.values, rawValues });
      after.taxes =
        stripped || (own && p.taxes !== undefined)
          ? resolveTaxes({ ...after, taxes: p.taxes!, keep: new Set(b.taxes.map((x) => x.taxId)) }, ws.taxes)
          : rescaleTaxes(b.amountMinor, after.amountMinor, b.taxes, ws.taxes);
      return after;
    });
    return { afters };
  };
}

function buildVoidChange(id: Id, reason?: string): ChangeBuilder {
  const why = cleanReason(reason);
  return (l, _ws, now) => {
    if (l.tx.status === 'voided') throw new DomainError('already_voided', { id });
    const afters = legsOf(l).map((b) => (b.status === 'voided' ? b : { ...b, status: 'voided' as const, voidReason: why, voidedAt: now, updatedAt: now }));
    return { afters, params: { reason: why } };
  };
}

function buildRestoreChange(id: Id): ChangeBuilder {
  return (l, _ws, now) => {
    if (l.tx.status === 'active') throw new DomainError('not_voided', { id });
    if (isJoined(l, l.tx)) throw new DomainError('split_mismatch', { reason: 'joined', id });
    const afters = legsOf(l).map((b) =>
      b.status === 'active' || isJoined(l, b) ? b : { ...b, status: 'active' as const, voidReason: null, voidedAt: null, updatedAt: now },
    );
    return { afters };
  };
}

interface AppliedChange {
  value: Transaction;
  auditEntry: AuditRecordInput | null;
}

/** Aplica un cambio dentro de la transacción en curso y devuelve la entrada de historial que le toca. */
async function applyChangeInTx(
  ctx: UowCtx,
  loaded: Loaded,
  ws: WorkspaceContext,
  id: Id,
  verb: 'edit' | 'void' | 'restore',
  build: ChangeBuilder,
): Promise<AppliedChange> {
  const workspaceId = ws.workspace.id;
  const now = ctx.clock.now().toISOString();
  const befores = legsOf(loaded);
  const { afters, params } = build(loaded, ws, now);
  const moved = befores.flatMap((b, i) => diffTransaction(b, afters[i]!).map((c) => ({ entityId: b.id, ...c })));
  if (moved.length === 0) return { value: loaded.tx, auditEntry: null };
  // Corregir el concepto o la categoría no mueve nada de lo enlazado: ahí no hace falta ni mirarlo.
  const links = befores.some((b, i) => movesLinks(b, afters[i]!)) ? await linksOf(ctx.tx, befores.map((b) => b.id)) : new Map<Id, MovementLinks>();
  // Lo retenido también salda la deuda: la guarda necesita cuánto era y cuánto es.
  const state = (t: Transaction) => ({ ...t, withheldMinor: readBreakdown(t.amountMinor, t.taxes, ws.taxes).withheldMinor });
  const effects = rulesFor(links, befores.map((before, i) => ({ before: state(before), after: state(afters[i]!) })), ws.closedThrough);
  const grown =
    sumAmountsOrThrow(afters.map((a) => a.amountMinor)) - sumAmountsOrThrow(befores.map((b) => b.amountMinor));
  await assertWorkspaceCapacity(ctx.tx, workspaceId, grown, ws.volume);
  if (ws.volume !== undefined && grown !== 0) ws.volume += BigInt(grown);

  const divided = isDivided(loaded);
  const active = afters.filter((a) => a.status === 'active');
  const item: WarnItem = {
    legs: divided ? asOneLeg(active) : active.map(asLeg),
    previous: befores.flatMap(contributionOf),
    excludeIds: befores.map((b) => b.id),
  };
  const [warnings = []] = await computeWarnings(ctx.tx, [item], {
    today: ctx.clock.today(),
    basic: verb === 'edit',
    duplicates: verb !== 'void', // al restaurar, puede que mientras tanto se anotara otra vez
  });
  for (const w of warnings) ctx.warn(w);
  if (verb === 'edit') for (const w of await voucherWarnings(ctx.tx, workspaceId, afters, befores.map((b) => b.id))) ctx.warn(w);

  const touched = new Set(moved.map((c) => c.entityId));
  for (const [i, b] of befores.entries()) {
    if (touched.has(b.id)) await writeEdits(ctx, b, afters[i]!, now);
  }
  const papers = verb === 'edit' ? await syncVouchers(ctx, ws, befores, afters) : [];
  // Los del papel van antes que los de los efectos: es el orden en que se escribieron.
  const changes = [...moved, ...papers, ...(await applyEffects(ctx, effects))];
  const target = auditTarget(loaded);
  // Cambiar la categoría de una parte es cosa de esa parte; lo demás le pasa a la compra entera.
  const whole = divided && [...touched].some((x) => x !== id);
  const auditEntry: AuditRecordInput = {
    workspaceId,
    action: verb,
    ...target,
    batchId: loaded.tx.batchId,
    message: whole ? `audit.split.${verb}` : messageKey(loaded, verb),
    params: whole
      ? auditParams(afters[0]!, { ...params, amountMinor: sumAmountsOrThrow(afters.map((a) => a.amountMinor)), parts: livePartsOf(loaded.receipt!.members).length })
      : auditParams(afters[0]!, params),
    changes,
  };
  return { value: { ...afters[0]!, counterpart: loaded.tx.counterpart }, auditEntry };
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createTransactionsService(deps: CoreDeps): TransactionsService {
  const validation = createValidationService(deps);

  /** Crea uno (entrada/salida, transferencia o saldo inicial) con avisos completos y su acción 'create'. */
  async function createOne(draft: TxDraft | TransferDraft | CreateManyDraft, reason: string): Promise<Mutation<Transaction[]>> {
    const firstAccount = 'fromAccountId' in draft ? draft.fromAccountId : draft.accountId;
    return mutate(deps, null, reason, async (ctx) => {
      const ws = await loadWorkspaceContextByAccount(ctx.tx, firstAccount, { withVolume: true });
      const workspaceId = ws.workspace.id;
      ctx.setWorkspaceId(workspaceId);
      const { items, changes } = await insertMovements(ctx, ws, [draft]);
      const created = items[0]!;
      const first = created[0]!;
      const sides: Sides = { tx: first, other: created[1] ? { tx: created[1] } : null };
      await ctx.audit.record(ctx.tx, {
        workspaceId,
        action: 'create',
        ...auditTarget(sides),
        batchId: null,
        message: messageKey(sides, 'create'),
        params: auditParams(first, created[1] ? { toAccountId: created[1].accountId } : {}),
        changes,
      });
      return created;
    });
  }

  /** Aplica un cambio de estado o de contenido a un movimiento (y a su otro lado) con una acción. */
  async function change(
    id: Id,
    reason: string,
    verb: 'edit' | 'void' | 'restore',
    build: ChangeBuilder,
    mayGrow = false,
  ): Promise<Mutation<Transaction>> {
    return mutate(deps, null, reason, async (ctx) => {
      const { loaded, ws } = await loadOneWithWorkspace(ctx.tx, id, mayGrow);
      ctx.setWorkspaceId(ws.workspace.id);
      const applied = await applyChangeInTx(ctx, loaded, ws, id, verb, build);
      if (applied.auditEntry !== null) await ctx.audit.record(ctx.tx, applied.auditEntry);
      return applied.value;
    });
  }

  const service: TransactionsService = {
    async get(id) {
      return (await readTx(deps, (tx) => loadOne(tx, id))).tx;
    },

    async check(workspaceId, draft, opts = {}) {
      return readTx(deps, (tx) => validation.warnings(tx, workspaceId, draft, opts));
    },

    async create(draft) {
      const m = await createOne({ ...draft }, 'transactions.create');
      return { ...m, value: m.value[0]! };
    },

    async createTransfer(draft) {
      const m = await createOne({ ...draft }, 'transactions.createTransfer');
      const [out, inn] = m.value as [Transaction, Transaction];
      return { ...m, value: { out, in: inn } };
    },

    async setOpening(accountId, input) {
      if (input.direction !== 'in' && input.direction !== 'out') {
        throw new DomainError('invalid_amount', { direction: input.direction });
      }
      const existing = await deps.driver.get<{ id: string }>(
        "SELECT id FROM transactions WHERE account_id = ? AND kind = 'opening'",
        [accountId],
      );
      if (!existing) {
        const m = await createOne({ kind: 'opening', accountId, ...input }, 'transactions.setOpening');
        return { ...m, value: m.value[0]! };
      }
      return change(existing.id, 'transactions.setOpening', 'edit', (l, _ws, now) => {
        assertAmount(input.amountMinor);
        assertDate(input.date);
        const restored = l.tx.status === 'voided';
        const after: Transaction = {
          ...l.tx,
          amountMinor: input.amountMinor,
          direction: input.direction,
          date: input.date,
          status: 'active',
          voidReason: null,
          voidedAt: null,
          updatedAt: now,
        };
        return { afters: [after], params: restored ? { restored: true } : {} };
      }, true);
    },

    async update(id, patch) {
      return change(id, 'transactions.update', 'edit', buildUpdateChange(id, patch), patch.amountMinor !== undefined);
    },

    async void(id, reason) {
      return change(id, 'transactions.void', 'void', buildVoidChange(id, reason));
    },

    async restore(id) {
      return change(id, 'transactions.restore', 'restore', buildRestoreChange(id));
    },

    async setVoidReason(id, reason) {
      const why = cleanReason(reason);
      const workspaceId = await workspaceOfTransaction(deps.driver, id);
      return mutate(deps, workspaceId, 'transactions.setVoidReason', async (ctx) => {
        const loaded = await loadOne(ctx.tx, id);
        if (loaded.tx.status === 'active') throw new DomainError('not_voided', { id });
        // Lo que se anuló a la vez (el otro lado, las demás partes de la compra) lleva el mismo motivo.
        const all = legsOf(loaded).filter((t) => t.id === id || !isJoined(loaded, t));
        // Una parte que se juntó está anulada aunque la compra siga: a la que sigue no se le pone motivo.
        if (all.some((t) => t.status === 'active')) throw new DomainError('split_mismatch', { reason: 'joined', id });
        const changed = all.filter((t) => t.voidReason !== why);
        if (changed.length === 0) return loaded.tx;
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), all.map((t) => t.date), { id });
        const now = ctx.clock.now().toISOString();
        // No pasa por writeEdits: escribir el motivo no saca al movimiento de lo que se restaura con su lote.
        await ctx.tx.runMany('UPDATE transactions SET void_reason = ?, updated_at = ? WHERE id = ?', changed.map((t) => [why, now, t.id]));
        ctx.touch('transactions');
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'edit',
          ...auditTarget(loaded),
          batchId: loaded.tx.batchId,
          message: 'audit.tx.void_reason',
          params: auditParams(loaded.tx, { reason: why }),
          changes: changed.map((t) => ({ entityId: t.id, path: 'void_reason', old: t.voidReason, new: why })),
        });
        return { ...loaded.tx, voidReason: why, updatedAt: now };
      });
    },

    async moveToAccount(id, accountId) {
      const workspaceId = await workspaceOfTransaction(deps.driver, id);
      return mutate(deps, workspaceId, 'transactions.moveToAccount', async (ctx) => {
        const loaded = await loadOne(ctx.tx, id);
        const { tx, other } = loaded;
        if (tx.status === 'voided') throw new DomainError('already_voided', { id });
        if (tx.accountId === accountId) return tx;
        // El saldo inicial es de su cuenta: el de la otra se pone allí.
        if (tx.kind === 'opening') throw new DomainError('account_change_forbidden', { id, reason: 'opening' });
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        await resolveForeignAccounts(ctx.tx, ws, [accountId]);
        const target = assertAccount(ws, accountId, { isNew: true });
        if (isDivided(loaded)) throw new DomainError('split_mismatch', { id, reason: 'part_account', groupId: loaded.receipt!.groupId });
        const befores = other === null ? [tx] : [tx, other.tx];
        const links = await linksOf(ctx.tx, befores.map((b) => b.id));
        const now = ctx.clock.now().toISOString();
        const voidReason = `Pasó a «${target.name}»`;
        const afters = befores.map((b): Transaction => ({ ...b, status: 'voided', voidReason, voidedAt: now, updatedAt: now }));
        for (const [i, b] of befores.entries()) {
          const own = links.get(b.id) ?? NO_LINKS;
          // Solo importa si deja anularlo: la deuda, el fijo y los impuestos siguen igual, con el movimiento nuevo.
          applyRules({ ...NO_LINKS, statement: own.statement }, b, afters[i]!, ws.closedThrough);
        }
        for (const [i, b] of befores.entries()) await writeEdits(ctx, b, afters[i]!, now);
        const common = { amountMinor: tx.amountMinor, date: tx.date, description: tx.description, notes: tx.notes, values: tx.values };
        const draft: TxDraft | TransferDraft =
          other === null
            ? { accountId, kind: tx.kind as 'income' | 'expense', ...common }
            : { fromAccountId: tx.direction === 'out' ? accountId : other.tx.accountId, toAccountId: tx.direction === 'in' ? accountId : other.tx.accountId, ...common };
        const inserted = await insertMovements(ctx, ws, [draft], { inherited: true });
        const created = inserted.items[0]!;
        const twin = (b: Transaction) => created.find((t) => t.direction === b.direction)!;
        const inherited = await inheritLinks(ctx, befores.map((b) => ({ from: b.id, to: twin(b).id, links: links.get(b.id) ?? NO_LINKS })));
        const moved = { ...twin(tx), taxes: tx.taxes };
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'edit',
          ...auditTarget(loaded),
          batchId: tx.batchId,
          message: 'audit.tx.move',
          params: auditParams(tx, { from: ws.accounts.get(tx.accountId)?.name ?? '', to: target.name, toSeq: moved.seq, toAccountId: accountId, toTransactionId: moved.id }),
          changes: [...befores.flatMap((b, i) => diffTransaction(b, afters[i]!).map((c) => ({ entityId: b.id, ...c }))), ...inserted.changes, ...inherited],
        });
        return moved;
      });
    },

    async duplicate(id, opts = {}) {
      if (opts.date !== undefined) assertDate(opts.date);
      return readTx(deps, async (tx) => {
        const l = await loadOne(tx, id);
        if (l.tx.kind === 'opening') throw new DomainError('opening_exists', { accountId: l.tx.accountId, transactionId: id });
        const ws = await loadWorkspaceContext(tx, l.tx.workspaceId);
        // Lo que quedó con una opción fusionada (en un mes cerrado) sale con la que la absorbió.
        const current = (v: FieldValue): FieldValue => (v.type === 'list' ? { ...v, optionId: ws.options.get(v.optionId)?.merged_into_id ?? v.optionId } : v);
        const usable = (all: FieldValues): FieldValues =>
          Object.fromEntries(
            Object.entries(all).map(([fieldId, v]): [Id, FieldValue] => [fieldId, current(v)]).filter(([fieldId, v]) => {
              const field = ws.fields.get(fieldId);
              if (field?.deactivated_at !== null || (v.type === 'list' && ws.options.get(v.optionId)?.deactivated_at !== null)) return false;
              // El comprobante es de aquel papel: repetirlo sería declararlo dos veces.
              return !(v.type === 'text' && field.role === 'reference' && looksLikeVoucher(v.value));
            }),
          );
        const values = usable(l.tx.values);
        const date = opts.date ?? deps.clock.today();
        const common = { amountMinor: l.tx.amountMinor, date, description: l.tx.description, notes: l.tx.notes, values };
        if (l.tx.kind === 'transfer') {
          const out = l.tx.direction === 'out' ? l.tx : l.other!.tx;
          const inn = l.tx.direction === 'in' ? l.tx : l.other!.tx;
          return { fromAccountId: out.accountId, toAccountId: inn.accountId, ...common } satisfies TransferDraft;
        }
        const withTaxes = (taxes: TaxInput[]) => (taxes.length > 0 ? { taxes } : {});
        const single = { accountId: l.tx.accountId, kind: l.tx.kind as 'income' | 'expense', ...common } satisfies TxDraft;
        if (!isDivided(l)) return { ...single, ...withTaxes(taxesAt(l.tx, ws, date)) };
        const live = livePartsOf(l.receipt!.members);
        const parts = live.map((m) => ({ amountMinor: m.amountMinor, notes: m.notes, values: usable(m.values), taxes: taxesAt(m, ws, date) }));
        const [first, ...rest] = parts.map((p) => p.values);
        const shared = Object.fromEntries(Object.entries(first!).filter(([fieldId, v]) => rest.every((o) => fieldValueEquals(o[fieldId], v))));
        // Si todas llevan los mismos, son los del recibo: se reparten al guardar y suman lo que él dice.
        const same = parts.every((p) => JSON.stringify(p.taxes) === JSON.stringify(parts[0]!.taxes)) && parts[0]!.taxes.every((x) => x.amountMinor === undefined && x.baseMinor === undefined);
        return {
          ...single,
          amountMinor: sumAmountsOrThrow(parts.map((p) => p.amountMinor)),
          notes: '',
          values: shared,
          ...(same ? withTaxes(parts[0]!.taxes) : {}),
          parts: same ? parts.map(({ taxes: _own, ...p }) => p) : parts,
        } satisfies SplitDraft;
      });
    },

    async history(id) {
      return readTx(deps, async (tx) => {
        await workspaceOfTransaction(tx, id);
        return transactionHistory(tx, id);
      });
    },

    async suggestDescriptions(workspaceId, prefix, opts = {}) {
      const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 8), 1), 50);
      const kinds: TxKind[] = opts.kind ? [opts.kind] : ['income', 'expense'];
      const pattern = `${escapeLike(normalizeSearch(prefix))}%`;
      return readTx(deps, async (tx) => {
        const rows = await tx.all<{ id: string; description: string; uses: number; kind: 'income' | 'expense'; account_id: string; taxes: string; last: string }>(
          `SELECT s.id, s.date || s.recorded_at AS last, s.description, s.uses, s.kind, s.account_id, ${taxesJsonSql('s.id')} AS taxes FROM (
             SELECT t.id, t.description, t.date, t.recorded_at, t.kind, t.account_id,
               COUNT(*) OVER (PARTITION BY lower(t.description)) AS uses,
               ROW_NUMBER() OVER (PARTITION BY lower(t.description)
                                  ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC) AS rn
             FROM transactions t
             WHERE t.workspace_id = ? AND t.status = 'active' AND ${receiptHeadSql('t')}
               AND t.kind IN (${kinds.map(() => '?').join(', ')})
               AND t.search_text LIKE ? ESCAPE '\\'
           ) s WHERE s.rn = 1
           ORDER BY s.uses DESC, s.date DESC, s.recorded_at DESC
           LIMIT ?`,
          [workspaceId, ...kinds, pattern, limit],
        );
        if (rows.length === 0) return [];
        const ids = rows.map((r) => r.id);
        const values = await lastValuesOf(tx, ids);
        const amounts = await tx.all<{ id: string; amount: number }>(
          `SELECT id, amount FROM (
             SELECT h.id, t.amount_minor AS amount, COUNT(*) AS n, ROW_NUMBER() OVER (PARTITION BY h.id ORDER BY COUNT(*) DESC, MAX(t.date) DESC) AS rn
             FROM transactions t CROSS JOIN (SELECT x.id, x.kind, lower(x.description) AS text FROM json_each(?) j JOIN transactions x ON x.id = j.value) h
             WHERE t.workspace_id = ? AND t.status = 'active' AND t.amount_minor > 0 AND t.search_text LIKE ? ESCAPE '\\'
               AND h.kind = t.kind AND h.text = lower(t.description)
               AND NOT EXISTS (SELECT 1 FROM transaction_groups g WHERE g.transaction_id = t.id)
             GROUP BY h.id, t.amount_minor
           ) WHERE rn = 1 AND n >= ${USUAL_TIMES}`,
          [JSON.stringify(ids), workspaceId, pattern],
        );
        const usual = new Map(amounts.map((a) => [a.id, Number(a.amount)]));
        return rows.map((r) => ({
          description: r.description,
          uses: Number(r.uses),
          kind: r.kind,
          accountId: r.account_id,
          lastValues: values.get(r.id) ?? {},
          lastTaxes: parseTaxes(r.taxes).map(({ taxId }) => ({ taxId })),
          last: r.last,
          usualMinor: usual.get(r.id) ?? null,
        }));
      });
    },

    habits: (workspaceId) => readTx(deps, (tx) => loadHabits(tx, workspaceId)),
    fillContext: (workspaceId, opts) => readTx(deps, (tx) => loadFillContext(tx, workspaceId, opts)),

    async createMany(input) {
      return mutate(deps, input.workspaceId, 'transactions.createMany', async (ctx) => {
        const result = await insertBatch(ctx, input);
        await recordBatch(ctx, input, result);
        return { batchId: result.batchId, ids: result.ids };
      });
    },
  };
  return service;
}
