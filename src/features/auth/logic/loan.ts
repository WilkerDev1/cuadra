// Lo que se anotó mientras el aparato estuvo prestado. Sale del historial: lo que registra solo un fijo automático es
// también de esos días, pero no de quien lo tiene.
import type { Cuadra, Id, Timestamp, TransactionRow } from '../../../core';
import { localIsoDate } from './recoveryFile';

export interface Noted {
  count: number;
  /** Los últimos, el más reciente primero. */
  rows: TransactionRow[];
}

const LAST = 50;

export async function notedSince(cuadra: Cuadra, workspaceId: Id, since: Timestamp): Promise<Noted> {
  const ids: Id[] = [];
  let cursor: string | null = null;
  do {
    const page = await cuadra.audit.list(workspaceId, { from: localIsoDate(new Date(since)), actions: ['create'], entityType: 'transaction', limit: 200, ...(cursor === null ? {} : { cursor }) });
    ids.push(...page.items.flatMap((e) => (e.at >= since && e.entityId !== null ? [e.entityId] : [])));
    cursor = page.nextCursor;
  } while (cursor !== null);
  if (ids.length === 0) return { count: 0, rows: [] };
  const [totals, page] = await Promise.all([
    cuadra.queries.totals(workspaceId, { ids }),
    cuadra.queries.listTransactions(workspaceId, { filter: { ids }, sort: { by: 'recorded_at', dir: 'desc' }, limit: LAST }),
  ]);
  return { count: totals.count, rows: page.items };
}
