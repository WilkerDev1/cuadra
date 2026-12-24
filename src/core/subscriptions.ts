// Lo que una suscripción cuenta y nadie avisa: que subió, que se acaba la prueba, que se cobró después de cancelarla o
// que hay dos de lo mismo. Módulo puro; de dónde salen los cobros lo sabe services/subscriptions.
import { addDays, addMonths, diffDays } from './dates';
import type { ServiceKind } from './service-catalog';
import type { Id, IsoDate, Minor } from './types';

/** Un cobro que ya pasó. */
export interface Charge {
  date: IsoDate;
  amountMinor: Minor;
}

export interface PriceChange {
  fromMinor: Minor;
  toMinor: Minor;
  /** El primer cobro con el precio nuevo. */
  since: IsoDate;
}

/** Lo que puede moverse un cobro en dólares de un mes a otro sin que haya cambiado el precio. */
const FOREIGN_TOLERANCE_PCT = 6;

/**
 * El último cambio de precio que sigue en pie. Un cobro suelto distinto que después vuelve al de antes (un ajuste, un
 * mes prorrateado) no cuenta. `list`: del más viejo al más nuevo.
 */
export function priceChange(list: readonly Charge[], opts: { foreign?: boolean } = {}): PriceChange | null {
  const percent = opts.foreign ? FOREIGN_TOLERANCE_PCT : 0;
  const same = (a: Minor, b: Minor) => Math.abs(a - b) <= Math.floor((Math.max(a, b) * percent) / 100);
  const last = list.at(-1);
  if (last === undefined) return null;
  // Hacia atrás: todos los cobros seguidos que se parecen al último son el precio de ahora.
  let first = list.length - 1;
  while (first > 0 && same(list[first - 1]!.amountMinor, list[first]!.amountMinor)) first -= 1;
  const before = list[first - 1];
  if (before === undefined) return null;
  // El de antes fue un cobro raro entre dos iguales.
  const earlier = list[first - 2];
  if (earlier !== undefined && same(earlier.amountMinor, list[first]!.amountMinor)) return null;
  return { fromMinor: before.amountMinor, toMinor: last.amountMinor, since: list[first]!.date };
}

export function trialState(endsOn: IsoDate | null, today: IsoDate): { state: 'active' | 'over'; daysLeft: number } | null {
  if (endsOn === null) return null;
  const daysLeft = diffDays(today, endsOn);
  return daysLeft < 0 ? { state: 'over', daysLeft: 0 } : { state: 'active', daysLeft };
}

/** Con tres cobros, o dos con un año en medio, ya hay costumbre de la que preguntar; contestada, no se insiste en medio año. */
const USE_AFTER = 3;
const USE_AGAIN_MONTHS = 6;
const YEAR_DAYS = 330;
/** Si toca preguntar si la sigue usando. Cuadra ve lo que se paga, no lo que se usa: eso solo lo sabe la persona. */
export function askUse(s: { charges: readonly Charge[]; keptOn: IsoDate | null }, today: IsoDate): boolean {
  const [first, last] = [s.charges[0], s.charges.at(-1)];
  if (first === undefined || last === undefined) return false;
  if (s.charges.length < USE_AFTER && diffDays(first.date, last.date) < YEAR_DAYS) return false;
  return s.keptOn === null || addMonths(s.keptOn, USE_AGAIN_MONTHS) <= today;
}

/** Un cobro del mismo día o de los dos siguientes ya iba en camino cuando se canceló. */
const IN_FLIGHT_DAYS = 2;
export const chargesAfterCancel = <T extends Charge>(list: readonly T[], cancelledOn: IsoDate): T[] => list.filter((c) => c.date > addDays(cancelledOn, IN_FLIGHT_DAYS));

/** Aquí tener dos es lo normal: cada programa y cada dominio hace lo suyo. */
const MANY_IS_NORMAL: ReadonlySet<ServiceKind> = new Set(['office', 'web', 'store', 'social', 'learning', 'insurance', 'telecom']);

/** Las que sirven para lo mismo, de la que más pesa a la que menos. */
export function duplicateKinds(list: ReadonlyArray<{ id: Id; kind: ServiceKind | null; yearlyMinor: Minor }>): Array<{ kind: ServiceKind; ids: Id[] }> {
  const byKind = new Map<ServiceKind, Array<{ id: Id; yearlyMinor: Minor }>>();
  for (const s of list) {
    if (s.kind === null || MANY_IS_NORMAL.has(s.kind)) continue;
    byKind.set(s.kind, [...(byKind.get(s.kind) ?? []), s]);
  }
  return [...byKind]
    .filter(([, xs]) => xs.length > 1)
    .map(([kind, xs]) => ({ kind, ids: xs.sort((a, b) => b.yearlyMinor - a.yearlyMinor || (a.id < b.id ? -1 : 1)).map((x) => x.id) }));
}
