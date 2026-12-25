// El mes que viene: lo fijo, puesto en su día, y el saldo que deja. Fechas y sumas salen del núcleo de la app.
import { projectDays, type DayMove } from '../../../src/core/projection';
import { occurrencesBetween } from '../../../src/core/schedule-rule';
import type { ScheduleRule } from '../../../src/core/types';

export interface Bill {
  id: string;
  name: string;
  cents: number;
  /** Días del mes; 31 es siempre el último. */
  days: number[];
}

export const DAYS = 31;
export const START = 1_240_000;
/** Datos de ejemplo. Lo que entra no se mueve; lo que sale, sí. */
export const PAY: Bill = { id: 'quincena', name: 'Quincena', cents: 1_750_000, days: [15, 31] };
export const BILLS: readonly Bill[] = [
  { id: 'colegio', name: 'Colegio', cents: -480_000, days: [3] },
  { id: 'luz', name: 'Luz', cents: -235_000, days: [8] },
  { id: 'alquiler', name: 'Alquiler', cents: -1_500_000, days: [12] },
  { id: 'internet', name: 'Internet', cents: -189_500, days: [19] },
  { id: 'san', name: 'El san', cents: -300_000, days: [24] },
];

/** Lo que vale un cuadro de alto, y cuántos hay por encima y por debajo de cero: ningún reparto de estos pagos se sale. */
export const UNIT = 500_000;
export const ABOVE = 6;
export const BELOW = 3;

export interface Month {
  first: string;
  last: string;
  length: number;
  /** «enero». */
  name: string;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const names = new Intl.DateTimeFormat('es-DO', { month: 'long', timeZone: 'UTC' });
const weekdays = new Intl.DateTimeFormat('es-DO', { weekday: 'long', timeZone: 'UTC' });
const at = (iso: string): Date => new Date(`${iso}T00:00:00Z`);

export function monthAfter(now: Date): Month {
  const next = new Date(Date.UTC(now.getFullYear(), now.getMonth() + 1, 1));
  const length = new Date(Date.UTC(next.getUTCFullYear(), next.getUTCMonth() + 1, 0)).getUTCDate();
  const stem = `${next.getUTCFullYear()}-${pad(next.getUTCMonth() + 1)}-`;
  return { first: `${stem}01`, last: stem + pad(length), length, name: names.format(next) };
}

export const weekday = (month: Month, day: number): string => weekdays.format(at(month.first.slice(0, 8) + pad(day)));
export const isWeekend = (month: Month, day: number): boolean => at(month.first.slice(0, 8) + pad(day)).getUTCDay() % 6 === 0;

const rule = (days: number[], month: Month): ScheduleRule => ({
  freq: 'month', every: 1, days, weekend: 'keep', startDate: month.first, endDate: null, maxTimes: null,
});

export interface Plan {
  /** Saldo al cerrar cada día, en centavos. */
  balances: number[];
  /** Día del punto más bajo y cuánto queda. */
  low: { day: number; cents: number };
  /** Primer día en que no alcanza. */
  short: number | null;
}

const dayOf = (iso: string): number => Number(iso.slice(8));

export function plan(month: Month, bills: readonly Bill[]): Plan {
  const moves = new Map<string, DayMove>();
  for (const { cents, days } of bills) {
    for (const { date } of occurrencesBetween(rule(days, month), month.first, month.last)) {
      const move = moves.get(date) ?? { in: 0, out: 0 };
      moves.set(date, cents > 0 ? { in: move.in + cents, out: move.out } : { in: move.in, out: move.out - cents });
    }
  }
  const { points, lowest, firstNegative } = projectDays(month.first, month.length - 1, START, moves);
  return {
    balances: points.map((point) => point.balanceMinor),
    low: { day: dayOf(lowest.date), cents: lowest.balanceMinor },
    short: firstNegative === null ? null : dayOf(firstNegative),
  };
}

export const verdict = (month: Month, { short }: Plan): string =>
  short === null ? `En ${month.name} te alcanza el dinero.` : `El ${short} de ${month.name} te quedas corto.`;

/** El dato que acompaña al dibujo: cuánto falta, o lo mínimo que queda, y desde qué día hay sitio para decirlo. */
export function lowest({ balances, low, short }: Plan): { word: string; cents: number; from: number } {
  if (short === null) return { word: `Lo más bajo, el ${low.day}`, cents: low.cents, from: low.day };
  let end = low.day;
  while ((balances[end] ?? 0) < 0) end++;
  return { word: 'Te faltan', cents: -low.cents, from: end + 1 };
}
