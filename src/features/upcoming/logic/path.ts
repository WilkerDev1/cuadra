// El camino del saldo: qué cara va en cada escalón y qué fijos pesan más antes de su punto más bajo.
import type { ForecastItem, ForecastView, IsoDate, Minor, ScheduleView } from '../../../core';

export interface PathMark {
  date: IsoDate;
  item: ForecastItem;
  /** Lo que se mueve ese día, en positivo. */
  weight: Minor;
}

/** Una marca por día en que el saldo cambia: la cosa que más pesa en el sentido en que acaba el día. Lo atrasado cuenta hoy. */
export function pathMarks(items: readonly ForecastItem[], today: IsoDate): PathMark[] {
  return [...Map.groupBy(items, (i) => (i.date < today ? today : i.date))].flatMap(([date, list]) => {
    const net = list.reduce((n, i) => n + i.netMinor, 0);
    if (net === 0) return [];
    const item = list.reduce((a, b) => (b.netMinor * Math.sign(net) > a.netMinor * Math.sign(net) ? b : a));
    return [{ date, item, weight: Math.abs(net) }];
  });
}

/** Los fijos que más quitan en el tramo que se mira, sumadas sus veces: los que, movidos, cambian el mes. */
export function movers<S extends Pick<ScheduleView, 'id' | 'status'>>(items: readonly ForecastItem[], schedules: readonly S[], max: number): S[] {
  const out = new Map<string, Minor>();
  for (const i of items) if (i.scheduleId !== null && i.netMinor < 0) out.set(i.scheduleId, (out.get(i.scheduleId) ?? 0) - i.netMinor);
  return schedules.filter((s) => s.status === 'active' && out.has(s.id)).sort((a, b) => out.get(b.id)! - out.get(a.id)!).slice(0, max);
}

/** Qué cambia al probar: lo más bajo o, si queda igual, con cuánto se acaba. `null`, nada. */
export interface TryResult {
  what: 'low' | 'end';
  from: Minor;
  to: Minor;
  date: IsoDate;
}

type Ends = Pick<ForecastView, 'lowest' | 'endMinor' | 'to'>;

export function tryResult(before: Ends, after: Ends): TryResult | null {
  if (before.lowest.balanceMinor !== after.lowest.balanceMinor) return { what: 'low', from: before.lowest.balanceMinor, to: after.lowest.balanceMinor, date: after.lowest.date };
  if (before.endMinor !== after.endMinor) return { what: 'end', from: before.endMinor, to: after.endMinor, date: after.to };
  return null;
}
