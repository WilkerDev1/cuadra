// El primer cambio guarda el catálogo entero; los siguientes, lo que haya aparecido desde entonces (una cuenta de
// dinero o una categoría nueva). Los ids ya eran los definitivos (chart.stableId), así que nada de lo abierto cambia.
import { insertSql, recordValues, type LedgerAccountRecord } from '../sql/rows';
import type { AuditRecordInput } from '../services/audit';
import type { Id, LedgerAccount } from '../types';
import type { UowCtx } from '../uow';
import type { Chart, LinkSource } from './chart';

export type Changes = AuditRecordInput['changes'];

export const accountRecord = (a: LedgerAccount, at: string): LedgerAccountRecord => ({
  id: a.id, workspace_id: a.workspaceId, code: a.code, name: a.name, class: a.class, system_key: a.systemKey, archived_at: a.archivedAt, created_at: at, updated_at: at,
});

type LinkWrite = readonly [source: LinkSource, sourceId: Id, ledgerAccountId: Id | null];
/** ÚNICA escritura de ledger_links, como `readLinks` es la única lectura. Con null se quita y vuelve la propuesta. */
export async function writeLinks(ctx: UowCtx, workspaceId: Id, links: readonly LinkWrite[]): Promise<void> {
  if (links.length === 0) return;
  const removed = links.filter((l) => l[2] === null);
  const set = links.filter((l) => l[2] !== null);
  if (removed.length > 0) {
    await ctx.tx.runMany('DELETE FROM ledger_links WHERE workspace_id = ? AND source = ? AND source_id = ?', removed.map(([source, id]) => [workspaceId, source, id]));
  }
  if (set.length > 0) {
    await ctx.tx.runMany(
      `INSERT INTO ledger_links (workspace_id, source, source_id, ledger_account_id) VALUES (?, ?, ?, ?)
       ON CONFLICT (workspace_id, source, source_id) DO UPDATE SET ledger_account_id = excluded.ledger_account_id`,
      set.map(([source, id, target]) => [workspaceId, source, id, target]),
    );
  }
  ctx.touch('ledger_links');
}

export async function storeCatalog(ctx: UowCtx, chart: Chart): Promise<Changes> {
  const at = ctx.clock.now().toISOString();
  const today = ctx.clock.today();
  const fresh = chart.accounts.filter((a) => !a.stored);
  if (fresh.length > 0) {
    await ctx.tx.runMany(insertSql('ledger_accounts'), fresh.map((a) => recordValues('ledger_accounts', accountRecord(a, at))));
    ctx.touch('ledger_accounts');
  }
  const links: Array<[LinkSource, Id, Id]> = [];
  for (const id of chart.money.keys()) {
    const link = chart.linkOf({ to: 'money', id }, today);
    if (link.how === 'proposed') links.push(['account', id, link.account.id]);
  }
  // La propuesta de cada categoría se fija: si no, cambiarle el nombre movería lo ya contado.
  for (const c of chart.categories.values()) {
    if (c.mergedIntoId !== null) continue;
    for (const direction of c.appliesTo === 'both' ? (['in', 'out'] as const) : [c.appliesTo]) {
      const link = chart.linkOf({ to: 'option', id: c.id, direction }, today);
      if (link.how === 'proposed') links.push([`option_${direction}`, c.id, link.account.id]);
    }
  }
  await writeLinks(ctx, chart.workspaceId, links);
  if (fresh.length === 0 && links.length === 0) return [];
  return [{ path: 'catalog', new: { accounts: fresh.map((a) => [a.id, a.code, a.name, a.class]), links } }];
}
