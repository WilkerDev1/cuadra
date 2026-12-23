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
    const page = await cuadra.audit.list(workspaceId, { from: localIsoDate(new Date(since)), actions: ['create'], limit: 200, ...(cursor === null ? {} : { cursor }) });
    // Una compra dividida se guarda como `split` y el pago con su impuesto trae dos filas: los ids salen de las altas.
    const made = page.items.filter((e) => e.at >= since && (e.entityType === 'transaction' || e.entityType === 'split'));
    ids.push(...made.flatMap((e) => e.changes.flatMap((c) => (c.path === '*' && c.entityId !== null ? [c.entityId] : []))));
    cursor = page.nextCursor;
  } while (cursor !== null);
  if (ids.length === 0) return { count: 0, rows: [] };
  // Una compra dividida es una sola cosa anotada, con su total.
  const rows: TransactionRow[] = [];
  const receipts = new Set<Id>();
  do {
    const page = await cuadra.queries.listTransactions(workspaceId, { filter: { ids }, sort: { by: 'recorded_at', dir: 'desc' }, limit: 200, ...(cursor === null ? {} : { cursor }) });
    for (const r of page.items) {
      const group = r.split?.groupId;
      if (group === undefined) rows.push(r);
      else if (!receipts.has(group)) {
        receipts.add(group);
        rows.push({ ...r, amountMinor: r.split!.totalMinor });
      }
    }
    cursor = page.nextCursor;
  } while (cursor !== null);
  return { count: rows.length, rows: rows.slice(0, LAST) };
}
