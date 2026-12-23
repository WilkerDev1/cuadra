// Cadena del historial (docs/PLAN-0.2.md §3). Cada acción de audit_log ocupa una posición en la cadena de su
// ámbito (el espacio, o '' para la instalación) y lleva el hash de la anterior. Cada movimiento que la acción
// tocó queda sellado con su contenido final, y esos sellos entran en el hash de la acción.
//
// Qué detecta: cambiar un movimiento, una acción o sus líneas por fuera de la app; quitar una acción de en
// medio. Qué no detecta por sí sola: recalcular la cadena entera o cortar el final. Para eso están los códigos
// de verificación impresos y la numeración sin huecos de cada cuenta.
//
// Los sellos se calculan con lo que se lee de la base, no con lo que el servicio cree haber escrito.
import type { SqlExecutor, SqlValue } from '../ports';
import { runSeries } from '../ports';
import { sha256Hex } from '../sha256';
import { insertSql, selectColumns, type AuditChangeRecord, type AuditLogRecord, type FieldValueRecord, type TransactionRecord } from '../sql/rows';
import type { Id } from '../types';

/** Versión del contenido que se resume. Cambiar qué entra en el hash exige subirla y seguir sabiendo leer la 1. */
const SEAL_VERSION = 1;
const CHAIN_VERSION = 1;
/** Filas por consulta al leer o escribir en bloque. */
const CHUNK = 500;

export type SealPair = readonly [transactionId: Id, hash: string];

/** Ámbito de la cadena de una acción. */
export const scopeOf = (workspaceId: Id | null): string => workspaceId ?? '';

/** Impuesto de un movimiento, tal como entra en su sello. */
export type SealTax = readonly [taxId: Id, baseMinor: number, amountMinor: number];

/**
 * Sello de un movimiento: 128 bits de SHA-256 de todo lo que lo define. `values` y `taxes`, en cualquier orden.
 * Sin impuestos, el contenido es el mismo que antes de que existieran: los sellos anteriores siguen valiendo.
 */
export function sealOf(t: TransactionRecord, values: readonly FieldValueRecord[], taxes: readonly SealTax[] = []): string {
  const fields = values
    .map((v) => [v.field_id, v.value_text, v.value_number, v.value_date, v.value_option_id, v.value_bool] as const)
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0));
  return sha256Hex(
    JSON.stringify([
      SEAL_VERSION, t.id, t.account_id, t.seq, t.kind, t.direction, t.amount_minor, t.date, t.description, t.notes,
      t.status, t.void_reason, t.voided_at, t.batch_id, t.transfer_group_id, t.recorded_at, fields,
      ...(taxes.length > 0 ? [[...taxes].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))] : []),
    ]),
  ).slice(0, 32);
}

/** Hash de una acción en su posición. `changes` en orden de ord; `seals`, en cualquier orden. */
export function chainHash(
  at: { scope: string; pos: number; prevHash: string },
  action: AuditLogRecord,
  changes: readonly AuditChangeRecord[],
  seals: readonly SealPair[],
): string {
  return sha256Hex(
    JSON.stringify([
      CHAIN_VERSION, at.scope, at.pos, at.prevHash,
      action.id, action.at, action.action, action.entity_type, action.entity_id, action.account_id, action.batch_id,
      action.message, action.params, action.meta,
      changes.map((c) => [c.entity_id, c.path, c.old_value, c.new_value]),
      [...seals].sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0)),
    ]),
  );
}

export async function chainHead(tx: SqlExecutor, scope: string): Promise<{ pos: number; hash: string } | null> {
  const row = await tx.get<{ pos: number; hash: string }>(
    'SELECT pos, hash FROM audit_chain WHERE scope = ? ORDER BY pos DESC LIMIT 1',
    [scope],
  );
  return row ?? null;
}

/**
 * Sellos del contenido actual de los movimientos de un espacio: todos, o solo los que la transacción en curso
 * tocó. CROSS JOIN fija el orden: se parte de los tocados (pocos) y no de la tabla entera.
 */
export async function currentSeals(tx: SqlExecutor, workspaceId: Id, which: 'all' | 'touched'): Promise<SealPair[]> {
  const from = which === 'all' ? 'transactions t' : 'sys_unsealed u CROSS JOIN transactions t ON t.id = u.transaction_id';
  const out: SealPair[] = [];
  let after = '';
  for (;;) {
    const rows = await tx.all<TransactionRecord & { taxes: string }>(
      `SELECT ${selectColumns('transactions', 't')},
         (SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor)) FROM transaction_taxes x WHERE x.transaction_id = t.id) AS taxes
       FROM ${from}
       WHERE t.id > ? AND t.workspace_id = ? ORDER BY t.id LIMIT ${CHUNK}`,
      [after, workspaceId],
    );
    const last = rows[rows.length - 1];
    if (last === undefined) return out;
    const values = await tx.all<FieldValueRecord>(
      `SELECT ${selectColumns('transaction_field_values', 'v')} FROM transaction_field_values v
       WHERE v.transaction_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(rows.map((r) => r.id))],
    );
    const byTx = new Map<Id, FieldValueRecord[]>();
    for (const v of values) {
      const list = byTx.get(v.transaction_id);
      if (list) list.push(v);
      else byTx.set(v.transaction_id, [v]);
    }
    for (const r of rows) out.push([r.id, sealOf(r, byTx.get(r.id) ?? [], JSON.parse(r.taxes) as SealTax[])]);
    if (rows.length < CHUNK) return out;
    after = last.id;
  }
}

/**
 * Encadena acciones que ya estaban en el historial antes de que hubiera cadena (libro de una versión anterior,
 * respaldo antiguo, espacio importado). No sella movimientos: nadie sabe cómo los dejó cada una.
 */
async function chainLegacy(tx: SqlExecutor, scope: string, before: Id): Promise<{ pos: number; hash: string } | null> {
  let head: { pos: number; hash: string } | null = null;
  let after = '';
  for (;;) {
    const actions = await tx.all<AuditLogRecord>(
      `SELECT ${selectColumns('audit_log')} FROM audit_log
       WHERE id > ? AND id <> ? AND workspace_id IS ? ORDER BY id LIMIT ${CHUNK}`,
      [after, before, scope === '' ? null : scope],
    );
    const last = actions[actions.length - 1];
    if (last === undefined) return head;
    const changes = await tx.all<AuditChangeRecord>(
      `SELECT ${selectColumns('audit_log_changes')} FROM audit_log_changes
       WHERE action_id IN (SELECT value FROM json_each(?)) ORDER BY action_id, ord`,
      [JSON.stringify(actions.map((a) => a.id))],
    );
    const byAction = new Map<Id, AuditChangeRecord[]>();
    for (const c of changes) {
      const list = byAction.get(c.action_id);
      if (list) list.push(c);
      else byAction.set(c.action_id, [c]);
    }
    const rows: SqlValue[][] = [];
    for (const action of actions) {
      const at: { scope: string; pos: number; prevHash: string } = { scope, pos: (head?.pos ?? 0) + 1, prevHash: head?.hash ?? '' };
      const hash = chainHash(at, action, byAction.get(action.id) ?? [], []);
      rows.push([action.id, scope, at.pos, at.prevHash, hash]);
      head = { pos: at.pos, hash };
    }
    await tx.runMany(insertSql('audit_chain'), rows);
    if (actions.length < CHUNK) return head;
    after = last.id;
  }
}

/**
 * Pone la acción recién escrita al final de la cadena de su ámbito y sella los movimientos que tocó. La primera
 * vez que un ámbito con historia previa entra en la cadena, encadena lo anterior y sella todos sus movimientos.
 */
export async function sealAction(tx: SqlExecutor, actionId: Id): Promise<void> {
  const action = await tx.get<AuditLogRecord>(`SELECT ${selectColumns('audit_log')} FROM audit_log WHERE id = ?`, [actionId]);
  if (action === undefined) throw new Error('sealAction: la acción no existe');
  const scope = scopeOf(action.workspace_id);
  let head = await chainHead(tx, scope);
  let seals: SealPair[] = [];
  if (head === null) {
    head = await chainLegacy(tx, scope, actionId);
    if (scope !== '') seals = await currentSeals(tx, scope, 'all');
  } else if (scope !== '') {
    seals = await currentSeals(tx, scope, 'touched');
  }
  const changes = await tx.all<AuditChangeRecord>(
    `SELECT ${selectColumns('audit_log_changes')} FROM audit_log_changes WHERE action_id = ? ORDER BY ord`,
    [actionId],
  );
  const at = { scope, pos: (head?.pos ?? 0) + 1, prevHash: head?.hash ?? '' };
  const hash = chainHash(at, action, changes, seals);
  for (let i = 0; i < seals.length; i += CHUNK) {
    await tx.runMany(insertSql('audit_seals'), seals.slice(i, i + CHUNK).map(([id, seal]) => [id, actionId, seal]));
  }
  await runSeries(tx, [
    { sql: insertSql('audit_chain'), params: [actionId, scope, at.pos, at.prevHash, hash] },
    ...(seals.length > 0
      ? [{ sql: 'DELETE FROM sys_unsealed WHERE transaction_id IN (SELECT transaction_id FROM audit_seals WHERE action_id = ?)', params: [actionId] }]
      : []),
  ]);
}
