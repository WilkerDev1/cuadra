// La Agenda por días: qué toca cada uno, qué se resolvió ya y con cuánto se acaba. Las cifras vienen de la proyección; aquí
// solo se reparten.
import { addDays, diffDays, type ForecastItem, type ForecastView, type IsoDate, type Minor, type SettledItem } from '../../../core';

export interface AgendaDay {
  date: IsoDate;
  /** Lo que toca. Lo atrasado, en su día y no en el de hoy. */
  items: ForecastItem[];
  /** Lo que ya se pagó o se cobró. Solo hasta hoy. */
  done: SettledItem[];
  outMinor: Minor;
  inMinor: Minor;
  /** El saldo al acabar el día. `null` en los que ya pasaron: lo suyo cuenta hoy. */
  leftMinor: Minor | null;
}

const total = (items: readonly ForecastItem[], sign: 1 | -1): Minor => items.reduce((n, i) => (i.netMinor * sign > 0 ? n + i.netMinor * sign : n), 0);

/** Un día detrás de otro, sin huecos, desde `back` días antes de hoy hasta donde llega la proyección. */
export function agendaDays(view: Pick<ForecastView, 'from' | 'points' | 'items'>, done: readonly SettledItem[], back: number): AgendaDay[] {
  const left = new Map(view.points.map((p) => [p.date, p.balanceMinor]));
  const past = Array.from({ length: back }, (_, i) => addDays(view.from, i - back));
  return [...past, ...view.points.map((p) => p.date)].map((date) => {
    const items = view.items.filter((i) => i.date === date);
    return { date, items, done: done.filter((d) => d.date === date), outMinor: total(items, -1), inMinor: total(items, 1), leftMinor: left.get(date) ?? null };
  });
}

/** Todo lo que sale hasta `last`, con lo atrasado: la suma de lo que enseña la lista. */
export const outUntil = (items: readonly ForecastItem[], last: IsoDate): Minor => total(items.filter((i) => i.date <= last), -1);

const BACK = 14;
const FAR_BACK = 62;
/** Cuántos días de atrás enseña la tira: dos semanas de lo pagado o, si quedó algo más viejo sin pagar, hasta ahí. */
export function backTo(items: readonly ForecastItem[], today: IsoDate): number {
  const oldest = items.reduce((a, i) => (i.date < a ? i.date : a), today);
  return Math.min(FAR_BACK, Math.max(BACK, diffDays(oldest, today)));
}

/** Lo que hay que ver primero al abrir: lo atrasado que todavía cabe cerca de hoy o, sin nada, hoy. */
export function firstDay(days: readonly AgendaDay[], today: IsoDate, near: number): IsoDate {
  const from = addDays(today, -near);
  return days.find((d) => d.date >= from && d.date < today && d.items.length > 0)?.date ?? today;
}
