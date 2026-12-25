// El saldo día a día a partir de lo que se sabe que entra y sale (docs/PLAN-0.2.md §2). Módulo puro: no sabe de dónde
// salen los movimientos. Lo usan el servicio de proyección y la demostración del sitio público.
import { addDays } from './dates';
import { MAX_MINOR } from './money';
import type { CrowdedDay, Forecast, ForecastPoint, IsoDate, Minor } from './types';

/** Lo que entra y lo que sale en un día. */
export interface DayMove {
  in: Minor;
  out: Minor;
}

/** Suma que no se sale de rango: una proyección con montos absurdos se queda en el tope en vez de fallar. */
export const addCapped = (a: Minor, b: Minor): Minor => Math.max(-MAX_MINOR, Math.min(MAX_MINOR, a + b));

export type Projection = Pick<Forecast, 'points' | 'endMinor' | 'lowest' | 'firstNegative'>;

/** Un punto por día desde `from` hasta `days` después, los dos incluidos. */
export function projectDays(from: IsoDate, days: number, startMinor: Minor, moves: ReadonlyMap<IsoDate, DayMove>): Projection {
  const points: ForecastPoint[] = [];
  let balanceMinor = startMinor;
  for (let i = 0; i <= days; i += 1) {
    const date = addDays(from, i);
    const move = moves.get(date) ?? { in: 0, out: 0 };
    balanceMinor = addCapped(balanceMinor, move.in - move.out);
    points.push({ date, balanceMinor, inMinor: move.in, outMinor: move.out });
  }
  const lowest = points.reduce((low, p) => (p.balanceMinor < low.balanceMinor ? p : low));
  return {
    points,
    endMinor: balanceMinor,
    lowest: { date: lowest.date, balanceMinor: lowest.balanceMinor },
    firstNegative: points.find((p) => p.balanceMinor < 0)?.date ?? null,
  };
}

/** Con menos de esta parte de todo lo que sale, un día no pesa. */
const CROWDED_SHARE = 0.25;

/** El día en que más sale, si se juntan dos cosas o más y pesa en el total. Con empate, el primero. */
export function crowdedDay(outs: ReadonlyArray<{ date: IsoDate; amountMinor: Minor }>): CrowdedDay | null {
  const days = new Map<IsoDate, CrowdedDay>();
  let total: Minor = 0;
  for (const { date, amountMinor } of outs) {
    const day = days.get(date) ?? { date, outMinor: 0, count: 0 };
    days.set(date, { date, outMinor: addCapped(day.outMinor, amountMinor), count: day.count + 1 });
    total = addCapped(total, amountMinor);
  }
  let top: CrowdedDay | null = null;
  for (const day of days.values()) if (top === null || day.outMinor > top.outMinor || (day.outMinor === top.outMinor && day.date < top.date)) top = day;
  return top !== null && top.count > 1 && top.outMinor >= total * CROWDED_SHARE ? top : null;
}
