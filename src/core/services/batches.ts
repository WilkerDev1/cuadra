// Lotes y captura rápida (ARCHITECTURE.md 3.5, F-44/45/46, I-14).
// - capture: valida fila a fila (las vacías se ignoran), suma solo las válidas, compara con el total de
//   control y, si cuadra o se acepta el descuadre, guarda todo en UN lote con UNA acción de historial.
// - void/restore: anulan o restauran el lote entero en una acción; restaurar solo revive lo que anuló el
//   lote (voided_with_batch = 1), nunca lo anulado a mano antes.
import { DomainError, isDomainError, type ErrorCode } from '../errors';
import { closedThrough } from '../integrity/period';
import { MAX_MINOR, Money, type MoneyParseError } from '../money';
import type { SqlExecutor } from '../ports';
import { batchRowsSql } from '../sql/filter';
import { selectColumns, toBatch, type BatchRecord } from '../sql/rows';
import type { Batch, FieldValues, Id, IsoDate, Minor, Mutation, Warning } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { applyEffects, linksOf, rulesFor, type LinkEffect } from './movement-guard';
import { receiptHeadSql } from './receipts';
import { countOptionUses } from './option-links';
import { insertBatch, type CreateManyInput, type TxDraft } from './transactions';
import {
  assertAccount,
  assertAmount,
  assertLeg,
  computeWarnings,
  draftLegs,
  isStorableDate,
  loadWorkspaceContext,
  normalizeValues,
  resolveForeignAccounts,
  type Leg,
  type WorkspaceContext,
} from './validation';

export interface CaptureRow {
  amount: string | Minor;
  description: string;
  notes?: string;
  values?: FieldValues;
  date?: IsoDate;
}
export interface CaptureInput {
  workspaceId: Id;
  accountId: Id;
  kind: 'income' | 'expense';
  date: IsoDate;
  rows: CaptureRow[];
  controlTotalMinor?: Minor | null;
  acceptControlMismatch?: boolean;
  label?: string;
}
export type CaptureRowError = { index: number; error: ErrorCode | MoneyParseError };
export type CaptureResult =
  | {
      status: 'saved';
      batchId: Id;
      savedRowIndexes: number[];
      rowErrors: CaptureRowError[];
      warnings: Array<{ index: number; warnings: Warning[] }>;
    }
  | { status: 'control_mismatch'; sumMinor: Minor; controlTotalMinor: Minor; differenceMinor: Minor } // nada guardado
  | { status: 'nothing_to_save'; rowErrors: CaptureRowError[] };

/** De un lote, solo estos movimientos: es la vuelta atrás de una acción que movió unos y no todos. */
export interface BatchRows {
  only?: readonly Id[];
}

export interface BatchesService {
  /** F-44/45/46: valida por fila; filas vacías se ignoran; total de control sobre filas válidas. */
  capture(input: CaptureInput): Promise<CaptureResult>;
  /** Calcula suma/diferencia sin guardar (para el pie de la tabla en vivo). */
  previewCapture(input: CaptureInput): Promise<{
    sumMinor: Minor;
    differenceMinor: Minor | null;
    rowErrors: Array<{ index: number; error: string }>;
    validCount: number;
  }>;
  list(workspaceId: Id, opts?: { source?: Batch['source']; limit?: number }): Promise<Batch[]>;
  get(id: Id): Promise<Batch>;
  /** Anula todos los activos del lote (marca voided_with_batch=1). Una sola acción de historial. */
  void(id: Id, reason?: string, opts?: BatchRows): Promise<Mutation<{ voidedCount: number }>>;
  /** Restaura solo los que anuló el lote, no los anulados a mano antes. */
  restore(id: Id, opts?: BatchRows): Promise<Mutation<{ restoredCount: number }>>;
}

// ── Captura: filas → borradores ──────────────────────────────────────────────────────

const isBlank = (v: unknown) => v === undefined || v === null || (typeof v === 'string' && v.trim() === '');

/** Fila vacía: sin monto, sin descripción, sin notas y sin valores. Se ignora sin error. */
function isEmptyRow(row: CaptureRow): boolean {
  return (
    isBlank(row.amount) &&
    isBlank(row.description) &&
    isBlank(row.notes) &&
    Object.values(normalizeValues(row.values)).every((v) => v === null)
  );
}

export interface ParsedCapture {
  ws: WorkspaceContext;
  valid: Array<{ index: number; draft: TxDraft }>;
  rowErrors: CaptureRowError[];
  sumMinor: Minor;
  control: Minor | null;
}

/** Validación de cabecera y filas en memoria sobre un `WorkspaceContext` ya cargado. No escribe. */
export function parseCaptureInContext(ws: WorkspaceContext, locale: string, input: CaptureInput): ParsedCapture {
  if (input.kind !== 'income' && input.kind !== 'expense') {
    throw new DomainError('kind_change_forbidden', { kind: input.kind });
  }
  assertAccount(ws, input.accountId, { isNew: true });
  const control = input.controlTotalMinor ?? null;
  if (control !== null) assertAmount(control, { field: 'controlTotalMinor' });

  const currency = {
    code: ws.workspace.currency_code,
    minorDigits: (ws.workspace.minor_digits === 0 || ws.workspace.minor_digits === 3 ? ws.workspace.minor_digits : 2) as 0 | 2 | 3,
    ...(ws.workspace.currency_symbol ? { symbol: ws.workspace.currency_symbol } : {}),
  };
  const valid: ParsedCapture['valid'] = [];
  const rowErrors: CaptureRowError[] = [];
  // Suma exacta: una fila que haría pasar la suma del lote de MAX_MINOR se marca too_large (no RangeError).
  let running = 0n;
  input.rows.forEach((row, index) => {
    if (isEmptyRow(row)) return;
    let amountMinor: Minor;
    if (typeof row.amount === 'number') {
      if (!Money.isValidAmount(row.amount)) {
        rowErrors.push({ index, error: 'invalid_amount' });
        return;
      }
      amountMinor = row.amount;
    } else {
      const parsed = Money.parseExpression(typeof row.amount === 'string' ? row.amount : '', { locale, currency });
      if (!parsed.ok) {
        rowErrors.push({ index, error: parsed.error });
        return;
      }
      amountMinor = parsed.value;
    }
    const date = row.date ?? input.date;
    if (!isStorableDate(date)) {
      rowErrors.push({ index, error: 'invalid_date' });
      return;
    }
    const draft: TxDraft = {
      accountId: input.accountId,
      kind: input.kind,
      amountMinor,
      date,
      description: typeof row.description === 'string' ? row.description.trim() : '',
      notes: (row.notes ?? '').trim(),
      ...(row.values ? { values: row.values } : {}),
    };
    try {
      for (const leg of draftLegs(draft)) assertLeg(ws, leg, { isNew: true, rawValues: normalizeValues(row.values) });
    } catch (error) {
      if (isDomainError(error)) {
        rowErrors.push({ index, error: error.code });
        return;
      }
      throw error;
    }
    if (running + BigInt(amountMinor) > BigInt(MAX_MINOR)) {
      rowErrors.push({ index, error: 'too_large' });
      return;
    }
    running += BigInt(amountMinor);
    valid.push({ index, draft });
  });
  return { ws, valid, rowErrors, sumMinor: Number(running), control };
}

/** Validación de cabecera (lanza) y de filas (se recogen). No escribe. */
async function parseCapture(tx: SqlExecutor, deps: Pick<CoreDeps, 'locale'>, input: CaptureInput, withVolume = false): Promise<ParsedCapture> {
  if (input.kind !== 'income' && input.kind !== 'expense') {
    throw new DomainError('kind_change_forbidden', { kind: input.kind });
  }
  const ws = await loadWorkspaceContext(tx, input.workspaceId, { withVolume });
  await resolveForeignAccounts(tx, ws, [input.accountId]);
  return parseCaptureInContext(ws, deps.locale, input);
}

/** El lote que guarda una captura ya leída (un solo sitio para batches.capture y demo). */
export function captureBatch(
  input: CaptureInput,
  parsed: Pick<ParsedCapture, 'valid' | 'control'>,
  mismatch: boolean,
): Omit<CreateManyInput, 'audit'> {
  return {
    workspaceId: input.workspaceId,
    batch: {
      source: 'capture',
      accountId: input.accountId,
      label: (input.label ?? '').trim(),
      controlTotalMinor: parsed.control,
      controlMismatchAccepted: mismatch,
    },
    drafts: parsed.valid.map((v) => v.draft),
  };
}

/** Entrada de historial de una captura guardada (un solo sitio para batches.capture y demo). */
export function captureAuditEntry(
  workspaceId: Id,
  accountId: Id,
  batchId: Id,
  input: Pick<CaptureInput, 'kind'>,
  parsed: Pick<ParsedCapture, 'valid' | 'sumMinor' | 'control'>,
  mismatch: boolean,
): AuditRecordInput {
  return {
    workspaceId,
    action: 'batch_create',
    entityType: 'batch',
    entityId: batchId,
    accountId,
    batchId,
    message: 'audit.batch.capture',
    params: {
      count: parsed.valid.length,
      sumMinor: parsed.sumMinor,
      kind: input.kind,
      source: 'capture',
      controlTotalMinor: parsed.control,
      controlMismatchAccepted: mismatch,
    },
    changes: [],
  };
}

// ── Lectura de lotes ─────────────────────────────────────────────────────────────────

/** Conteos lógicos: una transferencia o una compra dividida cuentan como un movimiento. */
const countRows = (where: string) => `(SELECT COUNT(DISTINCT COALESCE(t.transfer_group_id, t.id)) FROM transactions t
     WHERE t.id IN (${batchRowsSql('b.id')}) AND ${where} AND ${receiptHeadSql('t')})`;
const BATCH_SELECT = `SELECT ${selectColumns('batches', 'b')},
  ${countRows("t.status = 'active'")} AS active_count,
  ${countRows("t.status = 'voided'")} AS voided_count,
  ${countRows("t.status = 'voided' AND t.voided_with_batch = 1")} AS restorable_count
  FROM batches b`;

type BatchRow = BatchRecord & { active_count: number; voided_count: number; restorable_count: number };

async function loadBatch(ex: SqlExecutor, id: Id): Promise<Batch> {
  const r = await ex.get<BatchRow>(`${BATCH_SELECT} WHERE b.id = ?`, [id]);
  if (!r) throw new DomainError('not_found', { entity: 'batch', id });
  return toBatch(r);
}

async function workspaceOfBatch(ex: Pick<SqlExecutor, 'get'>, id: Id): Promise<Id> {
  const r = await ex.get<{ workspace_id: string }>('SELECT workspace_id FROM batches WHERE id = ?', [id]);
  if (!r) throw new DomainError('not_found', { entity: 'batch', id });
  return r.workspace_id;
}

type BatchTxRow = {
  id: string;
  account_id: string;
  direction: 'in' | 'out';
  amount_minor: number;
  date: IsoDate;
  description: string;
  status: 'active' | 'voided';
  /** Lo que va junto: los dos lados de una transferencia o las partes de una compra. */
  group_id: string | null;
  void_reason: string | null;
};
/** Los que se piden, o todos los del lote. */
const ONLY = '(:only IS NULL OR id IN (SELECT value FROM json_each(:only)))';
const onlyOf = (opts: BatchRows | undefined): string | null => (opts?.only === undefined ? null : JSON.stringify(opts.only));
const BATCH_TX = `SELECT id, account_id, direction, amount_minor, date, description, status, void_reason,
  COALESCE(transfer_group_id, (SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = transactions.id)) AS group_id FROM transactions`;

/** De unas opciones, las que desactivó deshacer una importación (no la persona) y pueden volver. */
export async function removedByUndo(tx: Pick<SqlExecutor, 'all'>, optionIds: readonly Id[]): Promise<Id[]> {
  if (optionIds.length === 0) return [];
  const rows = await tx.all<{ id: string }>(
    `SELECT o.id FROM json_each(?) j JOIN field_options o ON o.id = j.value
     WHERE o.deactivated_at IS NOT NULL AND o.merged_into_id IS NULL
       AND NOT EXISTS (SELECT 1 FROM field_options x WHERE x.field_id = o.field_id AND x.deactivated_at IS NULL AND x.label = o.label COLLATE NOCASE)
       AND (SELECT action FROM audit_log WHERE id = MAX(
         COALESCE((SELECT MAX(action_id) FROM audit_log_changes WHERE entity_id = o.id AND path = 'active'), ''),
         COALESCE((SELECT MAX(a.id) FROM audit_log a JOIN audit_log_changes c ON c.action_id = a.id AND c.path = 'active'
                   WHERE a.entity_type = 'option' AND a.entity_id = o.id), ''))) = 'batch_void'`,
    [JSON.stringify(optionIds)],
  );
  return rows.map((r) => r.id);
}

/** Las mismas reglas que al anular o restaurar uno a uno: basta un movimiento que no se pueda tocar para no tocar ninguno. */
async function guardRows(tx: SqlExecutor, workspaceId: Id, rows: readonly BatchTxRow[], status: BatchTxRow['status']): Promise<LinkEffect[]> {
  const links = await linksOf(tx, rows.map((r) => r.id));
  const changes = rows.map((r) => {
    const before = { id: r.id, direction: r.direction, amountMinor: Number(r.amount_minor), date: r.date, status: r.status };
    return { before, after: { ...before, status } };
  });
  return rulesFor(links, changes, await closedThrough(tx, workspaceId));
}

/** Lo justo para los avisos al restaurar: el saldo y si mientras tanto se anotó otra vez. */
const restoredLeg = (r: BatchTxRow): Leg => ({
  accountId: r.account_id,
  kind: 'income',
  direction: r.direction,
  amountMinor: Number(r.amount_minor),
  date: r.date,
  description: r.description,
  notes: '',
  values: {},
});

/**
 * Las opciones que nacieron con una importación se van con ella: deshacerla lo deshace todo, y las que ya usa otra cosa se
 * quedan. Al restaurar un lote vuelven las que usan sus movimientos y quitó un deshacer, las creara quien las creara.
 */
async function toggleOptions(ctx: UowCtx, batch: Batch, active: boolean, rows: readonly BatchTxRow[]): Promise<AuditRecordInput['changes']> {
  if (batch.source !== 'import') return [];
  const ids = active ? await removedByUndo(ctx.tx, await usedBy(ctx.tx, batch.id, rows.map((r) => r.id))) : await noLongerUsed(ctx.tx, batch.id);
  if (ids.length === 0) return [];
  const now = ctx.clock.now().toISOString();
  await ctx.tx.run('UPDATE field_options SET deactivated_at = ?, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))', [active ? null : now, now, JSON.stringify(ids)]);
  ctx.touch('field_options');
  return ids.map((entityId) => ({ entityId, path: 'active', old: !active, new: active }));
}

/** Las opciones que usan unos movimientos de un lote. */
async function usedBy(tx: Pick<SqlExecutor, 'all'>, batchId: Id, rows: readonly Id[]): Promise<Id[]> {
  const found = await tx.all<{ id: string }>(
    `SELECT DISTINCT v.value_option_id AS id FROM transaction_field_values v
     WHERE v.value_option_id IS NOT NULL AND v.transaction_id IN (${batchRowsSql(':batch')}) AND v.transaction_id IN (SELECT value FROM json_each(:only))`,
    { batch: batchId, only: JSON.stringify(rows) },
  );
  return found.map((r) => r.id);
}

/**
 * De las que nacieron con este lote, las que ya solo usan movimientos anulados con su lote: este, o el de una vez anterior
 * que se trajo lo mismo.
 */
async function noLongerUsed(tx: Pick<SqlExecutor, 'all' | 'get'>, batchId: Id): Promise<Id[]> {
  const rows = await tx.all<{ id: string; gone: number }>(
    `SELECT o.id, (SELECT COUNT(*) FROM transaction_field_values v JOIN transactions t ON t.id = v.transaction_id
       WHERE v.value_option_id = o.id AND t.status = 'voided' AND t.voided_with_batch = 1) AS gone
     FROM json_each((SELECT meta FROM batches WHERE id = ?), '$.createdOptionIds') j
     JOIN field_options o ON o.id = j.value WHERE o.deactivated_at IS NULL`,
    [batchId],
  );
  const out: Id[] = [];
  for (const r of rows) if ((await countOptionUses(tx, r.id)) === Number(r.gone)) out.push(r.id);
  return out;
}

const logicalCount = (rows: readonly BatchTxRow[]) => new Set(rows.map((r) => r.group_id ?? r.id)).size;

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createBatchesService(deps: CoreDeps): BatchesService {
  return {
    async capture(input) {
      const m = await mutate(deps, input.workspaceId, 'batches.capture', async (ctx): Promise<CaptureResult> => {
        const parsed = await parseCapture(ctx.tx, deps, input, true);
        if (parsed.valid.length === 0) return { status: 'nothing_to_save', rowErrors: parsed.rowErrors };
        const mismatch = parsed.control !== null && parsed.control !== parsed.sumMinor;
        if (mismatch && input.acceptControlMismatch !== true) {
          return {
            status: 'control_mismatch',
            sumMinor: parsed.sumMinor,
            controlTotalMinor: parsed.control!,
            differenceMinor: Money.sub(parsed.sumMinor, parsed.control!),
          };
        }
        // Avisos por fila con el saldo corriendo en el orden de la tabla (antes de escribir).
        const perRow = await computeWarnings(
          ctx.tx,
          parsed.valid.map((v) => ({ legs: draftLegs(v.draft) })),
          { today: ctx.clock.today() },
        );
        const result = await insertBatch(
          { ...ctx, warn: () => undefined }, // los avisos van por fila, no en la mutación
          captureBatch(input, parsed, mismatch),
          undefined,
          { ws: parsed.ws, rowWarnings: true },
        );
        await ctx.audit.record(ctx.tx, captureAuditEntry(input.workspaceId, input.accountId, result.batchId, input, parsed, mismatch));
        return {
          status: 'saved',
          batchId: result.batchId,
          savedRowIndexes: parsed.valid.map((v) => v.index),
          rowErrors: parsed.rowErrors,
          warnings: parsed.valid
            .map((v, i) => ({ index: v.index, warnings: perRow[i] ?? [] }))
            .filter((w) => w.warnings.length > 0),
        };
      });
      return m.value;
    },

    async previewCapture(input) {
      return readTx(deps, async (tx) => {
        const parsed = await parseCapture(tx, deps, input);
        return {
          sumMinor: parsed.sumMinor,
          differenceMinor: parsed.control === null ? null : Money.sub(parsed.sumMinor, parsed.control),
          rowErrors: parsed.rowErrors,
          validCount: parsed.valid.length,
        };
      });
    },

    async list(workspaceId, opts = {}) {
      const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 100), 1), 1000);
      return readTx(deps, async (tx) => {
        const rows = await tx.all<BatchRow>(
          `${BATCH_SELECT} WHERE b.workspace_id = ? ${opts.source ? 'AND b.source = ?' : ''}
           ORDER BY b.created_at DESC, b.id DESC LIMIT ?`,
          opts.source ? [workspaceId, opts.source, limit] : [workspaceId, limit],
        );
        return rows.map(toBatch);
      });
    },

    async get(id) {
      return readTx(deps, (tx) => loadBatch(tx, id));
    },

    async void(id, reason, opts) {
      const why = typeof reason === 'string' && reason.trim() !== '' ? reason.trim() : null;
      const workspaceId = await workspaceOfBatch(deps.driver, id);
      return mutate(deps, workspaceId, 'batches.void', async (ctx) => {
        const batch = await loadBatch(ctx.tx, id);
        const rows = await ctx.tx.all<BatchTxRow>(
          `${BATCH_TX} WHERE id IN (${batchRowsSql(':batch')}) AND status = 'active' AND ${ONLY} ORDER BY account_id, seq`,
          { batch: id, only: onlyOf(opts) },
        );
        if (rows.length === 0) throw new DomainError('already_voided', { batchId: id });
        const effects = await guardRows(ctx.tx, workspaceId, rows, 'voided');
        const [warnings = []] = await computeWarnings(
          ctx.tx,
          [{ legs: [], previous: rows.map((r) => ({ accountId: r.account_id, date: r.date, signedMinor: Money.signed(Number(r.amount_minor), r.direction) })) }],
          { today: ctx.clock.today(), basic: false, duplicates: false },
        );
        for (const w of warnings) ctx.warn(w);
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run(
          `UPDATE transactions SET status = 'voided', void_reason = :why, voided_at = :now, voided_with_batch = 1, updated_at = :now
           WHERE id IN (${batchRowsSql(':batch')}) AND status = 'active' AND ${ONLY}`,
          { why, now, batch: id, only: onlyOf(opts) },
        );
        const voidedCount = logicalCount(rows);
        const linked = [...(await applyEffects(ctx, effects)), ...(await toggleOptions(ctx, batch, false, rows))];
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'batch_void',
          entityType: 'batch',
          entityId: id,
          accountId: batch.accountId,
          batchId: id,
          message: 'audit.batch.void',
          params: { count: voidedCount, reason: why, label: batch.label, source: batch.source },
          changes: [...rows.map((r) => ({ entityId: r.id, path: 'status', old: 'active', new: 'voided' })), ...linked],
        });
        ctx.touch('transactions');
        return { voidedCount };
      });
    },

    async restore(id, opts) {
      const workspaceId = await workspaceOfBatch(deps.driver, id);
      return mutate(deps, workspaceId, 'batches.restore', async (ctx) => {
        const batch = await loadBatch(ctx.tx, id);
        const rows = await ctx.tx.all<BatchTxRow>(
          `${BATCH_TX} WHERE id IN (${batchRowsSql(':batch')}) AND status = 'voided' AND voided_with_batch = 1 AND ${ONLY} ORDER BY account_id, seq`,
          { batch: id, only: onlyOf(opts) },
        );
        if (rows.length === 0) throw new DomainError('not_voided', { batchId: id });
        const effects = await guardRows(ctx.tx, workspaceId, rows, 'active');
        const [warnings = []] = await computeWarnings(
          ctx.tx,
          [{ legs: rows.map((r) => restoredLeg(r)) }],
          { today: ctx.clock.today(), basic: false },
        );
        for (const w of warnings) ctx.warn(w);
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run(
          `UPDATE transactions SET status = 'active', void_reason = NULL, voided_at = NULL, voided_with_batch = 0, updated_at = :now
           WHERE id IN (${batchRowsSql(':batch')}) AND status = 'voided' AND voided_with_batch = 1 AND ${ONLY}`,
          { now, batch: id, only: onlyOf(opts) },
        );
        const restoredCount = logicalCount(rows);
        const linked = [...(await applyEffects(ctx, effects)), ...(await toggleOptions(ctx, batch, true, rows))];
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'batch_restore',
          entityType: 'batch',
          entityId: id,
          accountId: batch.accountId,
          batchId: id,
          message: 'audit.batch.restore',
          params: { count: restoredCount, label: batch.label, source: batch.source },
          changes: [
            ...rows.flatMap((r) => [
              { entityId: r.id, path: 'status', old: 'voided', new: 'active' },
              // Con qué motivo estaba anulado: sin él, volver a anularlo lo dejaría en blanco.
              ...(r.void_reason === null ? [] : [{ entityId: r.id, path: 'void_reason', old: r.void_reason, new: null }]),
            ]),
            ...linked,
          ],
        });
        ctx.touch('transactions');
        return { restoredCount };
      });
    },
  };
}
