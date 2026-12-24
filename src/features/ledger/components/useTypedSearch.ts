// Lo escrito en el buscador de la lista, leído con el reloj y los nombres del espacio («gasolina julio» abre julio). El campo,
// las fichas y «quitar todo» comparten el periodo que había antes, así que se llama una vez por pantalla.
import { useRef } from 'react';
import type { DateRange, TxFilter } from '../../../core';
import { useSpaceClock } from '../../../app/data/hooks';
import { useLookups } from '../data';
import { isDateLimited, spaceNames, withSearchText } from '../logic/filterChips';

export interface TypedSearch {
  write: (text: string, how?: { replace?: boolean }) => void;
  /** Quita todos los criterios y deja el periodo que había. */
  clear: () => void;
}

export function useTypedSearch(filter: TxFilter, setFilter: (f: TxFilter, how?: { replace?: boolean }) => void, defaultPeriod: DateRange): TypedSearch {
  const clock = useSpaceClock();
  const { accounts, fields } = useLookups();
  // El periodo que había antes de que una fecha escrita abriera «Todo»; vale mientras lo buscado sea lo que lo abrió.
  const memo = useRef<{ text: string; before: DateRange | null }>({ text: '', before: null });
  const before = () => (memo.current.text === (filter.text ?? '') ? memo.current.before : null);
  return {
    write: (text, how) => {
      const next = withSearchText(filter, text, clock, before(), spaceNames(accounts, fields));
      memo.current = { text: next.filter.text ?? '', before: next.before };
      setFilter(next.filter, how);
    },
    clear: () => {
      const period = (isDateLimited(filter) ? null : before()) ?? filter.period ?? defaultPeriod;
      memo.current = { text: '', before: null };
      setFilter({ period });
    },
  };
}
