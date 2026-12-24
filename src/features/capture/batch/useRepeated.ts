// Filas que se parecen a algo ya anotado (pegar dos veces el mismo aviso) o a otra de la misma hoja.
import { useMemo } from 'react';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useT } from '../../../i18n';
import { captureDefs } from '../data';
import { useDebounced } from '../hooks';
import type { ManySheet } from './useManySheet';

/** Buscar repetidos cuesta una consulta por fila: con listas largas se miran las primeras. */
const MAX_CHECKS = 60;

export function useRepeated(sheet: ManySheet): ReadonlyMap<string, string> {
  const t = useT('capture');
  const first = useMemo(() => sheet.results.slice(0, MAX_CHECKS), [sheet.results]);
  const wanted = useDebounced(first, 350);
  const drafts = useMemo(() => wanted.map((r) => r.draft), [wanted]);
  const q = useCuadraQuery({ ...captureDefs.reviewCheck(sheet.ws, drafts), keepPrevious: true, enabled: drafts.some((d) => d !== null) });
  return useMemo(() => {
    const out = new Map<string, string>();
    (q.data ?? []).forEach((seq, i) => {
      const id = wanted[i]?.id;
      if (seq !== null && id !== undefined) out.set(id, t('many.repeated', { seq: String(seq).padStart(4, '0') }));
    });
    return out;
  }, [q.data, wanted, t]);
}
