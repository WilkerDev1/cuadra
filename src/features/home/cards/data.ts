// Lo que las tarjetas del panel calculan igual: nombres del periodo, el de antes y los cubos de las gráficas.
import { useMemo } from 'react';
import type { DashboardData } from '../../../core';
import type { HomeLayout } from '../../../app/registry/types';
import { formatDate, formatDayMonth } from '../../../i18n/format';
import { chartPeriodLabel, type Against } from '../components/shared';
import { periodChart } from '../logic/buckets';
import { useSpaceProfile } from '../../../app/data/hooks';
import { shortPeriodLabel } from '../logic/period';
import { useHomeData } from '../useHomeData';

/** Los datos de la tarjeta, o `null` si aún no hay nada que enseñar. */
export function useCardData(layout: HomeLayout): (ReturnType<typeof useHomeData> & { d: DashboardData }) | null {
  const home = useHomeData(layout);
  const d = home.query.data;
  return d === undefined || d.isEmpty ? null : { ...home, d };
}

/** Contra qué se comparan las cifras del periodo; `null` sin periodo anterior. */
export function againstOf(d: DashboardData): Against | null {
  const before = d.previousPeriod;
  if (before === null) return null;
  const day = before.through.slice(0, 4) === d.today.slice(0, 4) ? formatDayMonth(before.through) : formatDate(before.through);
  return { name: shortPeriodLabel(before.label, d.period.label), until: before.through === before.to ? null : day };
}

/** Los cubos salen del resultado, no de lo elegido: mientras llega el periodo nuevo se dibuja el anterior entero. */
export function usePanel(d: DashboardData) {
  const { rules } = useSpaceProfile();
  return useMemo(() => {
    const chart = periodChart(d, rules);
    const before = d.previousPeriod;
    // Nombres cortos: «dic 2025 – nov 2026» y no «1 dic 2025 – 30 nov 2026», que partía las cifras en dos renglones.
    const short = before === null ? null : shortPeriodLabel(before.label, d.period.label);
    const prevName = short === null || before === null || before.from === null || before.to === null ? short : chartPeriodLabel(short, before.from, before.to);
    const against = againstOf(d);
    return { chart, prevName, against: against === null || prevName === null ? against : { ...against, name: prevName }, label: chartPeriodLabel(d.period.label, chart.from, chart.to) };
  }, [d, rules]);
}
