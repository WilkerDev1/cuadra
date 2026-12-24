// Lo mismo del dibujo, en columnas: para leer y para llevarse. Aquí sí cabe una segunda agrupación. Hace su propia lectura:
// quien no abre la tabla no la paga.
import { useMemo, useRef } from 'react';
import { cashEnd, resolvePeriod, sameDaysBefore } from '../../../core';
import type { Cuadra, Field, GroupBy, Id, SpaceClock, SummaryResult } from '../../../core';
import { useCurrency, useMoneyFormat, useSpaceClock, useSummary, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useT } from '../../../i18n';
import { Button, EmptyState, Skeleton } from '../../../ui';
import { within } from '../model/look';
import { buildPoints, groupTxFilter, movementsHref, previousTotal, type Point, type TableRow } from '../model/series';
import { isTime, toParams, type Measure, type SummaryState } from '../model/state';
import { SummaryTable } from './SummaryTable';

/** Lo que se pide para la tabla: el periodo y los mismos días de antes. */
export function tableInputs(state: SummaryState, fields: readonly Field[], clock: SpaceClock) {
  const filter = within(state, { fields, clock });
  const groupBy: GroupBy = state.groupBy ?? { by: 'period', unit: 'month' };
  const resolved = resolvePeriod(state.period, clock);
  const span = resolved.from === null || resolved.to === null ? null : sameDaysBefore({ from: resolved.from, to: resolved.to }, cashEnd(resolved, clock.today())!, clock.rules);
  return {
    now: { filter, groupBy, ...(state.split === null ? {} : { split: state.split }) },
    before: span === null ? null : { filter: { ...filter, period: span }, groupBy },
  };
}

/** Para el archivo: lo mismo, pedido al tocar «Exportar». */
export async function readTable(c: Cuadra, ws: Id, state: SummaryState, fields: readonly Field[], clock: SpaceClock): Promise<{ now: SummaryResult; before: SummaryResult | null; groupBy: GroupBy }> {
  const { now, before } = tableInputs(state, fields, clock);
  const [a, b] = await Promise.all([c.queries.summarize(ws, now), before === null ? null : c.queries.summarize(ws, before)]);
  return { now: a, before: b, groupBy: now.groupBy };
}

/** Lo que entró delante y luego lo que salió, de más a menos; sin lo que no cuenta en esa cifra. En el tiempo, en su orden. */
function listed(points: Point[], measure: Measure, time: boolean): Point[] {
  if (time) return points;
  return (measure === 'in' || measure === 'out' ? points.filter((p) => p.value !== 0 || (p.prev ?? 0) !== 0) : points).sort((a, b) => Number(b.value > 0) - Number(a.value > 0) || Math.abs(b.value) - Math.abs(a.value));
}

export function TableView({ state, fields, groupLabel, without }: { state: SummaryState; fields: readonly Field[]; groupLabel: (g: GroupBy) => string; without: (g: GroupBy) => string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const clock = useSpaceClock();
  const { now, before } = tableInputs(state, fields, clock);
  const summary = useSummary(now);
  const prev = useCuadraQuery({ ...queryDefs.summary(ws, before ?? now), enabled: before !== null, keepPrevious: true });
  // Mientras llega la respuesta nueva sigue en pantalla la anterior: sus grupos se leen con lo que se pidió entonces.
  const answered = useRef(now);
  if (!summary.isPlaceholderData) answered.current = now;
  const { filter, groupBy, split = null } = answered.current as typeof now & { split?: GroupBy };
  const unit = isTime(groupBy) ? groupBy.unit : null;
  const prevGroups = before === null ? null : (prev.data?.groups ?? null);
  const points = useMemo(() => (summary.data === undefined ? [] : listed(buildPoints(summary.data.groups, state.measure, prevGroups, unit), state.measure, unit !== null)), [summary.data, state.measure, prevGroups, unit]);
  if (summary.isError) return <EmptyState message={t('insights.error')} action={<Button variant="secondary" onClick={() => void summary.refetch()}>{t('insights.retry')}</Button>} />;
  if (summary.data === undefined) return <Skeleton rows={6} />;
  const ctx = { fields, clock };
  const hrefFor = (r: TableRow) =>
    movementsHref(ws, r.depth === 0 || r.parent === null || split === null ? groupTxFilter(filter, groupBy, r.group.key, ctx) : groupTxFilter(filter, groupBy, r.parent.key, ctx, { split, key: r.group.key }));
  return (
    <SummaryTable
      // Otra pregunta, otra ventana: «Mostrar más» vuelve al tope.
      key={toParams(state, null).toString()}
      points={points}
      measure={state.measure}
      compare={prevGroups !== null}
      prevTotal={previousTotal(prevGroups, state.measure)}
      currency={currency}
      groupHeader={split === null ? groupLabel(groupBy) : `${groupLabel(groupBy)} · ${groupLabel(split)}`}
      time={unit !== null}
      hrefFor={hrefFor}
      nameOf={(g) => (g.key === null ? without(groupBy) : g.label)}
      diffText={(v) => money(v, { sign: 'always' })}
    />
  );
}
