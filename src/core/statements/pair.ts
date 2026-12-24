// Una pareja hecha a mano: unas líneas del banco con unos movimientos que suman lo mismo. Puro. La pantalla lo pregunta a
// cada toque para decir cuánto falta, y guardar la pareja comprueba lo mismo.
import type { Minor } from '../types';

/** `pair`: no suman igual. `many_to_many`: varias con varios, que no se sabe cuál es de cuál. */
export type PairProblem = 'empty' | 'pair' | 'many_to_many';
export interface PairGap {
  /** Líneas menos movimientos, con signo: lo que falta por encontrar. */
  differenceMinor: Minor;
  /** null: se puede unir. */
  problem: PairProblem | null;
}

const sum = (list: ReadonlyArray<{ amountMinor: Minor }>): Minor => list.reduce((t, x) => t + x.amountMinor, 0);

export function pairGap(lines: ReadonlyArray<{ amountMinor: Minor }>, movements: ReadonlyArray<{ amountMinor: Minor }>): PairGap {
  const differenceMinor = sum(lines) - sum(movements);
  if (lines.length === 0 || movements.length === 0) return { differenceMinor, problem: 'empty' };
  if (differenceMinor !== 0) return { differenceMinor, problem: 'pair' };
  return { differenceMinor, problem: lines.length > 1 && movements.length > 1 ? 'many_to_many' : null };
}
