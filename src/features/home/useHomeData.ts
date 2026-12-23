// Lo que enseñan las tarjetas de Inicio. Todas piden lo mismo y TanStack Query lo trae una sola vez.
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useDashboard } from '../../app/data/hooks';
import { useToday } from '../../app/state/day';
import type { HomeLayout } from '../../app/registry/types';
import type { GroupBy } from '../../core';
import { desktopOptions, mobileOptions, parsePeriodParam } from './logic/period';

const NARROW = mobileOptions();

/** `d` en la URL: `field:<id>`, `account` o vacío (la dimensión por defecto del núcleo). */
function parseDimension(raw: string | null): GroupBy | undefined {
  if (raw === 'account') return { by: 'account' };
  if (raw !== null && raw.startsWith('field:')) return { by: 'field', fieldId: raw.slice(6) };
  return undefined;
}

/** En estrecho, el mes en curso. En el panel, el periodo y el reparto que diga la dirección (`p`, `d`, `m`). */
export function useHomeData(layout: HomeLayout) {
  const [params, setParams] = useSearchParams();
  const today = useToday();
  const [p, d, m] = [params.get('p'), params.get('d'), params.get('m')];
  const measure = m === 'in' ? ('in' as const) : ('out' as const);
  const sel = useMemo(() => parsePeriodParam(p), [p]);
  const options = useMemo(() => {
    if (layout === 'narrow') return NARROW;
    const breakdown = parseDimension(d);
    return desktopOptions(sel, today, { measure, ...(breakdown === undefined ? {} : { breakdown }) });
  }, [layout, sel, today, measure, d]);
  const query = useDashboard(options);
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  return { query, sel, today, measure, setParam };
}
