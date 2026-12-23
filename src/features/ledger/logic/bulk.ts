// Cambiar en bloque: lo marcado en una lista, escrito en la dirección de la hoja y leído de ella. Sin React.
import type { BulkSelection, DateRange, TxFilter } from '../../../core';
import { readLedgerSearch, writeLedgerSearch } from '../../../app/data/txFilterUrl';

/** Con un filtro sin periodo en la dirección, el de Movimientos. */
const DEFAULT_PERIOD: DateRange = { preset: 'this_month' };

const split = (value: string | null) => (value ?? '').split(',').filter((x) => x !== '');

/** `mov=id,id`, o el filtro como lo escribe Movimientos y `salvo=id,id` si se quitó alguno. `fieldId`: qué se cambia. */
export function bulkSearch(select: { ids: readonly string[] } | { filter: TxFilter; except: readonly string[] }, fieldId?: string): string {
  const out = 'ids' in select ? new URLSearchParams({ mov: select.ids.join(',') }) : writeLedgerSearch({ ...select.filter, period: select.filter.period ?? { preset: 'all' } }, { defaultPeriod: DEFAULT_PERIOD });
  if (!('ids' in select) && select.except.length > 0) out.set('salvo', select.except.join(','));
  if (fieldId !== undefined) out.set('campo', fieldId);
  return `?${out.toString()}`;
}

export function readBulkSearch(search: URLSearchParams): { select: BulkSelection; fieldId: string | null } {
  const ids = search.get('mov');
  const except = split(search.get('salvo'));
  return {
    select: ids !== null ? { ids: split(ids) } : { filter: readLedgerSearch(search, { period: DEFAULT_PERIOD }).filter, ...(except.length === 0 ? {} : { except }) },
    fieldId: search.get('campo'),
  };
}
