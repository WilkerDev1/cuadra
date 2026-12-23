// Lo que enseñan las tarjetas de Inicio. Todas piden lo mismo y TanStack Query lo trae una sola vez.
import { useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { useDashboard, useSpaceProfile } from '../../app/data/hooks';
import { useToday } from '../../app/state/day';
import type { HomeLayout } from '../../app/registry/types';
import type { GroupBy } from '../../core';
import { desktopOptions, mobileOptions, parsePeriodParam, periodFilter } from './logic/period';

/** `d` en la URL: `field:<id>`, `account` o vacío (la dimensión por defecto del núcleo). */
function parseDimension(raw: string | null): GroupBy | undefined {
  if (raw === 'account') return { by: 'account' };
  if (raw !== null && raw.startsWith('field:')) return { by: 'field', fieldId: raw.slice(6) };
  return undefined;
}

/** En estrecho, el periodo en curso del espacio. En el panel, el periodo y el reparto que diga la dirección (`p`, `d`, `m`). */
export function useHomeData(layout: HomeLayout) {
  const [params, setParams] = useSearchParams();
  const today = useToday();
  const { rules, periodUnit } = useSpaceProfile();
  const [p, d, m] = [params.get('p'), params.get('d'), params.get('m')];
  const measure = m === 'in' ? ('in' as const) : ('out' as const);
  const sel = useMemo(() => parsePeriodParam(p, periodUnit), [p, periodUnit]);
  const options = useMemo(() => {
    if (layout === 'narrow') return mobileOptions(periodUnit, today, rules);
    const breakdown = parseDimension(d);
    return desktopOptions(sel, today, { measure, ...(breakdown === undefined ? {} : { breakdown }) }, rules);
  }, [layout, sel, today, measure, d, rules, periodUnit]);
  const query = useDashboard(options);
  const setParam = (key: string, value: string | null) => {
    const next = new URLSearchParams(params);
    if (value === null || value === '') next.delete(key);
    else next.set(key, value);
    setParams(next, { replace: true });
  };
  /** El periodo que se ve, para abrir sus movimientos. */
  const period = layout === 'narrow' ? options.period! : periodFilter(sel, today, rules);
  return { query, sel, today, measure, setParam, period };
}
