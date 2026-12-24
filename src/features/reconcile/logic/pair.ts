// Emparejar a mano: qué otras líneas del banco pueden ir con el mismo movimiento. Los movimientos los busca el núcleo.
import { diffDays, type StatementLineView } from '../../../core';

const same = (a: number, b: number): boolean => Math.sign(a) === Math.sign(b);

/** Las otras líneas del banco que pueden ir con el mismo movimiento: las del mismo sentido, la más cercana en fecha primero. */
export function linesBeside<T extends Pick<StatementLineView, 'amountMinor' | 'date'>>(line: Pick<StatementLineView, 'amountMinor' | 'date'>, lines: readonly T[]): T[] {
  const away = (l: T) => Math.abs(diffDays(l.date, line.date));
  return lines.filter((l) => same(l.amountMinor, line.amountMinor)).sort((a, b) => away(a) - away(b));
}
