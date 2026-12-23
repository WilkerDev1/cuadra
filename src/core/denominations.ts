// Billetes y monedas por moneda, para contar una caja por piezas. Son datos: añadir una moneda es una línea.
import type { Currency, Minor } from './types';

export interface Denomination {
  valueMinor: Minor;
  kind: 'bill' | 'coin';
}

/** Valores en centésimas de la unidad, de mayor a menor. */
const CENTS: Record<string, { bills: number[]; coins: number[] }> = {
  DOP: { bills: [200_000, 100_000, 50_000, 20_000, 10_000, 5_000], coins: [2_500, 1_000, 500, 100] },
  USD: { bills: [10_000, 5_000, 2_000, 1_000, 500, 200, 100], coins: [50, 25, 10, 5, 1] },
  EUR: { bills: [50_000, 20_000, 10_000, 5_000, 2_000, 1_000, 500], coins: [200, 100, 50, 20, 10, 5, 2, 1] },
};

/** Piezas de una moneda en su unidad menor, o null si solo se puede contar el total. */
export function denominationsOf(currency: Pick<Currency, 'code' | 'minorDigits'>): Denomination[] | null {
  const known = Object.hasOwn(CENTS, currency.code) ? CENTS[currency.code] : undefined;
  if (known === undefined) return null;
  const list = (cents: number[], kind: Denomination['kind']): Denomination[] =>
    cents
      .map((c) => ({ valueMinor: (c * 10 ** currency.minorDigits) / 100, kind }))
      // Un libro en pesos sin decimales no puede anotar una moneda de 25 centavos.
      .filter((d) => Number.isInteger(d.valueMinor));
  return [...list(known.bills, 'bill'), ...list(known.coins, 'coin')];
}

/** Lo que suman unas piezas. */
export const piecesTotal = (pieces: ReadonlyArray<{ valueMinor: Minor; quantity: number }>): Minor => pieces.reduce((sum, p) => sum + p.valueMinor * p.quantity, 0);
