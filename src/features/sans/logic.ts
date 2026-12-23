// Lo que un san dice en una línea, y el formulario convertido en sus condiciones.
import { sanTurns, type IsoDate, type SanTerms, type SanView } from '../../core';

export type SanLine =
  | { kind: 'done' }
  | { kind: 'late'; rounds: number }
  | { kind: 'handLate' | 'hand'; date: IsoDate }
  | { kind: 'missing'; count: number }
  | null;

/** Lo primero que hay que saber de este san: lo atrasado, luego lo que viene. */
export function lineOf(san: SanView): SanLine {
  const s = san.state;
  if (s !== null) {
    if (s.done) return { kind: 'done' };
    if (s.handLate) return { kind: 'handLate', date: s.nextMine!.date };
    if (s.lateRounds > 0) return { kind: 'late', rounds: s.lateRounds };
    if (s.nextMine !== null) return { kind: 'hand', date: s.nextMine.date };
  }
  const now = currentRound(san);
  return now !== null && now.missing.length > 0 ? { kind: 'missing', count: now.missing.length } : null;
}

/** La ronda que está poniéndose ahora, para quien lo organiza. */
export const currentRound = (san: SanView) => san.board?.rounds.find((r) => r.state === 'late' || r.state === 'next') ?? null;

/** En qué ronda va: la mía si juego; si solo lo organizo, la que toca. */
export const roundOf = (san: SanView): number => san.state?.round ?? san.board?.rounds.find((r) => r.state === 'next')?.number ?? san.terms.numbers;

/** Qué ofrece el botón principal: cobrar si ya tocaba; si no, poner. */
export function nextMove(san: SanView, today: IsoDate): 'receive' | 'put' | 'close' | null {
  if (san.closedAt !== null || san.state === null) return null;
  const s = san.state;
  if (s.done) return 'close';
  if (s.nextMine !== null && s.nextMine.date <= today) return 'receive';
  return s.toPutMinor > 0 ? 'put' : 'receive';
}

export type SanEvery = 'day' | 'week' | 'fortnight' | 'month';

/** «Quincena» es el 15 y el último día, como se cobra aquí. */
export function ruleOf(every: SanEvery): Pick<SanTerms, 'freq' | 'every' | 'days'> {
  if (every === 'fortnight') return { freq: 'month', every: 1, days: [15, 31] };
  return { freq: every, every: 1, days: null };
}

/** Cuántas rondas habían pasado ya. La de hoy no cuenta: aún se puede poner. */
export const passedRounds = (terms: Omit<SanTerms, 'priorRounds'>, today: IsoDate): number => sanTurns({ ...terms, priorRounds: 0 }).filter((t) => t.date < today).length;
