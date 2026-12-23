// Lo que hace falta para leer los libros de un espacio: catálogo resuelto, qué tablas usa y sus ajustes.
import { DomainError } from '../errors';
import type { SqlExecutor, SqlValue } from '../ports';
import { selectColumns, type LedgerAccountRecord } from '../sql/rows';
import type { Id, LedgerAccount, LedgerClass, Workspace } from '../types';
import { fiscalStartMonth } from '../services/fiscal-profile';
import { loadContext } from '../services/queries';
import { isFiscalMonth } from './fiscal';
import { buildChart, type Chart } from './chart';
import { readLinks, readSettlements, type Scope, type Settlement } from './facts';
import type { TaxKind } from './rules';
import { readVatShifts } from './vat-shifts';

export const FISCAL_YEAR_SETTING = 'books.fiscalYearStart';

export interface Books {
  workspace: Workspace;
  chart: Chart;
  scope: Scope;
  settlements: Settlement[];
  fiscalYearStart: number;
}

export function toLedgerAccount(r: LedgerAccountRecord): LedgerAccount {
  return { id: r.id, workspaceId: r.workspace_id, code: r.code, name: r.name, class: r.class as LedgerClass, systemKey: r.system_key, archivedAt: r.archived_at };
}

/** Manda el perfil fiscal. Sin él, el ajuste del espacio; un valor raro vale como si no estuviera, igual que en `settings`. */
async function readFiscalMonth(tx: SqlExecutor, workspaceId: Id): Promise<number> {
  const declared = await fiscalStartMonth(tx, workspaceId);
  if (declared !== null) return declared;
  const row = await tx.get<{ month: SqlValue }>("SELECT CASE WHEN json_valid(value) THEN json_extract(value, '$') END AS month FROM settings WHERE scope_id = ? AND key = ?", [workspaceId, FISCAL_YEAR_SETTING]);
  return isFiscalMonth(row?.month) ? row.month : 1;
}

export async function loadBooks(tx: SqlExecutor, workspaceId: Id): Promise<Books> {
  if (typeof workspaceId !== 'string') throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
  const ctx = await loadContext(tx, workspaceId);
  const stored = await tx.all<LedgerAccountRecord>(`SELECT ${selectColumns('ledger_accounts')} FROM ledger_accounts WHERE workspace_id = ? ORDER BY code`, [workspaceId]);
  const links = await readLinks(tx, workspaceId);
  const taxes = await tx.all<{ id: string; name: string; kind: string }>('SELECT id, name, kind FROM taxes WHERE workspace_id = ? ORDER BY sort_order, id', [workspaceId]);
  const uses = await tx.get<{ debts: number; counts: number }>(
    `SELECT EXISTS (SELECT 1 FROM debts WHERE workspace_id = :ws) AS debts,
       EXISTS (SELECT 1 FROM cash_counts WHERE workspace_id = :ws AND adjustment_transaction_id IS NOT NULL) AS counts`,
    { ws: workspaceId },
  );
  // Puede haber más de un campo de categoría (libros de 0.1): manda el activo y, entre iguales, el primero.
  const fields = ctx.fields.filter((f) => f.role === 'category' && f.type === 'list').sort((a, b) => Number(b.active) - Number(a.active));
  const chart = buildChart({
    workspaceId,
    templateId: ctx.workspace.templateId,
    money: ctx.accounts.map(({ id, name, type, heldFor }) => ({ id, name, type, ...(heldFor === undefined ? {} : { heldFor }) })),
    categories: fields.flatMap((f) => f.options.map((o) => ({ id: o.id, fieldId: f.id, key: o.key, label: o.label, appliesTo: o.appliesTo, active: o.active, mergedIntoId: o.mergedIntoId }))),
    taxes: taxes.map((t) => ({ id: t.id, name: t.name, kind: t.kind as TaxKind })),
    stored: stored.map(toLedgerAccount),
    links,
  });
  const used = { workspaceId, categoryFieldIds: fields.map((f) => f.id), hasTaxes: taxes.length > 0 };
  const scope: Scope = {
    ...used,
    hasDebts: Number(uses?.debts ?? 0) === 1,
    hasCounts: Number(uses?.counts ?? 0) === 1,
    vatShifts: await readVatShifts(tx, used),
  };
  return { workspace: ctx.workspace, chart, scope, settlements: await readSettlements(tx, scope), fiscalYearStart: await readFiscalMonth(tx, workspaceId) };
}
