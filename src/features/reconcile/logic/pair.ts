// Emparejar a mano: en qué orden se ofrecen los movimientos para una línea del banco.
import { diffDays, normalizeSearch, type StatementLineView, type StatementMovement } from '../../../core';

const same = (a: number, b: number): boolean => Math.sign(a) === Math.sign(b);

/** Primero el que es justo ese monto, luego los que van en el mismo sentido y, dentro, el más cercano en fecha. */
export function candidatesFor(line: Pick<StatementLineView, 'amountMinor' | 'date'>, movements: readonly StatementMovement[]): StatementMovement[] {
  const rank = (m: StatementMovement) => (m.amountMinor === line.amountMinor ? 0 : same(m.amountMinor, line.amountMinor) ? 1 : 2);
  const away = (m: StatementMovement) => Math.abs(diffDays(m.date, line.date));
  return movements.filter((m) => !m.voided).sort((a, b) => rank(a) - rank(b) || away(a) - away(b) || b.seq - a.seq);
}

/** Las otras líneas del banco que pueden ir con el mismo movimiento: las del mismo sentido, la más cercana en fecha primero. */
export function linesBeside<T extends Pick<StatementLineView, 'amountMinor' | 'date'>>(line: Pick<StatementLineView, 'amountMinor' | 'date'>, lines: readonly T[]): T[] {
  const away = (l: T) => Math.abs(diffDays(l.date, line.date));
  return lines.filter((l) => same(l.amountMinor, line.amountMinor)).sort((a, b) => away(a) - away(b));
}

/** Lo que coincide con lo escrito: el texto, o el monto como se lee. */
export function search<T extends { description: string }>(rows: readonly T[], query: string, amount: (row: T) => string): T[] {
  const q = normalizeSearch(query);
  if (q === '') return [...rows];
  const digits = query.replace(/[^\d.]/g, '');
  return rows.filter((r) => normalizeSearch(r.description).includes(q) || (digits.length > 1 && amount(r).replace(/[^\d.]/g, '').includes(digits)));
}
