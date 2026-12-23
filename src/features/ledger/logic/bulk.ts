// Cambiar en bloque: lo marcado en una lista y qué se le hace, escritos en la dirección de la hoja y leídos de ella. Sin React.
import type { BulkMove, BulkSelection, DateRange, Id } from '../../../core';
import { readLedgerSearch, writeLedgerSearch } from '../../../app/data/txFilterUrl';

/** Con un filtro sin periodo en la dirección, el de Movimientos. */
const DEFAULT_PERIOD: DateRange = { preset: 'this_month' };

/** Lo que no es un campo. En la dirección, con su palabra: un id de campo nunca se llama así. */
const WORD: Record<BulkMove['op'], string> = { date: 'fecha', account: 'cuenta', taxes: 'impuestos', void: 'anular' };
const OPS = Object.keys(WORD) as BulkMove['op'][];

/** Qué se cambia: un campo, o la fecha, la cuenta, los impuestos o el estado. */
export type BulkWhat = BulkMove['op'] | { fieldId: Id };

const split = (value: string | null) => (value ?? '').split(',').filter((x) => x !== '');

/** `mov=id,id`, o el filtro como lo escribe Movimientos y `salvo=id,id` si se quitó alguno. `campo`: qué se cambia. */
export function bulkSearch(select: BulkSelection, what?: BulkWhat): string {
  const out = 'ids' in select ? new URLSearchParams({ mov: select.ids.join(',') }) : writeLedgerSearch({ ...select.filter, period: select.filter.period ?? { preset: 'all' } }, { defaultPeriod: DEFAULT_PERIOD });
  if (!('ids' in select) && select.except !== undefined && select.except.length > 0) out.set('salvo', select.except.join(','));
  if (what !== undefined) out.set('campo', typeof what === 'string' ? WORD[what] : what.fieldId);
  return `?${out.toString()}`;
}

/** `what: null`: no lo dice; es la categoría. */
export function readBulkSearch(search: URLSearchParams): { select: BulkSelection; what: BulkWhat | null } {
  const ids = search.get('mov');
  const except = split(search.get('salvo'));
  const word = search.get('campo');
  return {
    select: ids !== null ? { ids: split(ids) } : { filter: readLedgerSearch(search, { period: DEFAULT_PERIOD }).filter, ...(except.length === 0 ? {} : { except }) },
    what: word === null ? null : (OPS.find((op) => WORD[op] === word) ?? { fieldId: word }),
  };
}
