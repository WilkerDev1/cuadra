// Resumen de una conciliación terminada: lo que tapa la diferencia (sus líneas, sus parejas, los montos y si cuentan).
// La acción que la termina lo guarda y verificar lo vuelve a calcular. No lleva ids: así vale también para el espacio
// importado, que los cambia.
import type { SqlExecutor } from '../ports';
import { sha256Hex } from '../sha256';
import type { Id } from '../types';

type LineRow = { statement_id: string; ord: number; date: string; amount_minor: number; description: string; reference: string; ignored: number };
type ItemRow = { statement_id: string; seq: number; signed: number; active: number; ord: number | null };

/** De una conciliación (`id`) o de todas las terminadas de un espacio, en dos viajes. */
export async function statementDigests(tx: Pick<SqlExecutor, 'all'>, of: { id: Id } | { workspaceId: Id }): Promise<Map<Id, string>> {
  const [where, param] = 'id' in of ? ['s.id = ?', of.id] : ["s.workspace_id = ? AND s.status = 'done'", of.workspaceId];
  const lines = await tx.all<LineRow>(
    `SELECT l.statement_id, l.ord, l.date, l.amount_minor, l.description, l.reference, l.ignored_at IS NOT NULL AS ignored
     FROM statements s JOIN statement_lines l ON l.statement_id = s.id WHERE ${where} ORDER BY l.statement_id, l.ord`,
    [param],
  );
  const items = await tx.all<ItemRow>(
    `SELECT i.statement_id, t.seq, CASE t.direction WHEN 'in' THEN t.amount_minor ELSE -t.amount_minor END AS signed,
       t.status = 'active' AS active, l.ord
     FROM statements s JOIN statement_items i ON i.statement_id = s.id JOIN transactions t ON t.id = i.transaction_id
     LEFT JOIN statement_lines l ON l.id = i.line_id WHERE ${where} ORDER BY i.statement_id, t.seq`,
    [param],
  );
  const content = new Map<Id, [unknown[], unknown[]]>();
  const partsOf = (id: Id): [unknown[], unknown[]] => {
    const known = content.get(id);
    if (known !== undefined) return known;
    const fresh: [unknown[], unknown[]] = [[], []];
    content.set(id, fresh);
    return fresh;
  };
  for (const l of lines) partsOf(l.statement_id)[0].push([Number(l.ord), l.date, Number(l.amount_minor), l.description, l.reference, Number(l.ignored)]);
  for (const i of items) partsOf(i.statement_id)[1].push([Number(i.seq), Number(i.signed), Number(i.active), i.ord === null ? null : Number(i.ord)]);
  return new Map([...content].map(([id, c]) => [id, sha256Hex(JSON.stringify(c))]));
}
/** Una terminada sin líneas ni movimientos (cuenta a cero) también tiene resumen. */
export const EMPTY_STATEMENT_DIGEST = sha256Hex(JSON.stringify([[], []]));
