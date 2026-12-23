// Lo que le falta a un libro para cerrar un mes. Una sola lectura para la lista de cierre y para la cartera: si las
// dos contaran por su cuenta, un día dirían números distintos.
import { obligationsFor, type Obligation } from '../fiscal/do/obligations';
import { shiftMonth } from '../fiscal/do/holidays';
import type { FiscalProfile } from '../fiscal/do/types';
import type { TaxIdValue } from '../fiscal/tax-id';
import type { SqlExecutor } from '../ports';
import { minorOf } from '../services/queries';
import { selectColumns, type FiscalProfileRecord } from '../sql/rows';
import type { AccountType, Id, IsoDate, Minor } from '../types';

export interface PendingPeriod {
  workspaceId: Id;
  /** null: desde el principio del libro. */
  from: IsoDate | null;
  to: IsoDate;
}
export interface Pending {
  /** Campo de categoría del espacio. null: no lleva, y nada está «sin categoría». */
  categoryFieldId: Id | null;
  /** Entradas y salidas sin categoría. Es la lista de Movimientos con ese filtro. */
  unclassified: { count: number; inMinor: Minor; outMinor: Minor };
  /** Salidas que piden comprobante y no lo tienen. */
  receipts: { count: number; totalMinor: Minor };
  /** Bancos y tarjetas sin conciliar hasta el último día. */
  unreconciled: Array<{ accountId: Id; name: string; type: AccountType; lastThrough: IsoDate | null }>;
  /** Preguntas sin contestar. */
  questions: number;
}

/** Es el libro de alguien que declara: tiene perfil fiscal, es la copia de un cliente o nació de la plantilla del despacho. */
export const isClientSql = (w: string): string => `(${w}.template_id = 'despacho'
  OR EXISTS (SELECT 1 FROM fiscal_profiles p WHERE p.workspace_id = ${w}.id)
  OR EXISTS (SELECT 1 FROM settings s WHERE s.scope_id = ${w}.id AND s.key = 'review.copy'))`;

const SPACES = `s AS MATERIALIZED (
  SELECT value ->> 'workspaceId' AS id, COALESCE(value ->> 'from', '0000-00-00') AS since, value ->> 'to' AS until,
    (SELECT f.id FROM fields f WHERE f.workspace_id = value ->> 'workspaceId' AND f.role = 'category' AND f.type = 'list' AND f.deactivated_at IS NULL
      ORDER BY f.sort_order, f.id LIMIT 1) AS category
  FROM json_each(:periods))`;

/**
 * Salida que debe llevar comprobante: tiene ITBIS o su categoría va en el 606, y nadie le ha puesto uno. «No tiene»
 * también es una respuesta: es un comprobante sin número. Vale el número escrito en el campo de referencia (NCF).
 * Pagar lo que se compró a crédito no lo pide: el comprobante es de la compra, que es el cargo de la deuda.
 */
const NEEDS_RECEIPT = `t.kind = 'expense' AND t.status = 'active'
  AND (EXISTS (SELECT 1 FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id WHERE x.transaction_id = t.id AND k.kind = 'vat')
    OR EXISTS (SELECT 1 FROM transaction_field_values v JOIN option_fiscal o ON o.option_id = v.value_option_id WHERE v.transaction_id = t.id AND v.field_id = s.category AND o.purchase_type IS NOT NULL))
  AND NOT EXISTS (SELECT 1 FROM debt_entries e WHERE e.transaction_id = t.id AND e.kind = 'payment' AND e.voided_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM voucher_links l JOIN vouchers c ON c.id = l.voucher_id WHERE l.transaction_id = t.id AND c.voided_at IS NULL)
  AND NOT EXISTS (SELECT 1 FROM transaction_field_values v JOIN fields f ON f.id = v.field_id WHERE v.transaction_id = t.id AND f.role = 'reference' AND trim(v.value_text) <> '')`;

/** Una lectura por tabla, sean uno o veinte espacios. */
export async function readPending(tx: SqlExecutor, periods: readonly PendingPeriod[]): Promise<Map<Id, Pending>> {
  const params = { periods: JSON.stringify(periods) };
  const out = new Map<Id, Pending>(
    periods.map((p) => [p.workspaceId, { categoryFieldId: null, unclassified: { count: 0, inMinor: 0, outMinor: 0 }, receipts: { count: 0, totalMinor: 0 }, unreconciled: [], questions: 0 }]),
  );
  for (const r of await tx.all<{ id: Id; category: Id | null; n: number; entered: number | null; spent: number | null }>(
    `WITH ${SPACES}
     SELECT s.id, s.category, COUNT(t.id) AS n, SUM(CASE t.kind WHEN 'income' THEN t.amount_minor END) AS entered, SUM(CASE t.kind WHEN 'expense' THEN t.amount_minor END) AS spent
     FROM s LEFT JOIN transactions t ON s.category IS NOT NULL AND t.workspace_id = s.id AND t.status = 'active' AND t.date BETWEEN s.since AND s.until
       AND t.kind IN ('income', 'expense') AND NOT EXISTS (SELECT 1 FROM transaction_field_values v WHERE v.transaction_id = t.id AND v.field_id = s.category)
     GROUP BY s.id`,
    params,
  )) {
    const p = out.get(r.id)!;
    p.categoryFieldId = r.category;
    p.unclassified = { count: Number(r.n), inMinor: minorOf(r.entered), outMinor: minorOf(r.spent) };
  }
  // Sin impuestos ni categorías con tipo no hay nada que buscar: el libro de casi todos.
  const fiscal = await tx.get('SELECT 1 AS x WHERE EXISTS (SELECT 1 FROM transaction_taxes) OR EXISTS (SELECT 1 FROM option_fiscal WHERE purchase_type IS NOT NULL)');
  if (fiscal !== undefined) {
    for (const r of await tx.all<{ id: Id; n: number; total: number | null }>(
      `WITH ${SPACES} SELECT s.id, COUNT(*) AS n, SUM(t.amount_minor) AS total FROM s JOIN transactions t ON t.workspace_id = s.id AND t.date BETWEEN s.since AND s.until
       WHERE ${NEEDS_RECEIPT} GROUP BY s.id`,
      params,
    )) out.get(r.id)!.receipts = { count: Number(r.n), totalMinor: minorOf(r.total) };
  }
  // A quien nunca ha conciliado y no declara no se le pide.
  for (const r of await tx.all<{ ws: Id; id: Id; name: string; type: string; last: IsoDate | null }>(
    `WITH ${SPACES}
     SELECT s.id AS ws, a.id, a.name, a.type, (SELECT MAX(e.through_date) FROM statements e WHERE e.account_id = a.id AND e.status = 'done') AS last
     FROM s JOIN workspaces w ON w.id = s.id JOIN accounts a ON a.workspace_id = s.id
     WHERE a.type IN ('bank', 'card') AND a.archived_at IS NULL
       AND EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date <= s.until)
       AND NOT EXISTS (SELECT 1 FROM statements e WHERE e.account_id = a.id AND e.status = 'done' AND e.through_date >= s.until)
       AND (EXISTS (SELECT 1 FROM statements e WHERE e.account_id = a.id AND e.status = 'done') OR ${isClientSql('w')})
     ORDER BY a.sort_order, a.id`,
    params,
  )) out.get(r.ws)!.unreconciled.push({ accountId: r.id, name: r.name, type: r.type as AccountType, lastThrough: r.last });
  for (const r of await tx.all<{ id: Id; n: number }>(
    `WITH ${SPACES} SELECT q.workspace_id AS id, COUNT(*) AS n FROM s JOIN questions q ON q.workspace_id = s.id WHERE q.closed_at IS NULL AND q.answer IS NULL GROUP BY q.workspace_id`, params,
  )) out.get(r.id)!.questions = Number(r.n);
  return out;
}

/** Los movimientos que cuenta `receipts`, para enseñarlos. */
export async function receiptsMissing(tx: SqlExecutor, period: PendingPeriod): Promise<Id[]> {
  const rows = await tx.all<{ id: Id }>(
    `WITH ${SPACES} SELECT t.id FROM s JOIN transactions t ON t.workspace_id = s.id AND t.date BETWEEN s.since AND s.until WHERE ${NEEDS_RECEIPT} ORDER BY t.date, t.recorded_at, t.id`,
    { periods: JSON.stringify([period]) },
  );
  return rows.map((r) => r.id);
}

// ── Lo que se declara ────────────────────────────────────────────────────────────────

/** El perfil que valía ese día en cada espacio. */
export async function readProfiles(tx: SqlExecutor, workspaceIds: readonly Id[], date: IsoDate): Promise<Map<Id, FiscalProfile>> {
  const rows = await tx.all<FiscalProfileRecord>(
    `SELECT ${selectColumns('fiscal_profiles', 'p')} FROM json_each(?) j CROSS JOIN fiscal_profiles p ON p.workspace_id = j.value WHERE p.from_date <= ? ORDER BY p.from_date`, [JSON.stringify(workspaceIds), date]);
  return new Map(
    rows.map((r) => [
      r.workspace_id,
      {
        legalName: r.legal_name,
        taxId: r.tax_id === null ? null : { kind: r.tax_id_kind as TaxIdValue['kind'], value: r.tax_id },
        person: r.person as FiscalProfile['person'],
        regime: r.regime as FiscalProfile['regime'],
        size: r.size as FiscalProfile['size'],
        fiscalYearEnd: r.fiscal_year_end as FiscalProfile['fiscalYearEnd'],
        billing: r.billing as FiscalProfile['billing'],
        hasEmployees: Number(r.has_employees) === 1,
      },
    ]),
  );
}

/** Lo que ya se marcó como presentado: `${obligación}|${periodo}` de cada espacio. */
export async function readFiled(tx: SqlExecutor, workspaceIds: readonly Id[]): Promise<Map<Id, Set<string>>> {
  const out = new Map<Id, Set<string>>(workspaceIds.map((id) => [id, new Set()]));
  for (const r of await tx.all<{ ws: Id; obligation: string; period: string }>(
    'SELECT f.workspace_id AS ws, f.obligation, f.period FROM json_each(?) j CROSS JOIN filings f ON f.workspace_id = j.value WHERE f.voided_at IS NULL', [JSON.stringify(workspaceIds)],
  )) out.get(r.ws)!.add(`${r.obligation}|${r.period}`);
  return out;
}
export const isFiled = (filed: ReadonlySet<string>, o: Pick<Obligation, 'key' | 'period'>): boolean => filed.has(`${o.key}|${o.period}`);

/** Lo que se presenta por ese mes: vence en el siguiente. */
export const obligationsOfMonth = (profile: FiscalProfile, month: string): Obligation[] => obligationsFor(profile, shiftMonth(month, 1));
