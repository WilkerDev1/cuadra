// Lo que una suscripción dice en su fila: una sola cosa, la que más importa ahora.
import type { SubscriptionView } from '../../../core';
import type { Tint } from '../../../ui';

export type Note =
  | { kind: 'after'; date: string }
  | { kind: 'trial'; daysLeft: number; date: string }
  | { kind: 'price'; amountMinor: number; up: boolean; date: string }
  | { kind: 'same'; ids: string[] }
  | { kind: 'paused' | 'finished' }
  | { kind: 'cancelled'; date: string }
  | { kind: 'next'; date: string }
  | null;

/** Meses que un cambio de precio sigue siendo noticia. */
const PRICE_NEWS_MONTHS = 6;

export function noteOf(s: SubscriptionView, today: string): Note {
  const late = s.chargedAfter.at(-1);
  if (late !== undefined) return { kind: 'after', date: late.date };
  if (s.status === 'cancelled') return { kind: 'cancelled', date: s.cancelledOn! };
  if (s.status === 'paused' || s.status === 'finished') return { kind: s.status };
  if (s.status === 'trial') return { kind: 'trial', daysLeft: s.trial!.daysLeft, date: s.trial!.endsOn };
  const p = s.priceChange;
  if (p !== null && months(p.since, today) < PRICE_NEWS_MONTHS) return { kind: 'price', amountMinor: Math.abs(p.toMinor - p.fromMinor), up: p.toMinor > p.fromMinor, date: p.since };
  if (s.sameKindIds.length > 0) return { kind: 'same', ids: s.sameKindIds };
  return s.next === null ? null : { kind: 'next', date: s.next.date };
}
/** Las que piden mirarla: llevan otro color además de su texto. */
export const isNews = (n: Note): boolean => n !== null && (n.kind === 'after' || n.kind === 'trial' || (n.kind === 'price' && n.up));

const months = (from: string, to: string): number => (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));

/** Color de su inicial: siempre el mismo para el mismo nombre. No es su marca. */
export function tintOf(name: string): Tint {
  let h = 0;
  for (const ch of name.toLocaleLowerCase('es')) h = (h * 31 + ch.codePointAt(0)!) % 997;
  return ((h % 8) + 1) as Tint;
}
export const tintFor = (name: string): string => `tint-${tintOf(name)}`;
