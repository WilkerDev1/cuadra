// Emparejar las líneas del banco con los movimientos del libro. Puro y determinista: con lo mismo sale siempre lo
// mismo, venga en el orden que venga. No enlaza nada: propone, con su porqué, y quien llama decide.
//
// Puntos de una pareja: monto exacto 55 (65 si no es redondo), fecha hasta 25, referencia 25, texto o persona hasta 20.
//   sure     75 o más, el banco no tarda más de 10 días y no queda libre otro candidato parecido
//   likely   58 o más, o una suma
import { normalizeSearch } from '../text';
import type { IsoDate, Minor } from '../types';

export interface MatchLine {
  id: string;
  ord: number;
  date: IsoDate;
  /** Con signo: + entra, − sale. */
  amountMinor: Minor;
  description: string;
  reference: string;
}
export interface MatchMovement {
  id: string;
  date: IsoDate;
  amountMinor: Minor;
  description: string;
  /** Contacto, notas y demás textos donde pueda estar el nombre o la referencia. */
  extra: string;
  /** Pata de una transferencia: con todo lo demás igual, va detrás de un movimiento corriente. */
  transfer: boolean;
}

export type MatchReason =
  | { code: 'same_amount' }
  | { code: 'sum'; count: number } // la suma de varios da justo el otro lado
  | { code: 'same_day' }
  | { code: 'days_later'; days: number } // el banco lo pasó esos días después
  | { code: 'days_earlier'; days: number } // el banco lo pasó antes de la fecha anotada
  | { code: 'same_reference'; text: string }
  | { code: 'same_text'; text: string } // palabras que coinciden
  | { code: 'several_alike'; count: number }; // hay otros que servirían igual

export interface StatementMatch {
  lineIds: string[];
  movementIds: string[];
  level: 'sure' | 'likely';
  score: number;
  reasons: MatchReason[];
}

/** Se parecen mucho pero no suman lo mismo: casi siempre un error al anotar. No se empareja; se enseña. */
export interface NearMatch {
  lineId: string;
  movementId: string;
  /** Lo que dice el banco menos lo anotado. */
  differenceMinor: Minor;
  /** opposite: entrada por salida; digits: cifras cambiadas de sitio o un cero de más; close: otra cifra. */
  why: 'opposite' | 'digits' | 'close';
}

export interface MatchResult {
  matches: StatementMatch[];
  near: NearMatch[];
  /** Lo que queda sin pareja, en su orden. */
  lineIds: string[];
  movementIds: string[];
}

export const SURE_SCORE = 75;
export const LIKELY_SCORE = 58;
/** Un rival a menos de estos puntos quita la seguridad. */
const MARGIN = 12;
const MAX_CANDIDATES = 24;
/** Pasos de búsqueda de sumas en todo el estado: acota el tiempo sin depender del reloj. */
const SUM_STEPS = 600_000;
const SUM_STEPS_PER_TARGET = 12_000;

const NOISE = new Set(
  'con del desde hacia las los para por que una uno sus compra compras consumo pago pagos cobro retiro deposito transferencia transf abono cargo credito debito tarjeta banco cuenta numero ref referencia suc sucursal cajero efectivo factura fact servicio servicios dop usd pos srl inc the and from payment purchase transfer deposit withdrawal card'.split(' '),
);

const NUMBERED = new Set(['cheque', 'ck', 'check', 'ref', 'referencia', 'no', 'num', 'factura', 'fact']);

interface Prepared {
  /** Día como número, para restar sin volver a leer la fecha. */
  day: number;
  amount: Minor;
  words: string[];
  numbers: Set<string>;
}

const prepare = (date: IsoDate, amount: Minor, text: string, reference: string): Prepared => {
  const parts = normalizeSearch(`${text} ${reference}`).split(/[^a-z0-9]+/);
  const numbers = new Set<string>();
  parts.forEach((p, i) => {
    const digits = p.replace(/^[a-z]*0*/, '');
    // «Cheque 321»: con su palabra delante, tres cifras bastan.
    if (/^\d{4,}$/.test(digits) || (/^\d{3}$/.test(digits) && NUMBERED.has(parts[i - 1] ?? ''))) numbers.add(digits);
  });
  // El campo de referencia vale aunque sea corto («321»).
  const own = normalizeSearch(reference).replace(/[^a-z0-9]/g, '').replace(/^0+/, '');
  if (own.length >= 3) numbers.add(own);
  return { day: Date.parse(`${date}T00:00:00Z`) / 86_400_000, amount, words: [...new Set(parts.filter(isWord))].slice(0, 24), numbers };
};

/** Puntos por fecha: el banco tarda; que se adelante es raro. null = demasiado lejos para mirarlo. */
function datePoints(delay: number): number | null {
  if (delay < -7 || delay > 60) return null;
  if (delay < 0) return [0, 16, 10, 6, 3, 1, 0, 0][-delay]!;
  if (delay > 15) return 0;
  return [25, 22, 20, 18, 14, 11, 8, 8, 4, 4, 4, 4, 4, 4, 4, 4][delay]!;
}

/** Las palabras que distinguen un texto: sin cifras, sin lo que dice todo extracto. */
export const wordsOf = (text: string): string[] => [...new Set(normalizeSearch(text).split(/[^a-z0-9]+/).filter(isWord))].slice(0, 24);
const isWord = (p: string): boolean => p.length >= 3 && !/^\d+$/.test(p) && !NOISE.has(p);

/** Palabras en común; el banco corta los nombres, así que «SUPERMERC» vale por «supermercado». */
export function sharedWords(a: readonly string[], b: readonly string[]): string[] {
  return a.filter((x) => b.some((y) => x === y || (Math.min(x.length, y.length) >= 5 && (x.startsWith(y) || y.startsWith(x)))));
}
const sharedNumber = (a: Prepared, b: Prepared): string | null => {
  for (const n of a.numbers) if (b.numbers.has(n)) return n;
  return null;
};

const isRound = (amount: Minor): boolean => amount % 10_000 === 0;

interface Pair {
  line: number;
  movement: number;
  score: number;
  delay: number;
  reference: string | null;
  words: string[];
}

function scorePair(line: number, movement: number, l: Prepared, m: Prepared): Pair | null {
  const delay = l.day - m.day;
  const byDate = datePoints(delay);
  if (byDate === null) return null;
  const reference = sharedNumber(l, m);
  const words = sharedWords(l.words, m.words);
  const text = words.length === 0 ? 0 : Math.round((20 * words.length) / Math.max(1, Math.min(l.words.length, m.words.length)));
  const score = 55 + (isRound(l.amount) ? 0 : 10) + byDate + (reference === null ? 0 : 25) + Math.min(20, text);
  return { line, movement, score, delay, reference, words };
}

const dayReason = (delay: number): MatchReason => (delay === 0 ? { code: 'same_day' } : delay > 0 ? { code: 'days_later', days: delay } : { code: 'days_earlier', days: -delay });

const gcd = (a: number, b: number): number => {
  while (b !== 0) [a, b] = [b, a % b];
  return a;
};

/** Dónde empieza ese día en una lista ordenada por fecha. */
function startOf(sorted: readonly number[], dayOf: (i: number) => number, day: number): number {
  let low = 0;
  let high = sorted.length;
  while (low < high) {
    const mid = (low + high) >> 1;
    if (dayOf(sorted[mid]!) < day) low = mid + 1;
    else high = mid;
  }
  return low;
}
/** Los que están entre dos fechas. */
function between(sorted: readonly number[], dayOf: (i: number) => number, from: number, to: number): number[] {
  const low = startOf(sorted, dayOf, from);
  let end = low;
  while (end < sorted.length && dayOf(sorted[end]!) <= to) end += 1;
  return sorted.slice(low, end);
}

interface Combination {
  items: number[];
  alike: number;
}

/**
 * Varios que suman justo `target`. Primero lo natural (todo lo de un día, o de días seguidos) y luego de 2 a 4 sueltos.
 * Con muchos candidatos y montos redondos casi cualquier suma sale por casualidad: si se espera más de media
 * coincidencia al azar, no se propone.
 */
function combine(target: Minor, items: readonly number[], amountOf: (i: number) => Minor, dayOf: (i: number) => number, budget: { left: number }): Combination | null {
  const size = Math.abs(target);
  const usable = items.filter((i) => Math.sign(amountOf(i)) === Math.sign(target) && Math.abs(amountOf(i)) < size);
  if (usable.length < 2) return null;

  const days: Array<{ day: number; sum: number; items: number[] }> = [];
  for (const i of usable) {
    const last = days.at(-1);
    if (last?.day === dayOf(i)) {
      last.sum += Math.abs(amountOf(i));
      last.items.push(i);
    } else days.push({ day: dayOf(i), sum: Math.abs(amountOf(i)), items: [i] });
  }
  const runs: Combination[] = [];
  for (let from = 0; from < days.length; from++) {
    let sum = 0;
    for (let to = from; to < days.length && sum < size; to++) {
      sum += days[to]!.sum;
      budget.left -= 1;
      if (sum === size) runs.push({ items: days.slice(from, to + 1).flatMap((d) => d.items), alike: 1 });
    }
  }
  const natural = runs.filter((r) => r.items.length >= 2 && r.items.length <= 200);
  if (natural.length > 0) return { items: natural.at(-1)!.items, alike: natural.length };

  const pool = usable.length > MAX_CANDIDATES ? usable.slice(-MAX_CANDIDATES) : usable;
  const sorted = [...pool].sort((a, b) => Math.abs(amountOf(b)) - Math.abs(amountOf(a)) || a - b);
  const sizes = sorted.map((i) => Math.abs(amountOf(i)));
  const unit = sizes.reduce(gcd, size);
  let combos = sorted.length;
  let steps = SUM_STEPS_PER_TARGET;
  for (let count = 2; count <= 4 && count <= sorted.length; count++) {
    combos = (combos * (sorted.length - count + 1)) / count;
    if ((combos * unit) / size > 0.5 && count > 2) return null;
    const found: number[][] = [];
    const picked: number[] = [];
    const search = (from: number, left: number, need: number): void => {
      if (found.length > 1 || steps <= 0 || budget.left <= 0) return;
      for (let i = from; i <= sizes.length - left; i++) {
        steps -= 1;
        budget.left -= 1;
        if (steps <= 0 || budget.left <= 0) return;
        const v = sizes[i]!;
        if (v > need - (left - 1)) continue; // cada uno de los que faltan pone algo
        if (v * left < need) return; // van de mayor a menor: ya no llega
        picked.push(sorted[i]!);
        if (left === 1) {
          if (v === need) found.push([...picked]);
        } else search(i + 1, left - 1, need - v);
        picked.pop();
        if (found.length > 1) return;
      }
    };
    search(0, count, size);
    if (found.length > 0) return { items: found[0]!.sort((a, b) => a - b), alike: found.length };
  }
  return null;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list === undefined) map.set(key, [value]);
  else list.push(value);
}

const digitsOf = (n: Minor): string => [...String(Math.abs(n)).replace(/0+$/, '')].sort().join('');

export function matchStatement(inputLines: readonly MatchLine[], inputMovements: readonly MatchMovement[]): MatchResult {
  // El orden de llegada no cuenta: se fija uno propio.
  const lines = [...inputLines].sort((a, b) => a.ord - b.ord);
  const movements = [...inputMovements].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.id < b.id ? -1 : 1));
  const L = lines.map((l) => prepare(l.date, l.amountMinor, l.description, l.reference));
  const M = movements.map((m) => prepare(m.date, m.amountMinor, `${m.description} ${m.extra}`, ''));
  const lineTaken = new Uint8Array(lines.length);
  const movementTaken = new Uint8Array(movements.length);
  const matches: Array<StatementMatch & { at: number }> = [];

  // ── Uno a uno ──
  const byAmount = new Map<Minor, number[]>(); // índices ordenados por fecha
  M.forEach((m, i) => push(byAmount, m.amount, i));
  const chosen: Pair[] = [];
  const pairsOfLine = new Map<number, Pair[]>();
  const pairsOfMovement = new Map<number, Pair[]>();
  // Cada línea mira sus candidatos más cercanos en fecha; si se los llevan otras, vuelve a mirar entre los que quedan.
  for (let round = 0; round < 4; round++) {
    const pairs: Pair[] = [];
    const free = new Map<Minor, number[]>();
    for (let i = 0; i < lines.length; i++) {
      if (lineTaken[i] === 1) continue;
      const l = L[i]!;
      let near = free.get(l.amount);
      if (near === undefined) free.set(l.amount, (near = (byAmount.get(l.amount) ?? []).filter((m) => movementTaken[m] === 0)));
      if (near.length > MAX_CANDIDATES) {
        const at = startOf(near, (m) => M[m]!.day, l.day + 1);
        near = near.slice(Math.max(0, at - (MAX_CANDIDATES - 6)), at + 6);
      }
      for (const m of near) {
        const pair = scorePair(i, m, l, M[m]!);
        if (pair === null) continue;
        if (round === 0) {
          push(pairsOfLine, i, pair);
          push(pairsOfMovement, m, pair);
        }
        if (pair.score >= LIKELY_SCORE) pairs.push(pair);
      }
    }
    if (pairs.length === 0) break;
    pairs.sort((a, b) => b.score - a.score || Math.abs(a.delay) - Math.abs(b.delay) || Number(movements[a.movement]!.transfer) - Number(movements[b.movement]!.transfer) || a.line - b.line || a.movement - b.movement);
    let taken = 0;
    for (const p of pairs) {
      if (lineTaken[p.line] === 1 || movementTaken[p.movement] === 1) continue;
      lineTaken[p.line] = 1;
      movementTaken[p.movement] = 1;
      chosen.push(p);
      taken += 1;
    }
    if (taken === 0) break;
  }
  // Cientos de iguales el mismo día: el resto se reparte en orden, sin más vueltas.
  const cursor = new Map<Minor, number>();
  for (let i = 0; i < lines.length; i++) {
    if (lineTaken[i] === 1) continue;
    const l = L[i]!;
    const list = byAmount.get(l.amount);
    if (list === undefined || list.length <= MAX_CANDIDATES) continue;
    let at = cursor.get(l.amount) ?? 0;
    while (at < list.length && (movementTaken[list[at]!] === 1 || l.day - M[list[at]!]!.day > 15)) at += 1;
    cursor.set(l.amount, at);
    const m = list[at];
    const pair = m === undefined ? null : scorePair(i, m, l, M[m]!);
    if (pair === null || pair.score < LIKELY_SCORE) continue;
    lineTaken[i] = 1;
    movementTaken[m!] = 1;
    chosen.push(pair);
  }
  for (const p of chosen) {
    // Si todos los parecidos acaban con pareja, da igual cuál fue con cuál. Si sobra alguno, hay que mirarlo.
    const rivals =
      (pairsOfLine.get(p.line) ?? []).filter((o) => o.movement !== p.movement && movementTaken[o.movement] === 0 && o.score > p.score - MARGIN).length +
      (pairsOfMovement.get(p.movement) ?? []).filter((o) => o.line !== p.line && lineTaken[o.line] === 0 && o.score > p.score - MARGIN).length;
    const onTime = (p.delay >= -2 && p.delay <= 10) || p.reference !== null;
    const reasons: MatchReason[] = [{ code: 'same_amount' }, dayReason(p.delay)];
    if (p.reference !== null) reasons.push({ code: 'same_reference', text: p.reference });
    if (p.words.length > 0) reasons.push({ code: 'same_text', text: p.words.slice(0, 4).join(' ') });
    if (rivals > 0) reasons.push({ code: 'several_alike', count: rivals + 1 });
    matches.push({
      at: p.line,
      lineIds: [lines[p.line]!.id],
      movementIds: [movements[p.movement]!.id],
      level: p.score >= SURE_SCORE && onTime && rivals === 0 ? 'sure' : 'likely',
      score: Math.min(100, p.score),
      reasons,
    });
  }

  // ── Sumas ──
  const budget = { left: SUM_STEPS };
  const freeMovements = () => movements.map((_, i) => i).filter((i) => movementTaken[i] === 0);
  const freeLines = () => lines.map((_, i) => i).filter((i) => lineTaken[i] === 0);
  const addSum = (lineIndexes: number[], movementIndexes: number[], alike: number) => {
    const delay = Math.min(...lineIndexes.map((l) => L[l]!.day)) - Math.max(...movementIndexes.map((m) => M[m]!.day));
    const reasons: MatchReason[] = [{ code: 'sum', count: Math.max(lineIndexes.length, movementIndexes.length) }, dayReason(delay)];
    if (alike > 1) reasons.push({ code: 'several_alike', count: alike });
    for (const l of lineIndexes) lineTaken[l] = 1;
    for (const m of movementIndexes) movementTaken[m] = 1;
    matches.push({ at: Math.min(...lineIndexes), lineIds: lineIndexes.map((l) => lines[l]!.id), movementIds: movementIndexes.map((m) => movements[m]!.id), level: 'likely', score: alike > 1 ? LIKELY_SCORE : 65, reasons });
  };
  // Varios movimientos en una línea: el depósito que junta las ventas de unos días.
  let pool = freeMovements();
  for (const l of freeLines()) {
    if (budget.left <= 0 || pool.length < 2) break;
    const line = L[l]!;
    const near = between(pool, (m) => M[m]!.day, line.day - 7, line.day + 1);
    const found = near.length < 2 ? null : combine(line.amount, near.slice(-400), (m) => M[m]!.amount, (m) => M[m]!.day, budget);
    if (found === null) continue;
    addSum([l], found.items, found.alike);
    pool = pool.filter((m) => movementTaken[m] === 0);
  }
  // Varias líneas en un movimiento: lo que se anotó junto y el banco pasó por partes.
  let rest = freeLines().sort((a, b) => L[a]!.day - L[b]!.day || a - b);
  for (const m of freeMovements()) {
    if (budget.left <= 0 || rest.length < 2) break;
    const movement = M[m]!;
    const near = between(rest, (l) => L[l]!.day, movement.day - 1, movement.day + 7);
    const found = near.length < 2 ? null : combine(movement.amount, near.slice(0, 400), (l) => L[l]!.amount, (l) => L[l]!.day, budget);
    if (found === null) continue;
    addSum([...found.items].sort((a, b) => a - b), [m], found.alike);
    rest = rest.filter((l) => lineTaken[l] === 0);
  }

  // ── Parecidos que no cuadran ──
  const near: NearMatch[] = [];
  const nearTaken = new Set<number>();
  const loose = freeMovements();
  for (const l of freeLines()) {
    if (loose.length === 0) break;
    const line = L[l]!;
    let best: { movement: number; score: number; why: NearMatch['why'] } | null = null;
    for (const m of between(loose, (x) => M[x]!.day, line.day - 10, line.day + 3).slice(-300)) {
      if (nearTaken.has(m)) continue;
      const movement = M[m]!;
      const gap = Math.abs(line.amount - movement.amount);
      const why: NearMatch['why'] | null =
        movement.amount === -line.amount
          ? 'opposite'
          : Math.sign(movement.amount) !== Math.sign(line.amount)
            ? null
            : gap % 9 === 0 && digitsOf(movement.amount) === digitsOf(line.amount)
              ? 'digits'
              : gap * 10 <= Math.abs(line.amount)
                ? 'close'
                : null;
      if (why === null) continue;
      const delay = Math.abs(line.day - movement.day);
      const score = (why === 'close' ? 0 : 20) + (sharedNumber(line, movement) === null ? 0 : 25) + 12 * Math.min(2, sharedWords(line.words, movement.words).length) + Math.max(0, 6 - delay);
      if (score >= 12 && (best === null || score > best.score)) best = { movement: m, score, why };
    }
    if (best === null) continue;
    nearTaken.add(best.movement);
    near.push({ lineId: lines[l]!.id, movementId: movements[best.movement]!.id, differenceMinor: line.amount - M[best.movement]!.amount, why: best.why });
  }

  matches.sort((a, b) => a.at - b.at);
  return {
    matches: matches.map(({ at: _, ...m }) => m),
    near,
    lineIds: freeLines().map((i) => lines[i]!.id),
    movementIds: freeMovements().map((i) => movements[i]!.id),
  };
}
