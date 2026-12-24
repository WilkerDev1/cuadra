// Cadena del historial (docs/PLAN-0.2.md §3). Cada acción de audit_log ocupa una posición en la cadena de su
// ámbito (el espacio, o '' para la instalación) y lleva el hash de la anterior. Cada movimiento que la acción
// tocó queda sellado con su contenido final, y esos sellos entran en el hash de la acción.
//
// Qué detecta: cambiar un movimiento, una acción o sus líneas por fuera de la app; quitar una acción de en
// medio. Qué no detecta por sí sola: recalcular la cadena entera o cortar el final. Para eso están los códigos
// de verificación impresos y la numeración sin huecos de cada cuenta.
//
// Los sellos se calculan con lo que se lee de la base, no con lo que el servicio cree haber escrito. Y antes de
// volver a sellar un movimiento se comprueba que lo que había era lo último sellado: si no, alguien lo cambió por
// fuera, y sellarlo de nuevo borraría la prueba. Ese movimiento se queda con su sello viejo y verificar lo señala.
import type { SqlExecutor, SqlStep, SqlValue } from '../ports';
import { runSeries } from '../ports';
import { sha256Hex } from '../sha256';
import {
  insertSql,
  jsonObjectSql,
  multiInsertSteps,
  selectColumns,
  type AuditChangeRecord,
  type AuditLogRecord,
  type FieldValueRecord,
  type TransactionRecord,
} from '../sql/rows';
import type { Id } from '../types';

/** Versión del contenido que se resume. Cambiar qué entra en el hash exige subirla y seguir sabiendo leer la 1. */
const SEAL_VERSION = 1;
const CHAIN_VERSION = 1;
/** Filas por consulta al leer o escribir en bloque. */
const CHUNK = 500;

export type SealPair = readonly [transactionId: Id, hash: string];

/** Ámbito de la cadena de una acción. */
export const scopeOf = (workspaceId: Id | null): string => workspaceId ?? '';

/** Fuera del sello: search_text (sale de la descripción y las notas) y updated_at (cuándo, no qué). */
export type SealedMovement = Omit<TransactionRecord, 'search_text' | 'updated_at'>;
export type SealedValue = Omit<FieldValueRecord, 'transaction_id'>;
/** Impuesto de un movimiento, tal como entra en su sello. */
export type SealedTax = readonly [taxId: Id, baseMinor: number, amountMinor: number];

const byFirst = <T extends readonly [string, ...unknown[]]>(a: T, b: T): number => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0);
const byFieldId = (a: SealedValue, b: SealedValue): number => (a.field_id < b.field_id ? -1 : a.field_id > b.field_id ? 1 : 0);

/** Serializa texto simple (ids, fechas, claves ASCII sin comillas ni barras) sin invocar JSON.stringify. */
function jsonCleanOrEscape(s: string | null): string {
  if (s === null) return 'null';
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c < 0x20 || c === 0x22 || c === 0x5c) return JSON.stringify(s);
  }
  return `"${s}"`;
}

/**
 * Sello de un movimiento: 128 bits de SHA-256 de todo lo que lo define. `values` y `taxes`, en cualquier orden.
 * Sin impuestos, el contenido es el mismo que antes de que existieran: los sellos anteriores siguen valiendo.
 */
export function sealOf(t: SealedMovement, values: readonly SealedValue[], taxes: readonly SealedTax[] = []): string {
  let fieldsJson = '[]';
  const vlen = values.length;
  if (vlen === 1) {
    const v = values[0]!;
    fieldsJson = `[["${v.field_id}",${jsonCleanOrEscape(v.value_text)},${v.value_number === null ? 'null' : JSON.stringify(v.value_number)},${jsonCleanOrEscape(v.value_date)},${jsonCleanOrEscape(v.value_option_id)},${v.value_bool === null ? 'null' : v.value_bool}]]`;
  } else if (vlen > 1) {
    const sorted = values.slice().sort(byFieldId);
    let parts = '[';
    for (let i = 0; i < vlen; i++) {
      const v = sorted[i]!;
      if (i > 0) parts += ',';
      parts += `["${v.field_id}",${jsonCleanOrEscape(v.value_text)},${v.value_number === null ? 'null' : JSON.stringify(v.value_number)},${jsonCleanOrEscape(v.value_date)},${jsonCleanOrEscape(v.value_option_id)},${v.value_bool === null ? 'null' : v.value_bool}]`;
    }
    fieldsJson = parts + ']';
  }

  let out = `[${SEAL_VERSION},"${t.id}","${t.workspace_id}","${t.account_id}",${t.seq},"${t.kind}","${t.direction}",${t.amount_minor},"${t.date}",${jsonCleanOrEscape(t.description)},${t.notes === '' ? '""' : jsonCleanOrEscape(t.notes)},"${t.status}",${jsonCleanOrEscape(t.void_reason)},${jsonCleanOrEscape(t.voided_at)},${t.voided_with_batch},${jsonCleanOrEscape(t.batch_id)},${jsonCleanOrEscape(t.transfer_group_id)},"${t.recorded_at}",${fieldsJson}`;

  if (taxes.length > 0) {
    const sortedTaxes = taxes.length > 1 ? taxes.slice().sort(byFirst) : taxes;
    out += ',[';
    for (let i = 0; i < sortedTaxes.length; i++) {
      const x = sortedTaxes[i]!;
      if (i > 0) out += ',';
      out += `["${x[0]}",${x[1]},${x[2]}]`;
    }
    out += ']';
  }
  out += ']';
  return sha256Hex(out).slice(0, 32);
}

/** Sello de la imagen que dejó el trigger en sys_unsealed.before (vista sys_movement_image). */
function sealOfImage(image: string): string {
  const { t, v, x } = JSON.parse(image) as { t: SealedMovement; v: Array<SealedValue & { value_number: string | null }>; x: SealedTax[] };
  return sealOf(t, v.map((f) => ({ ...f, value_number: f.value_number === null ? null : Number(f.value_number) })), x);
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
      [...seals].sort(byFirst),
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

/** Agrupa filas por una clave, conservando el orden. */
export function groupBy<T>(rows: readonly T[], key: (row: T) => string): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const row of rows) {
    const k = key(row);
    const list = out.get(k);
    if (list) list.push(row);
    else out.set(k, [row]);
  }
  return out;
}

/** Impuestos del movimiento `t`, leídos con él para no gastar otro viaje. */
type WithTaxes = { taxes: string };
const TAXES_EXPR = `(SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor))
  FROM transaction_taxes x WHERE x.transaction_id = t.id)`;
const TAXES_OF_T = `${TAXES_EXPR} AS taxes`;

/** Sellos del contenido actual de unas filas ya leídas con sus impuestos (una consulta para sus valores). */
async function sealRows<T extends SealedMovement & WithTaxes>(tx: SqlExecutor, rows: readonly T[]): Promise<Array<{ row: T; seal: string }>> {
  if (rows.length === 0) return [];
  const values = groupBy(
    await tx.all<FieldValueRecord>(
      `SELECT ${selectColumns('transaction_field_values', 'v')} FROM transaction_field_values v
       WHERE v.transaction_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(rows.map((r) => r.id))],
    ),
    (v) => v.transaction_id,
  );
  return rows.map((row) => ({ row, seal: sealOf(row, values.get(row.id) ?? [], JSON.parse(row.taxes) as SealedTax[]) }));
}

/** Sellos del contenido actual de todos los movimientos de un espacio. */
export async function currentSeals(tx: SqlExecutor, workspaceId: Id): Promise<SealPair[]> {
  const out: SealPair[] = [];
  let after = '';
  for (;;) {
    const rows = await tx.all<TransactionRecord & WithTaxes>(
      `SELECT ${selectColumns('transactions', 't')}, ${TAXES_OF_T} FROM transactions t
       WHERE t.id > ? AND +t.workspace_id = ? ORDER BY t.id LIMIT ${CHUNK}`, // «+»: por id, sin ordenar el libro en cada lote
      [after, workspaceId],
    );
    for (const { row, seal } of await sealRows(tx, rows)) out.push([row.id, seal]);
    const last = rows[rows.length - 1];
    if (last === undefined || rows.length < CHUNK) return out;
    after = last.id;
  }
}

/** Último sello de cada movimiento según la cadena de un ámbito. */
async function lastSeals(tx: SqlExecutor, scope: string, ids: readonly Id[]): Promise<Map<Id, string>> {
  const rows = await tx.all<{ id: string; hash: string }>(
    `SELECT s.transaction_id AS id, s.hash AS hash FROM audit_seals s CROSS JOIN audit_chain c ON c.action_id = s.action_id
     WHERE s.transaction_id IN (SELECT value FROM json_each(?)) AND c.scope = ? ORDER BY c.pos`,
    [JSON.stringify(ids), scope],
  );
  return new Map(rows.map((r) => [r.id, r.hash]));
}

/**
 * Sellos nuevos de los movimientos que tocó la transacción en curso, sin los que ya venían alterados por fuera.
 * CROSS JOIN fija el orden: se parte de los tocados (pocos) y no de la tabla entera.
 */
async function touchedSeals(tx: SqlExecutor, scope: string): Promise<SealPair[]> {
  const out: SealPair[] = [];
  let after = '';
  for (;;) {
    const rows = await tx.all<TransactionRecord & WithTaxes & { before: string | null }>(
      `SELECT ${selectColumns('transactions', 't')}, ${TAXES_OF_T}, u.before AS before
       FROM sys_unsealed u CROSS JOIN transactions t ON t.id = u.transaction_id
       WHERE u.transaction_id > ? AND t.workspace_id = ? ORDER BY u.transaction_id LIMIT ${CHUNK}`,
      [after, scope],
    );
    const existing = rows.filter((r) => r.before !== null).map((r) => r.id);
    const known = existing.length > 0 ? await lastSeals(tx, scope, existing) : new Map<Id, string>();
    const clean = rows.filter((r) => r.before === null || sealOfImage(r.before) === known.get(r.id));
    for (const { row, seal } of await sealRows(tx, clean)) out.push([row.id, seal]);
    const last = rows[rows.length - 1];
    if (last === undefined || rows.length < CHUNK) return out;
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
       WHERE id > ? AND id <> ? AND +workspace_id IS ? ORDER BY id LIMIT ${CHUNK}`,
      [after, before, scope === '' ? null : scope],
    );
    const last = actions[actions.length - 1];
    if (last === undefined) return head;
    const changes = await tx.all<AuditChangeRecord>(
      `SELECT ${selectColumns('audit_log_changes')} FROM audit_log_changes
       WHERE action_id IN (SELECT value FROM json_each(?)) ORDER BY action_id, ord`,
      [JSON.stringify(actions.map((a) => a.id))],
    );
    const byAction = groupBy(changes, (c) => c.action_id);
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

const SEALED_TX_JSON = jsonObjectSql('transactions', 't');
const SEALED_VALUE_JSON = `json_object('field_id', v.field_id, 'value_text', v.value_text, 'value_number', CASE WHEN v.value_number IS NOT NULL THEN quote(v.value_number) END, 'value_date', v.value_date, 'value_option_id', v.value_option_id, 'value_bool', v.value_bool)`;

type FastSealRow = {
  action: string | null;
  head: string | null;
  changes: string;
  unsealed_total: number;
  unsealed_scope: number;
  touched: string | null;
};

interface TouchedItem {
  t: TransactionRecord;
  v: Array<Omit<SealedValue, 'value_number'> & { value_number: string | null }>;
  x: SealedTax[];
  before: string | null;
  last_seal: string | null;
}

type LightSealRow = {
  action: string | null;
  head_pos: number | null;
  head_hash: string | null;
  changes: string;
  has_unsealed: number;
};

/**
 * Pone la acción recién escrita al final de la cadena de su ámbito y sella los movimientos que tocó. La primera
 * vez que un ámbito con historia previa entra en la cadena, encadena lo anterior y sella todos sus movimientos.
 * Devuelve true si ya comprobó y limpió todo `sys_unsealed` (ahorra la consulta `hasUnsealed` en uow.ts).
 */
export async function sealAction(tx: SqlExecutor, actionId: Id, mayHaveMovements = true): Promise<boolean> {
  // Camino ligero cuando la acción no tocó movimientos (cuentas, campos, comprobantes, vistas, fijos…):
  // evita construir CTEs y subconsultas JSON sobre transactions/sys_unsealed. Si por descuido hubiera algo en
  // sys_unsealed o la cadena aún no existiera, cae al camino completo sin perder ninguna garantía.
  if (!mayHaveMovements) {
    const light = await tx.get<LightSealRow>(
      `SELECT
         (SELECT ${jsonObjectSql('audit_log', 'a')} FROM audit_log a WHERE a.id = :id) AS action,
         (SELECT c.pos FROM audit_chain c WHERE c.scope = COALESCE((SELECT workspace_id FROM audit_log WHERE id = :id), '') ORDER BY c.pos DESC LIMIT 1) AS head_pos,
         (SELECT c.hash FROM audit_chain c WHERE c.scope = COALESCE((SELECT workspace_id FROM audit_log WHERE id = :id), '') ORDER BY c.pos DESC LIMIT 1) AS head_hash,
         (SELECT json_group_array(${jsonObjectSql('audit_log_changes', 'ch')})
            FROM (SELECT ${selectColumns('audit_log_changes')} FROM audit_log_changes WHERE action_id = :id ORDER BY ord) ch) AS changes,
         EXISTS (SELECT 1 FROM sys_unsealed) AS has_unsealed`,
      { id: actionId },
    );
    if (light === undefined || light.action === null) throw new Error('sealAction: la acción no existe');
    if (light.head_pos !== null && Number(light.has_unsealed) === 0) {
      const action = JSON.parse(light.action) as AuditLogRecord;
      const scope = scopeOf(action.workspace_id);
      const changes = light.changes === '[]' ? [] : (JSON.parse(light.changes) as AuditChangeRecord[]);
      const at = { scope, pos: Number(light.head_pos) + 1, prevHash: light.head_hash! };
      const hash = chainHash(at, action, changes, []);
      await tx.run(insertSql('audit_chain'), [actionId, scope, at.pos, at.prevHash, hash]);
      return true;
    }
  }

  // En el caso habitual (cadena iniciada y ≤ CHUNK tocados), toda la lectura sale en UNA ida al driver.
  // CROSS JOIN fija el orden: siempre se parte de sys_unsealed (pocas filas) y se busca en transactions por PK.
  const bundle = await tx.get<FastSealRow>(
    `WITH act AS MATERIALIZED (SELECT ${selectColumns('audit_log')} FROM audit_log WHERE id = :id),
          sc AS (SELECT COALESCE(workspace_id, '') AS scope FROM act),
          hd AS MATERIALIZED (SELECT c.pos, c.hash FROM audit_chain c WHERE c.scope = (SELECT scope FROM sc) ORDER BY c.pos DESC LIMIT 1),
          us AS (SELECT COUNT(*) AS total FROM sys_unsealed),
          uc AS (SELECT COUNT(*) AS in_scope FROM sys_unsealed u CROSS JOIN transactions t ON t.id = u.transaction_id WHERE t.workspace_id = (SELECT scope FROM sc))
     SELECT
       (SELECT ${jsonObjectSql('audit_log', 'a')} FROM act a) AS action,
       (SELECT json_object('pos', pos, 'hash', hash) FROM hd) AS head,
       (SELECT json_group_array(${jsonObjectSql('audit_log_changes', 'ch')})
          FROM (SELECT ${selectColumns('audit_log_changes')} FROM audit_log_changes WHERE action_id = :id ORDER BY ord) ch) AS changes,
       (SELECT total FROM us) AS unsealed_total,
       (SELECT in_scope FROM uc) AS unsealed_scope,
       CASE WHEN EXISTS (SELECT 1 FROM hd) AND (SELECT scope FROM sc) <> '' AND (SELECT in_scope FROM uc) BETWEEN 1 AND ${CHUNK} THEN (
         SELECT json_group_array(json_object(
           't', ${SEALED_TX_JSON},
           'v', json((SELECT json_group_array(${SEALED_VALUE_JSON}) FROM transaction_field_values v WHERE v.transaction_id = t.id)),
           'x', json(${TAXES_EXPR}),
           'before', u.before,
           'last_seal', CASE WHEN u.before IS NOT NULL THEN (
             SELECT s.hash FROM audit_seals s CROSS JOIN audit_chain c ON c.action_id = s.action_id
             WHERE s.transaction_id = t.id AND c.scope = t.workspace_id ORDER BY c.pos DESC LIMIT 1
           ) END
         ))
         FROM sys_unsealed u CROSS JOIN transactions t ON t.id = u.transaction_id WHERE t.workspace_id = (SELECT scope FROM sc)
       ) END AS touched`,
    { id: actionId },
  );
  if (bundle === undefined || bundle.action === null) throw new Error('sealAction: la acción no existe');
  const action = JSON.parse(bundle.action) as AuditLogRecord;
  const scope = scopeOf(action.workspace_id);
  let head: { pos: number; hash: string } | null = bundle.head === null ? null : (JSON.parse(bundle.head) as { pos: number; hash: string });
  const changes = JSON.parse(bundle.changes) as AuditChangeRecord[];
  const unsealedTotal = Number(bundle.unsealed_total);
  const unsealedScope = Number(bundle.unsealed_scope);

  let seals: SealPair[] = [];
  if (head === null) {
    head = await chainLegacy(tx, scope, actionId);
    if (scope !== '') seals = await currentSeals(tx, scope);
  } else if (bundle.touched !== null) {
    const items = JSON.parse(bundle.touched) as TouchedItem[];
    for (const item of items) {
      if (item.before !== null && sealOfImage(item.before) !== (item.last_seal ?? undefined)) continue;
      const values: SealedValue[] = item.v.map((f) => ({
        ...f,
        value_number: f.value_number === null ? null : Number(f.value_number),
      }));
      seals.push([item.t.id, sealOf(item.t, values, item.x)]);
    }
  } else if (scope !== '' && unsealedScope > 0) {
    seals = await touchedSeals(tx, scope);
  }

  const at = { scope, pos: (head?.pos ?? 0) + 1, prevHash: head?.hash ?? '' };
  const hash = chainHash(at, action, changes, seals);
  const steps: SqlStep[] = [];
  if (seals.length > 0) {
    steps.push(...multiInsertSteps('audit_seals', seals.map(([id, seal]) => [id, actionId, seal]), CHUNK));
  }
  steps.push({ sql: insertSql('audit_chain'), params: [actionId, scope, at.pos, at.prevHash, hash] });
  if (unsealedScope > 0) {
    // Todo lo del espacio queda atendido, sellado o señalado. Si queda algo de otro, `mutate` deshace.
    steps.push({
      sql: 'DELETE FROM sys_unsealed WHERE transaction_id IN (SELECT id FROM transactions t WHERE t.workspace_id = ? AND t.id = sys_unsealed.transaction_id)',
      params: [scope],
    });
  }
  await runSeries(tx, steps);
  return unsealedTotal === unsealedScope;
}

/** Una acción ya escrita en audit_log que creó movimientos. */
export interface CreationAction {
  record: AuditLogRecord;
  changes: readonly AuditChangeRecord[];
  movementIds: readonly Id[];
}

/**
 * `sealAction` para muchas acciones de una vez, cuando cada una solo CREÓ movimientos (ninguno sale en dos): los
 * mismos sellos, calculados con lo que se lee de la base, y la misma cadena. La usa la carga en bloque del ejemplo
 * (services/demo-bulk.ts). El ámbito ya tiene que tener cadena.
 */
export async function sealCreations(tx: SqlExecutor, scope: string, actions: readonly CreationAction[]): Promise<void> {
  let head = await chainHead(tx, scope);
  if (head === null) throw new Error('sealCreations: el ámbito aún no tiene cadena');
  const ids = actions.flatMap((a) => a.movementIds);
  const seals = new Map<Id, string>();
  for (let at = 0; at < ids.length; at += CHUNK) {
    const rows = await tx.all<TransactionRecord & WithTaxes>(
      `SELECT ${selectColumns('transactions', 't')}, ${TAXES_OF_T} FROM transactions t
       WHERE t.id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids.slice(at, at + CHUNK))],
    );
    for (const { row, seal } of await sealRows(tx, rows)) seals.set(row.id, seal);
  }
  const sealed: SqlValue[][] = [];
  const chained: SqlValue[][] = [];
  for (const { record, changes, movementIds } of actions) {
    const pairs = movementIds.map((id): SealPair => {
      const seal = seals.get(id);
      if (seal === undefined) throw new Error('sealCreations: falta un movimiento de la acción');
      return [id, seal];
    });
    const at: { scope: string; pos: number; prevHash: string } = { scope, pos: head.pos + 1, prevHash: head.hash };
    const hash = chainHash(at, record, changes, pairs);
    for (const [id, seal] of pairs) sealed.push([id, record.id, seal]);
    chained.push([record.id, scope, at.pos, at.prevHash, hash]);
    head = { pos: at.pos, hash };
  }
  await runSeries(tx, [...multiInsertSteps('audit_seals', sealed, CHUNK), ...multiInsertSteps('audit_chain', chained, CHUNK)]);
}

/**
 * Antes de cada mutación. En reposo no hay movimientos por sellar ni modo mantenimiento: si los hay, los dejó
 * alguien que escribió en la base por fuera. Se quitan para que la acción que empieza no selle ese cambio como
 * suyo ni corra con los triggers apagados.
 */
export async function clearForeignMarks(tx: SqlExecutor): Promise<void> {
  const found = await tx.get(
    `SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM sys_unsealed)
       OR EXISTS (SELECT 1 FROM settings WHERE scope_id = '' AND key = 'sys.maintenance')`,
  );
  if (found === undefined) return;
  await runSeries(tx, [
    { sql: 'DELETE FROM sys_unsealed' },
    { sql: "DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'" },
  ]);
}

/** ¿Quedó algún movimiento tocado sin acción que lo cubra? */
export async function hasUnsealed(tx: SqlExecutor): Promise<boolean> {
  return (await tx.get('SELECT 1 AS x FROM sys_unsealed LIMIT 1')) !== undefined;
}
