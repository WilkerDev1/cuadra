// Lo que un san dice en una línea, y el formulario convertido en sus condiciones.
import { sanPot, sanTurns, type Id, type IsoDate, type SanTerms, type SanView } from '../../core';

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

/** Las rondas de hoy en adelante de todos los que siguen abiertos, por su día. */
export function roundsAhead(sans: readonly SanView[], today: IsoDate): { san: SanView; turn: SanView['turns'][number]; potMinor: number }[] {
  return sans
    .filter((s) => s.closedAt === null)
    .flatMap((san) => san.turns.filter((t) => t.date >= today).map((turn) => ({ san, turn, potMinor: sanPot(san.terms) })))
    .sort((a, b) => (a.turn.date < b.turn.date ? -1 : a.turn.date > b.turn.date ? 1 : Number(b.turn.mine) - Number(a.turn.mine)));
}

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

/** Los números de un san nuevo mientras no se diga otra cosa: los que se enseñan para tocar el tuyo. */
export const USUAL_NUMBERS = 10;

/** Con qué se abre el formulario: el número que se tocó, cómo se llama, si lo lleva uno mismo. */
export interface SanAsk {
  number?: number;
  name?: string;
  organizer?: boolean;
}
export function newSanPath(ws: Id, { number, name, organizer = false }: SanAsk = {}): string {
  const q = new URLSearchParams({ ...(number === undefined ? {} : { numero: String(number) }), ...(name === undefined ? {} : { cual: name }), ...(organizer ? { lleva: 'yo' } : {}) }).toString();
  return `/e/${ws}/personas/sanes/nuevo${q === '' ? '' : `?${q}`}`;
}
export function askOf(q: URLSearchParams): { number: number | null; name: string; organizer: boolean } {
  const n = /^\d{1,2}$/.test(q.get('numero') ?? '') ? Number(q.get('numero')) : 0;
  return { number: n >= 1 && n <= USUAL_NUMBERS ? n : null, name: (q.get('cual') ?? '').slice(0, 60), organizer: q.get('lleva') === 'yo' };
}
