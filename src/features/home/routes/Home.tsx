// Ruta índice del espacio (/e/:wsId). Escritorio (≥ 1024 px de shell, DESIGN §8.1) → panel en dos columnas; si no, una.
// Se elige en JS porque cambia la estructura y la consulta, no solo el estilo. Lo que hay dentro lo ponen las tarjetas.
import { Suspense } from 'react';
import { useAttention, useSpaceProfile, useWorkspace } from '../../../app/data/hooks';
import { isYoung } from '../../../app/data/young';
import { useCanStart } from '../../../app/registry/start';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { periodLabel } from '../../../core';
import { useT } from '../../../i18n';
import { cx } from '../../../ui';
import { HomeCards, StartCards } from '../components/HomeCards';
import { usePayday } from '../components/Payday';
import { PeriodBar } from '../components/PeriodBar';
import { chartPeriodLabel } from '../components/shared';
import { HomeBlank, HomeError, HomeLoading } from '../components/States';
import { formatPeriodParam, periodRange, RECENT } from '../logic/period';
import { useHomeData } from '../useHomeData';
import '../home.css';

export function Component() {
  const t = useT();
  const layout = atLeast(useBreakpoint(), 'expanded') ? 'wide' : 'narrow';
  const { query, sel, today, setParam } = useHomeData(layout);
  const ws = useWorkspace();
  const { rules, periodUnit } = useSpaceProfile();
  const payday = usePayday();
  const can = useCanStart();
  // Se espera por lo pendiente la primera vez, para no empujar lo de abajo al llegar. Si falla, Inicio sale sin ello.
  const pending = useAttention((items) => items.length);
  const heading = <h1 className="visually-hidden">{t('home.heading', { name: ws.data?.name ?? '' })}</h1>;
  if (query.isError && query.data === undefined) return <HomeError heading={heading} onRetry={() => void query.refetch()} />;
  if (query.data === undefined || payday === undefined || can === null || (pending.data === undefined && !pending.isError)) return <HomeLoading heading={heading} />;
  if (query.data.isEmpty && !can) return <HomeBlank heading={heading} />;
  // Con unos pocos movimientos no hay periodo que comparar ni gráfica que mirar: se enseña entero lo que hay.
  const early = query.data.isEmpty || isYoung(query.data.recent, RECENT);
  // Calculado aquí y no del resultado: el rótulo cambia al instante aunque la consulta nueva no haya llegado.
  const range = periodRange(sel, today, rules);
  return (
    <Suspense fallback={<HomeLoading heading={heading} />}>
      <div className={cx('home', layout === 'wide' ? 'home--desk' : 'home--mob', layout === 'wide' && query.isFetching && 'is-refreshing')}>
        {heading}
        {layout === 'narrow' || early ? null : (
          <PeriodBar
            sel={sel}
            unit={periodUnit}
            label={chartPeriodLabel(periodLabel(range.from, range.to), range.from, range.to)}
            onChange={(s) => setParam('p', s.kind === periodUnit && s.offset === 0 ? null : formatPeriodParam(s))}
          />
        )}
        {early ? <StartCards d={query.data} layout={layout} /> : <HomeCards layout={layout} />}
      </div>
    </Suspense>
  );
}
