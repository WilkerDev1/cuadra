// Volcado canónico de una base: todas las tablas, repartidas por espacio, sin ids ni horas. Sirve para
// comprobar que dos formas de cargar el ejemplo dejan el MISMO libro (mismos movimientos, saldos, sellos e
// historial). No usa nada del respaldo a propósito: si aquel olvidara una tabla, esto la seguiría viendo.
//
// - Cada id se cambia por «tabla#orden», con el orden contado dentro de su espacio (los uuidv7 salen ordenados
//   por creación, así que da igual cuántos ids se hayan gastado en otros espacios).
// - De las marcas de tiempo queda el día.
// - Los hashes de la cadena y de los sellos dependen de ids y horas: se tapan. Que sean correctos lo dice
//   integrity.verify, y qué sella cada acción queda en las filas de audit_seals.
import { sha256Hex } from '../core/sha256';
import type { SqlExecutor, SqlValue } from '../core/ports';

/** uuidv7 (los de siempre) y uuidv8 (los del catálogo contable, derivados del id del espacio). */
const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[78][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/g;
/** Código de verificación de un cierre: sale del hash de la cadena. */
const CODE = /"code":"[0-9A-Z]{12}"/g;
const STAMP = /(\d{4}-\d{2}-\d{2})T\d{2}:\d{2}:\d{2}(?:\.\d+)?Z/g;
const HASH_COLUMNS = new Set(['audit_chain.hash', 'audit_chain.prev_hash', 'audit_seals.hash', 'verification_codes.code', 'verification_codes.chain_hash']);
/** Fuera: cuándo se migró y la marca de lo que falta por sellar (debe estar vacía; se comprueba aparte). */
const SKIP = new Set(['schema_migrations']);
export const INSTALLATION = '(instalación)';

type Row = Record<string, SqlValue>;
export type BookDump = Record<string /* espacio */, Record<string /* tabla */, string[] /* filas, ordenadas */>>;

export async function dumpBook(db: SqlExecutor): Promise<BookDump> {
  const names = (await db.all<{ name: string }>("SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT LIKE 'sqlite_%' ORDER BY name"))
    .map((r) => r.name)
    .filter((n) => !SKIP.has(n));
  const tables = new Map<string, Row[]>();
  for (const name of names) tables.set(name, await db.all<Row>(`SELECT * FROM ${name}`));

  // ── A qué espacio pertenece cada id: lo dicen las filas con workspace_id y, desde ellas, sus hijas. ──
  const spaceOfId = new Map<string, string>();
  for (const r of tables.get('workspaces') ?? []) spaceOfId.set(String(r['id']), String(r['id']));
  const spaceOfRow = (table: string, r: Row): string | null => {
    if (table === 'workspaces') return String(r['id']);
    if (table === 'audit_chain') return String(r['scope']);
    if (table === 'settings') return String(r['scope_id']);
    if ('workspace_id' in r) return r['workspace_id'] === null ? '' : String(r['workspace_id']);
    for (const v of Object.values(r)) {
      const found = typeof v === 'string' ? spaceOfId.get(v) : undefined;
      if (found !== undefined) return found;
    }
    return null;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const [table, rows] of tables) {
      for (const r of rows) {
        if (typeof r['id'] !== 'string' || spaceOfId.has(r['id'])) continue;
        const space = spaceOfRow(table, r);
        if (space === null) continue;
        spaceOfId.set(r['id'], space);
        changed = true;
      }
    }
  }

  // ── Cómo se llama cada id: la tabla donde nace (su columna `id`) o, si no tiene, la columna donde aparece. ──
  const kindOf = new Map<string, string>();
  for (const [table, rows] of tables) {
    for (const r of rows) if (typeof r['id'] === 'string' && r['id'].length === 36) kindOf.set(r['id'], table);
  }
  const rowsBySpace: Array<{ space: string; table: string; row: Row }> = [];
  for (const [table, rows] of tables) {
    for (const row of rows) {
      const space = spaceOfRow(table, row) ?? '';
      rowsBySpace.push({ space, table, row });
      for (const [column, v] of Object.entries(row)) {
        if (typeof v !== 'string') continue;
        for (const id of v.match(UUID) ?? []) {
          if (!kindOf.has(id)) kindOf.set(id, column);
          if (!spaceOfId.has(id)) spaceOfId.set(id, space);
        }
      }
    }
  }
  const groups = new Map<string, string[]>();
  for (const [id, kind] of kindOf) {
    const key = `${spaceOfId.get(id) ?? ''}\u0000${kind}`;
    const list = groups.get(key);
    if (list) list.push(id);
    else groups.set(key, [id]);
  }
  // Los derivados (v8) no salen en orden de creación: se ordenan por lo que dice su fila.
  const said = new Map<string, string>();
  for (const rows of tables.values()) {
    for (const r of rows) {
      const id = r['id'];
      if (typeof id === 'string' && id[14] === '8') said.set(id, JSON.stringify(Object.values(r).filter((v) => typeof v !== 'string' || (v.match(UUID) === null && v.match(STAMP) === null))));
    }
  }
  const token = new Map<string, string>();
  for (const [key, ids] of groups) {
    const kind = key.slice(key.indexOf('\u0000') + 1);
    const order = (id: string) => said.get(id) ?? id;
    ids.sort((a, b) => (order(a) < order(b) ? -1 : order(a) > order(b) ? 1 : 0)).forEach((id, i) => token.set(id, `${kind}#${i + 1}`));
  }

  const spaceName = new Map<string, string>([['', INSTALLATION]]);
  for (const r of tables.get('workspaces') ?? []) spaceName.set(String(r['id']), String(r['name']));

  const out: BookDump = {};
  for (const { space, table, row } of rowsBySpace) {
    const canonical = Object.keys(row)
      .sort()
      .map((column) => {
        const v = row[column] ?? null;
        if (HASH_COLUMNS.has(`${table}.${column}`)) return [column, v === '' ? '' : v === null ? null : '#'];
        if (v instanceof Uint8Array) return [column, sha256Hex(v)];
        if (typeof v !== 'string') return [column, v];
        return [column, v.replace(UUID, (id) => token.get(id) ?? id).replace(STAMP, '$1T··').replace(CODE, '"code":"#"')];
      });
    const tablesOf = (out[spaceName.get(space) ?? space] ??= {});
    (tablesOf[table] ??= []).push(JSON.stringify(Object.fromEntries(canonical)));
  }
  for (const tablesOf of Object.values(out)) for (const rows of Object.values(tablesOf)) rows.sort();
  return out;
}

/** «filas · huella» por espacio y tabla: lo que se guarda en la instantánea. */
export function digestBook(dump: BookDump): Record<string, Record<string, string>> {
  return Object.fromEntries(
    Object.keys(dump)
      .sort()
      .map((space) => [
        space,
        Object.fromEntries(
          Object.keys(dump[space]!)
            .sort()
            .map((table) => [table, `${dump[space]![table]!.length} · ${sha256Hex(dump[space]![table]!.join('\n')).slice(0, 20)}`]),
        ),
      ]),
  );
}
