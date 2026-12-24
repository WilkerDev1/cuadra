// La gráfica del saldo de aquí a unas semanas, con el día elegido compartido con la lista de al lado.
import type { ForecastView, IsoDate } from '../../../core';
import { useCurrency } from '../../../app/data/hooks';
import { useT } from '../../../i18n';
import { Projection, ProjectionTable, type ProjectionMark } from '../../../ui';
import { useWords } from './words';

export function Balance({ view, before, selected, onSelect, height, marks }: { view: ForecastView; before?: ForecastView | undefined; selected?: IsoDate | null; onSelect?: (d: IsoDate | null) => void; height?: number; marks?: readonly ProjectionMark[] }) {
  const t = useT();
  const words = useWords();
  const currency = useCurrency();
  return (
    <Projection
      title={t('upcoming.chart', { date: words.short(view.to) })}
      points={view.points}
      lowest={view.lowest}
      floorMinor={view.reservedMinor}
      currency={currency}
      tone="forest"
      {...(marks === undefined ? {} : { marks })}
      {...(before === undefined ? {} : { before: before.points })}
      {...(selected === undefined ? {} : { selected })}
      {...(onSelect === undefined ? {} : { onSelect })}
      {...(height === undefined ? {} : { height })}
    />
  );
}

export function BalanceTable({ view, before }: { view: ForecastView; before?: ForecastView | undefined }) {
  const t = useT();
  const words = useWords();
  return <ProjectionTable title={t('upcoming.chart', { date: words.short(view.to) })} points={view.points} lowest={view.lowest} before={before?.points} currency={useCurrency()} />;
}

/** Qué quiere decir el punto más bajo: que no alcanza, que habría que tocar lo apartado o, si va bien, cuándo es. */
export function useLowWords(): (f: ForecastView) => { label: string; warn: string | null } {
  const t = useT();
  const words = useWords();
  return (f) => ({
    label: t('upcoming.low', { date: words.short(f.lowest.date) }),
    warn:
      f.firstNegative !== null ? t('upcoming.low.negative', { date: words.long(f.firstNegative) })
      : f.firstBelowReserved !== null ? t('upcoming.low.reserved', { amount: words.money(f.reservedShortfallMinor), date: words.short(f.firstBelowReserved) })
      : null,
  });
}
