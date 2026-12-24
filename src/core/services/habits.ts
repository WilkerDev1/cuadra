// Lo que hace falta para rellenar solo (core/autofill.ts), leído de una vez: los conceptos más usados con lo último que se
// hizo con cada uno, los campos, las cuentas y los impuestos de siempre. Unas pocas lecturas, sin importar cuántos
// movimientos haya que rellenar después.
import type { FillContext, Habit } from '../autofill';
import { looksLikeVoucher } from '../fiscal/voucher';
import type { SqlExecutor } from '../ports';
import { groupFieldValues, toField, type FieldOptionRecord, type FieldRecord, type FieldValueRecord } from '../sql/rows';
import type { FieldValues, Id } from '../types';
import { receiptHeadSql } from './receipts';
import { loadTaxDefaults, loadTaxes } from './taxes';

/** Más conceptos que estos ya son de los que se usan una vez. */
export const MAX_HABITS = 2_000;

/**
 * Los valores de unos movimientos, como se pondrían hoy: sin lo desactivado, lo fusionado con su destino y sin el
 * comprobante, que es de aquel papel (repetirlo sería declararlo dos veces).
 */
export async function lastValuesOf(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<Map<Id, FieldValues>> {
  if (ids.length === 0) return new Map();
  const stored = await tx.all<FieldValueRecord & { role: string | null }>(
    `SELECT v.transaction_id, v.field_id, v.value_text, v.value_number, v.value_date, COALESCE(o.merged_into_id, v.value_option_id) AS value_option_id, v.value_bool, f.role
     FROM json_each(?) j CROSS JOIN transaction_field_values v ON v.transaction_id = j.value
     JOIN fields f ON f.id = v.field_id AND f.deactivated_at IS NULL
     LEFT JOIN field_options o ON o.id = v.value_option_id
     LEFT JOIN field_options d ON d.id = COALESCE(o.merged_into_id, o.id)
     WHERE v.value_option_id IS NULL OR d.deactivated_at IS NULL`,
    [JSON.stringify(ids)],
  );
  return groupFieldValues(stored.filter((v) => !(v.role === 'reference' && v.value_text !== null && looksLikeVoucher(v.value_text))));
}

/**
 * Los conceptos más usados, entradas y salidas por separado. El mismo concepto en los dos sentidos sale dos veces.
 *
 * `tx_concept` los trae ya juntos y sin abrir las filas: solo se abre la del último uso de cada uno de los que se
 * quedan. En `at` va el orden (día, hora, id) de ese último uso, y SQLite toma `id` de su misma fila.
 */
export async function loadHabits(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<Habit[]> {
  const rows = await tx.all<{ id: string; description: string; uses: number; kind: 'income' | 'expense'; account_id: string; last: string }>(
    `SELECT t.id, t.description, g.uses, t.kind, t.account_id, t.date || t.recorded_at AS last FROM (
       SELECT t.id, COUNT(*) AS uses, MAX(t.date || char(1) || t.recorded_at || char(1) || t.id) AS at
       FROM transactions t INDEXED BY tx_concept
       WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense') AND ${receiptHeadSql('t')}
       GROUP BY lower(t.description), t.kind ORDER BY uses DESC, at DESC LIMIT ?
     ) g CROSS JOIN transactions t ON t.id = g.id ORDER BY g.uses DESC, g.at DESC`,
    [workspaceId, MAX_HABITS],
  );
  const values = await lastValuesOf(tx, rows.map((r) => r.id));
  return rows.map((r) => ({ description: r.description, uses: Number(r.uses), kind: r.kind, accountId: r.account_id, lastValues: values.get(r.id) ?? {}, last: r.last }));
}

/** Las líneas del banco ya anotadas en el libro, con lo que se anotó: el banco no lo llama como la persona. */
async function loadBankHabits(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<Habit[]> {
  const rows = await tx.all<{ id: string; text: string; description: string; kind: 'income' | 'expense'; account_id: string; last: string }>(
    `SELECT id, text, description, kind, account_id, last FROM (
       SELECT t.id, l.description AS text, t.description, t.kind, t.account_id, t.date || t.recorded_at AS last,
         ROW_NUMBER() OVER (PARTITION BY t.kind, lower(l.description) ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC) AS rn
       FROM statement_items i JOIN statement_lines l ON l.id = i.line_id JOIN transactions t ON t.id = i.transaction_id
       WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense')
         AND NOT EXISTS (SELECT 1 FROM statement_items o WHERE o.line_id = i.line_id AND o.transaction_id <> i.transaction_id)
     ) WHERE rn = 1 AND lower(text) <> lower(description) ORDER BY last DESC, id DESC LIMIT ?`,
    [workspaceId, MAX_HABITS],
  );
  const values = await lastValuesOf(tx, rows.map((r) => r.id));
  // Sin usos: el movimiento ya cuenta en su propio concepto.
  return rows.map((r) => ({ description: r.text, named: r.description, uses: 0, kind: r.kind, accountId: r.account_id, lastValues: values.get(r.id) ?? {}, last: r.last }));
}

/** `taxes: false`: sin los impuestos de siempre, para quien después pregunta solo por lo que va a anotar. */
export async function loadFillContext(tx: SqlExecutor, workspaceId: Id, opts: { taxes?: boolean } = {}): Promise<FillContext> {
  const fields = await tx.all<FieldRecord>('SELECT * FROM fields WHERE workspace_id = ? ORDER BY sort_order, id', [workspaceId]);
  const options = await tx.all<FieldOptionRecord>(
    'SELECT o.* FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? ORDER BY o.sort_order, o.id',
    [workspaceId],
  );
  const accounts = await tx.all<{ id: string; archived_at: string | null }>('SELECT id, archived_at FROM accounts WHERE workspace_id = ? AND held_for IS NULL', [workspaceId]);
  return {
    habits: [...(await loadHabits(tx, workspaceId)), ...(await loadBankHabits(tx, workspaceId))],
    fields: fields.map((f) => toField(f, options)),
    accounts: accounts.map((a) => ({ id: a.id, archivedAt: a.archived_at })),
    ...(opts.taxes === false ? {} : { taxes: await loadTaxDefaults(tx, new Map((await loadTaxes(tx, workspaceId)).map((t) => [t.id, t])), workspaceId) }),
  };
}
