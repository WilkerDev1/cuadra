// Lotes y captura rápida (ARCHITECTURE.md 3.5, F-44/45/46, I-14).
// - capture: valida fila a fila (las vacías se ignoran), suma solo las válidas, compara con el total de
//   control y, si cuadra o se acepta el descuadre, guarda todo en UN lote con UNA acción de historial.
// - void/restore: anulan o restauran el lote entero en una acción; restaurar solo revive lo que anuló el
//   lote (voided_with_batch = 1), nunca lo anulado a mano antes.
import { DomainError, type ErrorCode } from '../errors';
import { closedThrough } from '../integrity/period';
import { Money, type MoneyParseError } from '../money';
import type { SqlExecutor } from '../ports';
import { batchRowsSql } from '../sql/filter';
import { selectColumns, toBatch, type BatchRecord } from '../sql/rows';
import type { Batch, FieldValues, Id, IsoDate, Minor, Mutation, Warning } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { papersOf } from './batch-paper';
import { recurringBatches, repeatBatch, type BatchRepeat, type RecurringBatch } from './batch-repeat';
import { previewBatch, saveBatch, type BatchInput, type BatchPreview, type BatchSaveResult } from './batch-save';
import { applyEffects, linksOf, rulesFor, type LinkEffect } from './movement-guard';
import { receiptHeadSql } from './receipts';
import { countOptionUses } from './option-links';
import { computeWarnings, type Leg } from './validation';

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
  /** El borrador de donde salen las filas: lo guardado se quita de él en la misma transacción (`BatchInput.draft`). */
  draft?: NonNullable<BatchInput['draft']>;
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
  /**
   * Guarda un lote con filas de cualquier clase y cuenta, o completa uno (`batchId`). Lo que no se puede guardar vuelve
   * con su fila y su motivo; lo demás entra en una transacción y con una sola acción de historial.
   */
  save(input: BatchInput): Promise<Mutation<BatchSaveResult>>;
  /** Lo que pasaría al guardar, sin escribir: la suma del papel, el estado de cada fila, si cuadra y por qué no. */
  preview(input: BatchInput): Promise<BatchPreview>;
  /** Repetir un lote: sus filas con lo que sigue valiendo y los montos como propuesta. `date`: con qué fecha se guardaría. */
  repeat(batchId: Id, opts?: { date?: IsoDate }): Promise<BatchRepeat>;
  /** Qué lotes ofrecer repetir: los anotados a mano que se repiten por su nombre. */
  recurring(workspaceId: Id, opts?: { limit?: number }): Promise<RecurringBatch[]>;
  list(workspaceId: Id, opts?: { source?: Batch['source']; limit?: number }): Promise<Batch[]>;
  get(id: Id): Promise<Batch>;
  /** Anula todos los activos del lote (marca voided_with_batch=1). Una sola acción de historial. */
  void(id: Id, reason?: string, opts?: BatchRows): Promise<Mutation<{ voidedCount: number }>>;
  /** Restaura solo los que anuló el lote, no los anulados a mano antes. */
  restore(id: Id, opts?: BatchRows): Promise<Mutation<{ restoredCount: number }>>;
}

// ── Captura de una sola clase y cuenta: un caso del guardado de lotes (batch-save.ts) ─────────────

export const asBatch = (input: CaptureInput): BatchInput => {
  if (input.kind !== 'income' && input.kind !== 'expense') throw new DomainError('kind_change_forbidden', { kind: input.kind });
  return {
    ...input,
    // Aquí la cuenta, la clase y la fecha son del lote: una fila no las cambia.
    rows: input.rows.map((r) => ({ amount: r.amount, description: r.description, ...(r.notes === undefined ? {} : { notes: r.notes }), ...(r.values === undefined ? {} : { values: r.values }), ...(r.date === undefined ? {} : { date: r.date }) })),
    required: [],
  };
};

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

/** Cada lote con su papel, como está ahora. */
async function withPaper(ex: SqlExecutor, workspaceId: Id, rows: readonly BatchRow[]): Promise<Batch[]> {
  const papers = await papersOf(
    ex,
    workspaceId,
    rows.map((r) => ({ id: r.id, accountId: r.account_id, control: r.control_total_minor, accepted: Number(r.control_mismatch_accepted) === 1, meta: r.meta })),
  );
  return rows.map((r) => {
    const paper = papers.get(r.id)!;
    return { ...toBatch(r), controlTotalMinor: paper.controlMinor, controlMismatchAccepted: paper.accepted, paper };
  });
}

async function loadBatch(ex: SqlExecutor, id: Id): Promise<Batch> {
  const r = await ex.get<BatchRow>(`${BATCH_SELECT} WHERE b.id = ?`, [id]);
  if (!r) throw new DomainError('not_found', { entity: 'batch', id });
  return (await withPaper(ex, r.workspace_id, [r]))[0]!;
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
    save: (input) => saveBatch(deps, input),
    preview: (input) => previewBatch(deps, input),

    async capture(input) {
      const { value } = await saveBatch(deps, asBatch(input), 'capture');
      if (value.status === 'saved') {
        const { status, batchId, savedRowIndexes, rowErrors, warnings } = value;
        return { status, batchId, savedRowIndexes, rowErrors, warnings };
      }
      if (value.status === 'nothing_to_save') return { status: value.status, rowErrors: value.rowErrors };
      const { status, sumMinor, controlTotalMinor, differenceMinor } = value;
      return { status, sumMinor, controlTotalMinor, differenceMinor };
    },

    async previewCapture(input) {
      const p = await previewBatch(deps, asBatch(input));
      return {
        sumMinor: p.paper.sumMinor,
        differenceMinor: p.differenceMinor,
        rowErrors: p.rows.flatMap((r) => (r.state === 'error' ? [{ index: r.index, error: r.error! }] : r.missing?.[0] === 'amount' ? [{ index: r.index, error: 'empty' }] : r.missing === undefined ? [] : [{ index: r.index, error: 'description_required' }])),
        validCount: p.counts.ready,
      };
    },

    repeat: (batchId, opts) => repeatBatch(deps, batchId, opts),
    recurring: (workspaceId, opts) => recurringBatches(deps, workspaceId, opts),

    async list(workspaceId, opts = {}) {
      const limit = Math.min(Math.max(Math.trunc(opts.limit ?? 100), 1), 1000);
      return readTx(deps, async (tx) => {
        const rows = await tx.all<BatchRow>(
          `${BATCH_SELECT} WHERE b.workspace_id = ? ${opts.source ? 'AND b.source = ?' : ''}
           ORDER BY b.created_at DESC, b.id DESC LIMIT ?`,
          opts.source ? [workspaceId, opts.source, limit] : [workspaceId, limit],
        );
        return withPaper(tx, workspaceId, rows);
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
