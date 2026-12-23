// Redondeo de impuestos: al centavo más cercano y la mitad hacia arriba (hacia afuera en negativos). Exacto, con
// enteros: ninguna tasa pasa por coma flotante.
import { MAX_MINOR } from '../../money';
import type { BasisPoints, Minor } from './types';

function divide(a: Minor, num: number, den: number, half: 'up' | 'down'): Minor {
  if (!Number.isSafeInteger(a)) throw new RangeError('mulDiv: monto inválido');
  if (!Number.isSafeInteger(num) || num < 0 || !Number.isSafeInteger(den) || den <= 0) throw new RangeError('mulDiv: fracción inválida');
  const product = BigInt(a < 0 ? -a : a) * BigInt(num);
  const d = BigInt(den);
  const q = Number((product * 2n + (half === 'up' ? d : d - 1n)) / (d * 2n));
  if (q > MAX_MINOR) throw new RangeError('mulDiv: resultado fuera de rango');
  return a < 0 && q !== 0 ? -q : q;
}

/** a × num ÷ den. */
export const mulDiv = (a: Minor, num: number, den: number): Minor => divide(a, num, den, 'up');

export const applyRate = (base: Minor, rate: BasisPoints): Minor => mulDiv(base, rate, 10_000);

/**
 * Igual, con la mitad hacia abajo. Para el ISR retenido: la herramienta de la DGII compara con un tope que redondea el
 * medio centavo al par, así que hacia arriba puede pasarlo por un centavo.
 */
export const applyRateHalfDown = (base: Minor, rate: BasisPoints): Minor => divide(base, rate, 10_000, 'down');
