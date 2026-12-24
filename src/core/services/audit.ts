// Historial (ARCHITECTURE.md 3.5). Solo-añadir: una acción por guardado y sus líneas de cambio
// (valor anterior y nuevo por campo). El escritor lo usa la unidad de trabajo; la lectura sirve el
// historial general (P-12, con filtros y paginación) y el de cada entidad (P-09).
import { addDays, fromIsoDate, isIsoDate } from '../dates';
import { DomainError } from '../errors';
import { runSeries, type Clock, type IdGen, type SqlExecutor, type SqlStep, type SqlValue } from '../ports';
import {
  insertSql,
  multiInsertSteps,
  recordValues,
  selectColumns,
  toAuditEntry,
  toJson,
  type AuditChangeRecord,
  type AuditLogRecord,
} from '../sql/rows';
import type { Actor, AuditAction, AuditEntry, FieldValue, Id, IsoDate, Page, Transaction } from '../types';
import { readTx, type CoreDeps } from '../uow';

export type { AuditAction, AuditEntry } from '../types';

/** Qué parte del historial. Todo se combina con «y». */
export interface AuditFilter {
  from?: IsoDate;
  to?: IsoDate;
  accountId?: Id;
  actions?: AuditAction[];
  entityType?: string;
  /** Alguno de estos tipos de cosa. */
  entityTypes?: readonly string[];
  /** Solo lo que hizo el asistente o un programa conectado. */
  assisted?: boolean;
  /** Solo lo que llegó por ahí: el asistente de dentro, un programa conectado, la terminal o el teléfono. */
  via?: Actor['via'];
  /** Lo que puede ver una conexión: ni los permisos de las conexiones ni lo que hizo otra (`seenByConnection`). */
  seenBy?: Id;
  /** Solo lo de un grupo. */
  group?: Id;
}
export interface AuditService {
  list(workspaceId: Id, input: AuditFilter & { limit?: number; cursor?: string }): Promise<Page<AuditEntry>>;
  /** Cuántas entradas cumplen, sin leerlas. */
  count(workspaceId: Id, input: AuditFilter): Promise<number>;
  forEntity(entityType: string, entityId: Id): Promise<AuditEntry[]>;
}

export type AuditRecordInput = Omit<AuditEntry, 'id' | 'at' | 'changes' | 'reverted' | 'author' | 'group' | 'undoes'> & {
  changes: Array<{ entityId?: Id; path: string; old?: unknown; new?: unknown }>;
};

// Interno, lo usan todos los servicios dentro de la misma transacción:
export interface AuditWriter {
  record(tx: SqlExecutor, entry: AuditRecordInput): Promise<Id>;
}

/** La acción y sus líneas tal como se guardan. La comparten el escritor de siempre y la carga en bloque del ejemplo. */
export function auditRecordsOf(id: Id, at: string, entry: AuditRecordInput, meta: string | null = null): { record: AuditLogRecord; changes: AuditChangeRecord[] } {
  return {
    record: {
      id,
      workspace_id: entry.workspaceId,
      at,
      action: entry.action,
      entity_type: entry.entityType,
      entity_id: entry.entityId,
      account_id: entry.accountId,
      batch_id: entry.batchId,
      message: entry.message,
      params: entry.params === null ? null : toJson(entry.params),
      meta,
    },
    changes: entry.changes.map((c, ord) => ({
      action_id: id,
      ord,
      entity_id: c.entityId ?? null,
      path: c.path,
      old_value: toJson(c.old),
      new_value: toJson(c.new),
    })),
  };
}

/** Escribe audit_log + audit_log_changes con el tx recibido en una sola ida. `old`/`new` undefined → NULL. `meta`, de author.ts. */
export function createAuditWriter(deps: { clock: Clock; ids: IdGen; meta?: string }): AuditWriter {
  return {
    async record(tx, entry) {
      const id = deps.ids.next();
      const { record, changes } = auditRecordsOf(id, deps.clock.now().toISOString(), entry, deps.meta ?? null);
      const logStep: SqlStep = { sql: insertSql('audit_log'), params: recordValues('audit_log', record) };
      if (changes.length === 0) {
        await tx.run(logStep.sql, logStep.params);
        return id;
      }
      const changeRows = changes.map((c) => recordValues('audit_log_changes', c));
      if (changeRows.length <= 200) {
        await runSeries(tx, [logStep, ...multiInsertSteps('audit_log_changes', changeRows, 200)]);
      } else {
        await tx.run(logStep.sql, logStep.params);
        for (const step of multiInsertSteps('audit_log_changes', changeRows, 200)) {
          await tx.run(step.sql, step.params);
        }
      }
      return id;
    },
  };
}

// ── Diff ─────────────────────────────────────────────────────────────────────────────

function sameValue(a: FieldValue | undefined, b: FieldValue | undefined): boolean {
  if (a === undefined || b === undefined) return a === b;
  if (a.type !== b.type) return false;
  if (a.type === 'list') return a.optionId === (b as typeof a).optionId;
  return Object.is(a.value, (b as typeof a).value);
}

/**
 * Diff de dos instantáneas → líneas de cambio. Si no hay líneas, el servicio NO escribe acción.
 * Rutas: kind | direction (solo si el tipo no cambió: saldo inicial) | amount_minor | date | description |
 * notes | status | void_reason | field:<fieldId> | tax:<taxId>. Un valor ausente es null (en ambos lados).
 */
export function diffTransaction(before: Transaction, after: Transaction): Array<{ path: string; old: unknown; new: unknown }> {
  const lines: Array<{ path: string; old: unknown; new: unknown }> = [];
  const push = (path: string, old: unknown, next: unknown) => {
    if (!Object.is(old, next)) lines.push({ path, old, new: next });
  };
  if (before.kind !== after.kind) push('kind', before.kind, after.kind);
  else push('direction', before.direction, after.direction);
  push('amount_minor', before.amountMinor, after.amountMinor);
  push('date', before.date, after.date);
  push('description', before.description, after.description);
  push('notes', before.notes, after.notes);
  push('status', before.status, after.status);
  push('void_reason', before.voidReason ?? null, after.voidReason ?? null);
  const fieldIds = [...new Set([...Object.keys(before.values), ...Object.keys(after.values)])].sort();
  for (const fieldId of fieldIds) {
    const a = before.values[fieldId];
    const b = after.values[fieldId];
    if (!sameValue(a, b)) lines.push({ path: `field:${fieldId}`, old: a ?? null, new: b ?? null });
  }
  const taxOf = (t: Transaction, taxId: Id) => t.taxes.find((x) => x.taxId === taxId);
  for (const taxId of [...new Set([...before.taxes, ...after.taxes].map((x) => x.taxId))].sort()) {
    const [a, b] = [taxOf(before, taxId), taxOf(after, taxId)].map((x) => (x ? { baseMinor: x.baseMinor, amountMinor: x.amountMinor } : null));
    if (a?.baseMinor !== b?.baseMinor || a?.amountMinor !== b?.amountMinor) lines.push({ path: `tax:${taxId}`, old: a, new: b });
  }
  return lines;
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

const AUDIT_COLUMNS = selectColumns('audit_log', 'a');
const CHANGE_COLUMNS = selectColumns('audit_log_changes');
const marks = (n: number) => Array.from({ length: n }, () => '?').join(', ');

/** Acciones de lote que "crean" sus movimientos sin líneas por fila: el historial de cada uno las incluye. */
const BATCH_CREATE_ACTIONS: readonly AuditAction[] = ['batch_create', 'import', 'demo_seed', 'template_apply'];

/** Entradas con sus líneas (opcionalmente solo las de ciertas entidades). Orden de `records`. */
export async function withChanges(
  ex: SqlExecutor,
  records: readonly AuditLogRecord[],
  onlyEntities?: readonly Id[],
): Promise<AuditEntry[]> {
  if (records.length === 0) return [];
  const ids = records.map((r) => r.id);
  let sql = `SELECT ${CHANGE_COLUMNS} FROM audit_log_changes WHERE action_id IN (${marks(ids.length)})`;
  const params: SqlValue[] = [...ids];
  if (onlyEntities && onlyEntities.length > 0) {
    sql += ` AND (entity_id IS NULL OR entity_id IN (${marks(onlyEntities.length)}))`;
    params.push(...onlyEntities);
  }
  const changes = await ex.all<AuditChangeRecord>(`${sql} ORDER BY action_id, ord`, params);
  const byAction = new Map<Id, AuditChangeRecord[]>();
  for (const c of changes) {
    const list = byAction.get(c.action_id);
    if (list) list.push(c);
    else byAction.set(c.action_id, [c]);
  }
  return records.map((r) => toAuditEntry(r, byAction.get(r.id) ?? []));
}

/**
 * Historial de un movimiento, más reciente primero: sus acciones propias, las de su transferencia (los dos
 * lados), las de lote que lo tocaron (anular/restaurar lote, con su línea) y la que creó su lote.
 */
export async function transactionHistory(ex: SqlExecutor, id: Id): Promise<AuditEntry[]> {
  const tx = await ex.get<{ id: string; transfer_group_id: string | null; batch_id: string | null }>(
    'SELECT id, transfer_group_id, batch_id FROM transactions WHERE id = ?',
    [id],
  );
  if (!tx) return [];
  const sides = tx.transfer_group_id
    ? (await ex.all<{ id: string }>('SELECT id FROM transactions WHERE transfer_group_id = ?', [tx.transfer_group_id])).map((r) => r.id)
    : [id];
  const records = await ex.all<AuditLogRecord>(
    `SELECT ${AUDIT_COLUMNS} FROM audit_log a
     WHERE (a.entity_type = 'transaction' AND a.entity_id IN (${marks(sides.length)}))
        OR (a.entity_type = 'transfer' AND a.entity_id = ?)
        OR a.id IN (SELECT c.action_id FROM audit_log_changes c WHERE c.entity_id IN (${marks(sides.length)}))
        OR (a.batch_id = ? AND a.action IN (${marks(BATCH_CREATE_ACTIONS.length)}) AND a.message <> 'audit.batch.append'
            AND NOT EXISTS (SELECT 1 FROM audit_log_changes c JOIN audit_log p ON p.id = c.action_id
              WHERE c.entity_id IN (${marks(sides.length)}) AND c.path = '*' AND p.message = 'audit.batch.append'))
     ORDER BY a.at DESC, a.id DESC`,
    [...sides, tx.transfer_group_id, ...sides, tx.batch_id, ...BATCH_CREATE_ACTIONS, ...sides],
  );
  return withChanges(ex, records, sides);
}

/** De estos grupos, los que ya se deshicieron. */
export async function undoneGroups(ex: SqlExecutor, workspaceId: Id, groups: readonly Id[]): Promise<Set<Id>> {
  const rows = await ex.all<{ id: Id }>(
    `SELECT DISTINCT meta ->> '$.deshace' AS id FROM audit_log
     WHERE workspace_id = ? AND meta ->> '$.deshace' IN (SELECT value FROM json_each(?))`,
    [workspaceId, JSON.stringify(groups)],
  );
  return new Set(rows.map((r) => r.id));
}

/** Lo que otra acción ya deshizo. Se mira en todo el historial: ni los filtros ni las páginas lo cambian. */
async function withReverted(ex: SqlExecutor, workspaceId: Id, items: AuditEntry[]): Promise<AuditEntry[]> {
  const rows = await ex.all<{ id: Id; rest: number | null }>(
    `SELECT params ->> '$.reverts' AS id, params ->> '$.left' AS rest FROM audit_log
     WHERE workspace_id = ? AND message IN ('audit.bulk.revert', 'audit.schedule.undo', 'audit.allocation.undo')
       AND params ->> '$.reverts' IN (SELECT value FROM json_each(?)) ORDER BY rowid`,
    [workspaceId, JSON.stringify(items.map((e) => e.id))],
  );
  // La última vuelta atrás dice cómo quedó.
  const by = new Map(rows.map((r) => [r.id, r.rest === null ? ('all' as const) : ('part' as const)]));
  // Un grupo se deshace entero. Solo se pregunta si la página trae alguno.
  const groups = [...new Set(items.flatMap((e) => e.group ?? []))];
  if (groups.length > 0) {
    const undone = await undoneGroups(ex, workspaceId, groups);
    for (const e of items) if (e.group !== undefined && undone.has(e.group)) by.set(e.id, 'all');
  }
  return items.map((e) => (by.has(e.id) ? { ...e, reverted: by.get(e.id)! } : e));
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 500;

function encodeCursor(r: Pick<AuditLogRecord, 'at' | 'id'>): string {
  return `${r.at}|${r.id}`;
}
function decodeCursor(cursor: string | undefined): { at: string; id: string } | null {
  if (cursor === undefined || cursor === '') return null;
  const i = cursor.indexOf('|');
  if (i <= 0 || i === cursor.length - 1) throw new DomainError('not_found', { entity: 'cursor', cursor });
  return { at: cursor.slice(0, i), id: cursor.slice(i + 1) };
}

/** Inicio del día local `iso` como marca UTC (el historial guarda `at` en UTC). */
function localDayStart(iso: IsoDate): string {
  return fromIsoDate(iso).toISOString();
}

/** Lo mismo que `seenBy`, para las listas que ya vienen leídas. */
export const seenByConnection = ({ message, author }: Pick<AuditEntry, 'message' | 'author'>, connection: Id): boolean =>
  !message.startsWith('connections.') && (author === undefined || author.via === 'assistant' || author.connection === connection);

/** Las condiciones de `list` y de `count`: las mismas para las dos. */
function auditWhere(workspaceId: Id, input: AuditFilter): { where: string[]; params: Record<string, SqlValue> } {
  const where: string[] = ['a.workspace_id = :ws'];
  const params: Record<string, SqlValue> = { ws: workspaceId };
  if (input.from !== undefined) {
    if (!isIsoDate(input.from)) throw new DomainError('invalid_date', { from: input.from });
    where.push('a.at >= :from');
    params['from'] = localDayStart(input.from);
  }
  if (input.to !== undefined) {
    if (!isIsoDate(input.to)) throw new DomainError('invalid_date', { to: input.to });
    where.push('a.at < :to');
    params['to'] = localDayStart(addDays(input.to, 1));
  }
  if (input.actions && input.actions.length > 0) {
    const keys = input.actions.map((action, i) => {
      params[`act${i}`] = action;
      return `:act${i}`;
    });
    where.push(`a.action IN (${keys.join(', ')})`);
  }
  if (input.entityType !== undefined) {
    where.push('a.entity_type = :et');
    params['et'] = input.entityType;
  }
  if (input.entityTypes && input.entityTypes.length > 0) {
    const keys = input.entityTypes.map((type, i) => {
      params[`et${i}`] = type;
      return `:et${i}`;
    });
    where.push(`a.entity_type IN (${keys.join(', ')})`);
  }
  if (input.assisted === true) where.push("a.meta ->> '$.via' IS NOT NULL");
  if (input.via !== undefined) {
    where.push("a.meta ->> '$.via' = :via");
    params['via'] = input.via;
  }
  if (input.seenBy !== undefined) {
    where.push("a.message NOT LIKE 'connections.%' AND (a.meta ->> '$.via' IS NULL OR a.meta ->> '$.via' = 'assistant' OR a.meta ->> '$.conexion' = :seen)");
    params['seen'] = input.seenBy;
  }
  if (input.group !== undefined) {
    where.push("a.meta ->> '$.grupo' = :grp");
    params['grp'] = input.group;
  }
  if (input.accountId !== undefined) {
    // La cuenta de la acción, la de cualquier movimiento que la acción tocó (otro lado de una
    // transferencia, filas de un lote anulado) o la de los movimientos de un lote multi-cuenta.
    where.push(`(a.account_id = :acc
      OR EXISTS (SELECT 1 FROM audit_log_changes c JOIN transactions t ON t.id = c.entity_id
                 WHERE c.action_id = a.id AND t.account_id = :acc)
      OR (a.account_id IS NULL AND a.batch_id IS NOT NULL
          AND EXISTS (SELECT 1 FROM transactions t WHERE t.batch_id = a.batch_id AND t.account_id = :acc)))`);
    params['acc'] = input.accountId;
  }
  return { where, params };
}

export function createAuditService(deps: CoreDeps): AuditService {
  return {
    async list(workspaceId, input) {
      const { where, params } = auditWhere(workspaceId, input);
      const cursor = decodeCursor(input.cursor);
      if (cursor) {
        where.push('(a.at < :cat OR (a.at = :cat AND a.id < :cid))');
        params['cat'] = cursor.at;
        params['cid'] = cursor.id;
      }
      const limit = Math.min(Math.max(Math.trunc(input.limit ?? DEFAULT_LIMIT), 1), MAX_LIMIT);
      params['lim'] = limit + 1;
      return readTx(deps, async (tx) => {
        const records = await tx.all<AuditLogRecord>(
          `SELECT ${AUDIT_COLUMNS} FROM audit_log a WHERE ${where.join(' AND ')}
           ORDER BY a.at DESC, a.id DESC LIMIT :lim`,
          params,
        );
        const page = records.slice(0, limit);
        const items = await withReverted(tx, workspaceId, await withChanges(tx, page));
        const last = page[page.length - 1];
        return { items, nextCursor: records.length > limit && last ? encodeCursor(last) : null };
      });
    },

    async count(workspaceId, input) {
      const { where, params } = auditWhere(workspaceId, input);
      return readTx(deps, async (tx) => Number((await tx.get<{ n: number }>(`SELECT COUNT(*) AS n FROM audit_log a WHERE ${where.join(' AND ')}`, params))?.n ?? 0));
    },

    async forEntity(entityType, entityId) {
      return readTx(deps, async (tx) => {
        if (entityType === 'transaction') return transactionHistory(tx, entityId);
        const records = await tx.all<AuditLogRecord>(
          `SELECT ${AUDIT_COLUMNS} FROM audit_log a
           WHERE (a.entity_type = ? AND a.entity_id = ?)
              OR a.id IN (SELECT c.action_id FROM audit_log_changes c WHERE c.entity_id = ?)
           ORDER BY a.at DESC, a.id DESC`,
          [entityType, entityId, entityId],
        );
        return withChanges(tx, records);
      });
    },
  };
}
