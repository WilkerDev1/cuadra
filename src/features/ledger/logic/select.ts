// Lo marcado en Movimientos, traducido a lo que entiende el núcleo. Una fila puede ser más de un movimiento: los dos
// lados de una transferencia o las partes de una compra.
import { Money, type BulkChangeResult, type BulkSelection, type Id, type Minor, type TransactionRow, type TxFilter } from '../../../core';
import type { MarkTarget } from '../../../app/state/useSelection';
import type { LedgerItem, RowItem } from './days';

export const rowItems = (items: readonly LedgerItem[]): RowItem[] => items.filter((i): i is RowItem => i.type === 'row');

/** Los movimientos que hay detrás de una fila. */
const behind = (it: RowItem): Id[] => (it.parts !== undefined ? it.parts.map((p) => p.id) : [it.row.id]);

export function selectionOf(target: MarkTarget<TxFilter>, items: readonly LedgerItem[]): BulkSelection {
  const byId = new Map(rowItems(items).map((it) => [it.row.id, it]));
  const spread = (ids: readonly string[]) => ids.flatMap((id) => (byId.has(id) ? behind(byId.get(id)!) : [id]));
  return 'ids' in target ? { ids: spread(target.ids) } : { filter: target.filter, except: spread(target.except) };
}

const signed = (r: TransactionRow): Minor => (r.status === 'voided' || (r.kind !== 'income' && r.kind !== 'expense') ? 0 : r.direction === 'in' ? r.amountMinor : -r.amountMinor);

/** Entradas menos salidas de lo marcado. Con el filtro entero, lo del filtro menos lo que se quitó. */
export function netOf(items: readonly LedgerItem[], has: (id: string) => boolean, whole: { netMinor: Minor } | null): Minor {
  const rows = rowItems(items).map((it) => it.row);
  if (whole === null) return Money.sum(rows.filter((r) => has(r.id)).map(signed));
  return Money.sub(whole.netMinor, Money.sum(rows.filter((r) => !has(r.id)).map(signed)));
}

/** Los que no cambiaron, para verlos juntos. */
export const skippedIds = (r: BulkChangeResult): Id[] => r.skipped.flatMap((s) => s.ids);

/**
 * ¿Va con la tabla el informe del mismo filtro? Suma lo que cuenta de todo el filtro: con algo quitado a mano no sería
 * lo exportado, y de solo anulados no hay nada que sumar. Un CSV es una sola tabla.
 */
export const withReport = (format: string, filter: TxFilter, except: readonly Id[] = []): boolean =>
  format !== 'csv' && except.length === 0 && filter.status !== 'voided';
