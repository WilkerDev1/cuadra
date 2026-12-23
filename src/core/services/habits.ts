// Lo que hace falta para rellenar solo (core/autofill.ts), leído de una vez: los conceptos más usados con lo último que se
// hizo con cada uno, los campos, las cuentas y los impuestos que propone cada categoría. Cuatro lecturas, sin importar
// cuántos movimientos haya que rellenar después.
import type { FillContext, Habit, OptionTax } from '../autofill';
import { looksLikeVoucher } from '../fiscal/voucher';
import type { SqlExecutor } from '../ports';
import { groupFieldValues, toField, type FieldOptionRecord, type FieldRecord, type FieldValueRecord } from '../sql/rows';
import type { Direction, FieldValues, Id } from '../types';
import { receiptHeadSql } from './receipts';

/** Más conceptos que estos ya son de los que se usan una vez. */
export const MAX_HABITS = 500;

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

/** Los conceptos más usados, entradas y salidas por separado. El mismo concepto en los dos sentidos sale dos veces. */
export async function loadHabits(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<Habit[]> {
  const rows = await tx.all<{ id: string; description: string; uses: number; kind: 'income' | 'expense'; account_id: string }>(
    `SELECT id, description, uses, kind, account_id FROM (
       SELECT t.id, t.description, t.date, t.recorded_at, t.kind, t.account_id,
         COUNT(*) OVER (PARTITION BY t.kind, lower(t.description)) AS uses,
         ROW_NUMBER() OVER (PARTITION BY t.kind, lower(t.description) ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC) AS rn
       FROM transactions t
       WHERE t.workspace_id = ? AND t.status = 'active' AND t.kind IN ('income', 'expense') AND ${receiptHeadSql('t')}
     ) WHERE rn = 1 ORDER BY uses DESC, date DESC, recorded_at DESC, id DESC LIMIT ?`,
    [workspaceId, MAX_HABITS],
  );
  const values = await lastValuesOf(tx, rows.map((r) => r.id));
  return rows.map((r) => ({ description: r.description, uses: Number(r.uses), kind: r.kind, accountId: r.account_id, lastValues: values.get(r.id) ?? {} }));
}

export async function loadOptionTaxes(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<OptionTax[]> {
  const rows = await tx.all<{ option_id: string; direction: string; tax_id: string; valid_from: string | null; valid_to: string | null }>(
    `SELECT x.option_id, x.direction, x.tax_id, k.valid_from, k.valid_to FROM taxes k JOIN option_taxes x ON x.tax_id = k.id
     WHERE k.workspace_id = ? AND k.deactivated_at IS NULL ORDER BY k.sort_order, k.id`,
    [workspaceId],
  );
  return rows.map((r) => ({ optionId: r.option_id, direction: r.direction as Direction, taxId: r.tax_id, validFrom: r.valid_from, validTo: r.valid_to }));
}

export async function loadFillContext(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id): Promise<FillContext> {
  const fields = await tx.all<FieldRecord>('SELECT * FROM fields WHERE workspace_id = ? ORDER BY sort_order, id', [workspaceId]);
  const options = await tx.all<FieldOptionRecord>(
    'SELECT o.* FROM field_options o JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? ORDER BY o.sort_order, o.id',
    [workspaceId],
  );
  const accounts = await tx.all<{ id: string; archived_at: string | null }>('SELECT id, archived_at FROM accounts WHERE workspace_id = ? AND held_for IS NULL', [workspaceId]);
  return {
    habits: await loadHabits(tx, workspaceId),
    fields: fields.map((f) => toField(f, options)),
    accounts: accounts.map((a) => ({ id: a.id, archivedAt: a.archived_at })),
    optionTaxes: await loadOptionTaxes(tx, workspaceId),
  };
}
