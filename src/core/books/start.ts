// El primer cambio guarda el catálogo entero; los siguientes, lo que haya aparecido desde entonces (una cuenta de
// dinero o una categoría nueva). Los ids ya eran los definitivos (chart.stableId), así que nada de lo abierto cambia.
import { insertSql, recordValues, type LedgerAccountRecord } from '../sql/rows';
import type { AuditRecordInput } from '../services/audit';
import type { Id, IsoDate, LedgerAccount } from '../types';
import type { UowCtx } from '../uow';
import type { Chart, LinkedRef, LinkSource } from './chart';
import { ALWAYS } from './facts';

export type Changes = AuditRecordInput['changes'];

export const accountRecord = (a: LedgerAccount, at: string): LedgerAccountRecord => ({
  id: a.id, workspace_id: a.workspaceId, code: a.code, name: a.name, class: a.class, system_key: a.systemKey, archived_at: a.archivedAt, created_at: at, updated_at: at,
});

type LinkWrite = readonly [source: LinkSource, sourceId: Id, ledgerAccountId: Id];

/**
 * Las dos ÚNICAS escrituras de ledger_links, como `readLinks` es la única lectura. La primera vez vale desde siempre,
 * aunque haya meses cerrados: antes no había nada decidido.
 */
async function firstLinks(ctx: UowCtx, workspaceId: Id, links: readonly LinkWrite[]): Promise<void> {
  if (links.length === 0) return;
  await ctx.tx.runMany(
    'INSERT INTO ledger_links (workspace_id, source, source_id, from_date, ledger_account_id) VALUES (?, ?, ?, ?, ?)',
    links.map(([source, id, target]) => [workspaceId, source, id, ALWAYS, target]),
  );
  ctx.touch('ledger_links');
}

/**
 * Cambia un enlace. Lo cerrado no se reescribe: vale desde el día siguiente al cierre (`openFrom`), o desde siempre si
 * no hay nada cerrado. Con null vuelve a la propuesta.
 */
export async function changeLink(ctx: UowCtx, chart: Chart, source: LinkSource, ref: LinkedRef, target: Id | null, openFrom: IsoDate | null): Promise<void> {
  const from = openFrom ?? ALWAYS;
  const key = [chart.workspaceId, source, ref.id] as const;
  await ctx.tx.run('DELETE FROM ledger_links WHERE workspace_id = ? AND source = ? AND source_id = ? AND from_date >= ?', [...key, from]);
  const closed = await ctx.tx.get<{ id: string }>(
    'SELECT ledger_account_id AS id FROM ledger_links WHERE workspace_id = ? AND source = ? AND source_id = ? ORDER BY from_date DESC LIMIT 1', [...key]);
  // Lo cerrado iba a una propuesta que no se había guardado: se fija antes de cambiar nada.
  const unsaved = closed === undefined && openFrom !== null ? chart.linkOf(ref, openFrom) : null;
  let previous = closed?.id;
  if (unsaved !== null && unsaved.how !== 'none') {
    previous = unsaved.account.id;
    await firstLinks(ctx, chart.workspaceId, [[source, ref.id, previous]]);
  }
  if (previous === undefined) {
    if (target !== null) await firstLinks(ctx, chart.workspaceId, [[source, ref.id, target]]);
  } else {
    // Quitarlo con meses cerrados detrás es enlazarlo a su propuesta desde ahora: la fila de antes se queda.
    const next = target ?? chart.defaultOf(ref)?.account.id;
    if (next !== undefined && next !== previous) {
      await ctx.tx.run('INSERT INTO ledger_links (workspace_id, source, source_id, from_date, ledger_account_id) VALUES (?, ?, ?, ?, ?)', [...key, from, next]);
    }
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
  const links: LinkWrite[] = [];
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
  await firstLinks(ctx, chart.workspaceId, links);
  if (fresh.length === 0 && links.length === 0) return [];
  return [{ path: 'catalog', new: { accounts: fresh.map((a) => [a.id, a.code, a.name, a.class]), links } }];
}
