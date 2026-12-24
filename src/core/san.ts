// San (docs/PLAN-0.2.md §9.4): un grupo pone una cuota por ronda y cada ronda cobra uno. Módulo puro.
//
// - Lo puesto no es un gasto y la mano no es un ingreso: antes de mi turno me deben lo que he puesto; después de
//   cobrar, debo lo que me falta por poner. Por eso su dinero va y viene por transferencia (services/san).
// - Todos ponen en todas las rondas, también en la suya. Con dos números se pone doble y se cobra dos veces.
// - puesto + por poner = cuota × números, siempre.
import { MAX_MINOR } from './money';
import { invalidRuleField, occurrencesBetween } from './schedule-rule';
import type { IsoDate, Minor, ScheduleRule } from './types';

export const MAX_SAN_NUMBERS = 100;

export interface SanTerms {
  /** Lo que pone cada número en cada ronda. */
  quotaMinor: Minor;
  /** Cuántos números hay, que son las rondas. */
  numbers: number;
  /** Los míos. Vacío: solo lo organizo. */
  mine: readonly number[];
  freq: 'day' | 'week' | 'month';
  every: number;
  days: number[] | null;
  /** Fecha de la primera ronda. */
  startDate: IsoDate;
  /** Rondas que ya habían pasado al empezar a llevarlo aquí. */
  priorRounds: number;
}
export interface SanTurn {
  number: number;
  date: IsoDate;
  mine: boolean;
}

/** La regla de sus rondas. `from` (1 en adelante): desde qué ronda; las anteriores ya pasaron. */
export function sanRule(t: SanTerms): ScheduleRule {
  return { freq: t.freq, every: t.every, days: t.days, weekend: 'keep', startDate: t.startDate, endDate: null, maxTimes: t.numbers };
}

/** Lo que cobra un número: la mano. */
export const sanPot = (t: Pick<SanTerms, 'quotaMinor' | 'numbers'>): Minor => t.quotaMinor * t.numbers;
/** Lo que pongo yo en cada ronda. */
export const sanShare = (t: Pick<SanTerms, 'quotaMinor' | 'mine'>): Minor => t.quotaMinor * t.mine.length;

/** Qué no cuadra en un san, o null si vale. */
export function invalidSanField(t: SanTerms, opts: { organizer?: boolean } = {}): 'numbers' | 'quotaMinor' | 'mine' | 'priorRounds' | 'startDate' | null {
  if (!Number.isInteger(t.numbers) || t.numbers < 2 || t.numbers > MAX_SAN_NUMBERS) return 'numbers';
  const total = BigInt(Number.isSafeInteger(t.quotaMinor) ? t.quotaMinor : 0) * BigInt(t.numbers) * BigInt(Math.max(1, t.mine.length));
  if (total <= 0n || total > BigInt(MAX_MINOR)) return 'quotaMinor';
  if (t.mine.some((n) => !Number.isInteger(n) || n < 1 || n > t.numbers) || new Set(t.mine).size !== t.mine.length) return 'mine';
  if (t.mine.length === 0 && opts.organizer !== true) return 'mine';
  if (!Number.isInteger(t.priorRounds) || t.priorRounds < 0 || t.priorRounds > t.numbers) return 'priorRounds';
  return invalidRuleField(sanRule(t)) === null ? null : 'startDate';
}

export function sanTurns(t: SanTerms): SanTurn[] {
  return occurrencesBetween(sanRule(t), t.startDate, '2999-12-31').map((o, i) => ({ number: i + 1, date: o.date, mine: t.mine.includes(i + 1) }));
}

export interface SanMoney {
  putMinor: Minor;
  receivedMinor: Minor;
}

/** Con qué se empieza cuando el san ya iba andando: puse todas las rondas pasadas y, si mi número ya salió, lo cobré. */
export function sanOpening(t: SanTerms): SanMoney {
  return { putMinor: sanShare(t) * t.priorRounds, receivedMinor: sanPot(t) * t.mine.filter((n) => n <= t.priorRounds).length };
}

export interface SanState extends SanMoney {
  toPutMinor: Minor;
  toReceiveMinor: Minor;
  /** Me deben: he puesto más de lo que he cobrado. */
  owedMinor: Minor;
  /** Debo: cobré y me falta por poner. */
  owingMinor: Minor;
  /** La ronda de hoy o la próxima. Pasada la última, la última. */
  round: number;
  /** Mi próximo número por cobrar. */
  nextMine: SanTurn | null;
  /** Mi número ya pasó y no he cobrado. */
  handLate: boolean;
  /** Lo que ya tocaba poner y no he puesto. Lo de hoy aún no es tarde. */
  lateMinor: Minor;
  lateRounds: number;
  done: boolean;
}

export function sanState(t: SanTerms, money: SanMoney, today: IsoDate): SanState {
  const { putMinor, receivedMinor } = money;
  const turns = sanTurns(t);
  const share = sanShare(t);
  const pot = sanPot(t);
  const toPutMinor = Math.max(0, share * t.numbers - putMinor);
  const toReceiveMinor = Math.max(0, pot * t.mine.length - receivedMinor);
  const position = putMinor - receivedMinor;
  const passed = turns.filter((x) => x.date < today).length;
  const lateMinor = Math.max(0, Math.min(share * passed, share * t.numbers) - putMinor);
  // Las manos se cobran en orden de número: las que ya están cobradas son las primeras.
  const nextMine = turns.filter((x) => x.mine)[Math.floor(receivedMinor / pot)] ?? null;
  return {
    putMinor,
    receivedMinor,
    toPutMinor,
    toReceiveMinor,
    owedMinor: Math.max(0, position),
    owingMinor: Math.max(0, -position),
    round: Math.min(passed + 1, t.numbers),
    nextMine: toReceiveMinor === 0 ? null : nextMine,
    handLate: toReceiveMinor > 0 && nextMine !== null && nextMine.date < today,
    lateMinor,
    lateRounds: share === 0 ? 0 : Math.ceil(lateMinor / share),
    done: toPutMinor === 0 && toReceiveMinor === 0,
  };
}

// ── Quien lo organiza ────────────────────────────────────────────────────────────────

export interface SanRound extends SanTurn {
  collectedMinor: Minor;
  /** Números que no han puesto en esta ronda. */
  missing: number[];
  /** complete: pusieron todos. late: pasó su fecha y falta alguien. next: la que toca. later: aún no. */
  state: 'complete' | 'late' | 'next' | 'later';
}
export interface SanBoard {
  potMinor: Minor;
  rounds: SanRound[];
  /** Quién debe rondas ya pasadas, y cuáles. */
  late: Array<{ number: number; rounds: number[] }>;
}

/**
 * `paid`: lo que se apunta de los demás. Mis números no se apuntan: salen de `putMinor`, lo que ya puse (con lo de antes de
 * llevarlo), que paga primero la ronda más vieja. Así el tablero y «Has puesto» no pueden decir cosas distintas.
 */
export function sanBoard(t: SanTerms, paid: ReadonlyArray<{ round: number; number: number }>, today: IsoDate, putMinor: Minor = 0): SanBoard {
  const marks = new Set(paid.map((p) => `${p.round}:${p.number}`));
  const mine = new Set(t.mine);
  const myRounds = mine.size === 0 ? 0 : Math.floor(putMinor / sanShare(t));
  const put = (round: number, n: number) => (mine.has(n) ? round <= myRounds : marks.has(`${round}:${n}`));
  const all = Array.from({ length: t.numbers }, (_, i) => i + 1);
  const turns = sanTurns(t);
  const next = turns.find((x) => x.date >= today)?.number ?? null;
  const rounds = turns.map((turn): SanRound => {
    const missing = turn.number <= t.priorRounds ? [] : all.filter((n) => !put(turn.number, n));
    const state = missing.length === 0 ? 'complete' : turn.date < today ? 'late' : turn.number === next ? 'next' : 'later';
    return { ...turn, collectedMinor: t.quotaMinor * (t.numbers - missing.length), missing, state };
  });
  const late = all.flatMap((number) => {
    const owed = rounds.filter((r) => r.state === 'late' && r.missing.includes(number)).map((r) => r.number);
    return owed.length === 0 ? [] : [{ number, rounds: owed }];
  });
  return { potMinor: sanPot(t), rounds, late };
}

/** En qué ronda va: la mía si juego; si solo lo organizo, la que toca. Lo dicen igual Sanes y Buscar. */
export const roundOf = (san: { terms: Pick<SanTerms, 'numbers'>; state: Pick<SanState, 'round'> | null; board: SanBoard | null }): number =>
  san.state?.round ?? san.board?.rounds.find((r) => r.state === 'next')?.number ?? san.terms.numbers;
