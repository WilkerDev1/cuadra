import { useMemo, type ReactNode } from 'react';
import type { Id } from '../../core';
import { DateRulesProvider } from '../../ui';
import { useSpaceProfile } from './hooks';
import { queryDefs } from './queryDefs';
import { useCuadraQuery } from './useCuadraQuery';

/** Los calendarios de un espacio empiezan la semana cuando él dice y saben hasta qué día está cerrado. */
export function SpaceDateRules({ ws, children }: { ws: Id; children: ReactNode }) {
  const { weekStart } = useSpaceProfile(ws).rules;
  const { data } = useCuadraQuery({ ...queryDefs.closing(ws), enabled: ws !== '' });
  const closedThrough = data?.closing?.throughDate ?? null;
  return <DateRulesProvider value={useMemo(() => ({ weekStart, closedThrough }), [weekStart, closedThrough])}>{children}</DateRulesProvider>;
}
