// Redondeo de impuestos: al centavo más cercano y la mitad hacia arriba (hacia afuera en negativos). Exacto, con
// enteros: ninguna tasa pasa por coma flotante.
import { MAX_MINOR } from '../../money';
import type { BasisPoints, Minor } from './types';

/** a × num ÷ den. */
export function mulDiv(a: Minor, num: number, den: number): Minor {
  if (!Number.isSafeInteger(a)) throw new RangeError('mulDiv: monto inválido');
  if (!Number.isSafeInteger(num) || num < 0 || !Number.isSafeInteger(den) || den <= 0) throw new RangeError('mulDiv: fracción inválida');
  const product = BigInt(a < 0 ? -a : a) * BigInt(num);
  const q = Number((product * 2n + BigInt(den)) / (BigInt(den) * 2n));
  if (q > MAX_MINOR) throw new RangeError('mulDiv: resultado fuera de rango');
  return a < 0 && q !== 0 ? -q : q;
}

export const applyRate = (base: Minor, rate: BasisPoints): Minor => mulDiv(base, rate, 10_000);
