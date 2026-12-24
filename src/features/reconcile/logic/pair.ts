// Emparejar a mano: qué otras líneas del banco pueden ir con el mismo movimiento. Los movimientos los busca el núcleo.
import { diffDays, type StatementLineView } from '../../../core';

const same = (a: number, b: number): boolean => Math.sign(a) === Math.sign(b);

type Line = Pick<StatementLineView, 'id' | 'state' | 'amountMinor' | 'date' | 'groupLineIds'>;
/**
 * Las otras líneas del banco que pueden ir con el mismo movimiento: primero las que ya iban con esta y, detrás, las
 * pendientes del mismo sentido, la más cercana en fecha primero.
 */
export function linesBeside<T extends Line>(line: Line, lines: readonly T[]): T[] {
  const away = (l: T) => Math.abs(diffDays(l.date, line.date));
  const group = new Set(line.groupLineIds);
  const free = lines.filter((l) => l.id !== line.id && !group.has(l.id) && l.state === 'pending' && same(l.amountMinor, line.amountMinor));
  return [...lines.filter((l) => group.has(l.id)), ...free.sort((a, b) => away(a) - away(b))];
}
