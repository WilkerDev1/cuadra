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

/** Los fijos que más quitan hasta el día más bajo: los que vale la pena probar. Sin ninguno antes, los de todo el tramo. */
export function movers<S extends Pick<ScheduleView, 'id' | 'status'>>({ items, lowest }: Pick<ForecastView, 'items' | 'lowest'>, schedules: readonly S[], max: number): S[] {
  const heaviest = (list: readonly ForecastItem[]): S[] => {
    const out = new Map<string, Minor>();
    for (const i of list) if (i.scheduleId !== null && i.netMinor < 0) out.set(i.scheduleId, (out.get(i.scheduleId) ?? 0) - i.netMinor);
    return schedules.filter((s) => s.status === 'active' && out.has(s.id)).sort((a, b) => out.get(b.id)! - out.get(a.id)!).slice(0, max);
  };
  const before = heaviest(items.filter((i) => i.date <= lowest.date));
  return before.length > 0 ? before : heaviest(items);
}
