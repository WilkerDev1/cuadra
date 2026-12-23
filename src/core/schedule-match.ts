// ¿Este movimiento es la fecha pendiente de un fijo? Puro: lo usan enlazar a mano, el formulario, la captura e importar.
// Solo propone. Quien enlaza es la persona: apuntar el fijo equivocado por un monto igual es peor que no apuntarlo.
import { diffDays } from './dates';
import { sharedWords, wordsOf } from './statements/match';
import type { AgendaItem, Id, IsoDate, Minor, ScheduleKind } from './types';

/** Días de diferencia que se admiten entre lo anotado y lo que tocaba. */
export const LINK_DAYS = 5;
/** Lo que puede variar un monto estimado (la luz, el agua). El mismo umbral con el que se sugieren fijos. */
export const LINK_SPREAD_PERCENT = 35;

export interface MatchableMovement {
  kind: ScheduleKind;
  /** En transferencias, de dónde sale. null: aún no se sabe, y entonces no se mira. */
  accountId: Id | null;
  toAccountId: Id | null;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
}
/** Una fecha sin resolver, tal como sale de `schedules.agenda`. */
export type PendingDate = Pick<AgendaItem, 'dueDate' | 'date' | 'description' | 'kind' | 'accountId' | 'toAccountId' | 'amountMinor' | 'amountIsEstimate'> & {
  scheduleId: Id;
};
export type ScheduleMismatch = 'kind' | 'account' | 'date' | 'amount';

/** Lo que impide que `m` cumpla esa fecha, o null si puede. */
export function scheduleMismatch(m: Omit<MatchableMovement, 'description'>, p: Omit<PendingDate, 'description' | 'scheduleId' | 'dueDate'>): ScheduleMismatch | null {
  if (m.kind !== p.kind) return 'kind';
  if ((m.accountId !== null && m.accountId !== p.accountId) || (m.toAccountId !== null && m.toAccountId !== p.toAccountId)) return 'account';
  if (Math.abs(diffDays(p.date, m.date)) > LINK_DAYS) return 'date';
  const gap = Math.abs(m.amountMinor - p.amountMinor);
  return gap === 0 || (p.amountIsEstimate && gap * 100 < p.amountMinor * LINK_SPREAD_PERCENT) ? null : 'amount';
}

export interface ScheduleMatch<T extends PendingDate = PendingDate> {
  item: T;
  sameAmount: boolean;
  /** Comparten alguna palabra que distingue. */
  sameName: boolean;
  /** Días entre lo que tocaba y lo anotado. */
  days: number;
  /** El primero, y ningún otro encaja igual de bien: se puede ofrecer sin preguntar cuál. */
  clear: boolean;
}

/** Las fechas que `m` podría cumplir, la más probable primero. */
export function matchSchedules<T extends PendingDate>(m: MatchableMovement, pending: readonly T[]): Array<ScheduleMatch<T>> {
  const words = wordsOf(m.description);
  const fits = pending.flatMap((item) => {
    if (scheduleMismatch(m, item) !== null) return [];
    const shared = sharedWords(words, wordsOf(item.description)).length;
    return [{ item, shared, sameAmount: item.amountMinor === m.amountMinor, days: Math.abs(diffDays(item.date, m.date)) }];
  });
  const rank = (a: (typeof fits)[number], b: (typeof fits)[number]) => b.shared - a.shared || Number(b.sameAmount) - Number(a.sameAmount) || a.days - b.days;
  fits.sort((a, b) => rank(a, b) || (a.item.dueDate < b.item.dueDate ? -1 : a.item.dueDate > b.item.dueDate ? 1 : a.item.scheduleId < b.item.scheduleId ? -1 : 1));
  const [first, second] = fits;
  const sure = first !== undefined && (first.shared > 0 || first.sameAmount) && (second === undefined || rank(first, second) !== 0);
  return fits.map(({ item, shared, sameAmount, days }, i) => ({ item, sameAmount, sameName: shared > 0, days, clear: i === 0 && sure }));
}
