// Dividir un recibo: las cuentas, sin base de datos. La pantalla las usa mientras se escribe y el servicio al guardar.
import { DomainError } from './errors';
import { Money } from './money';
import type { Minor } from './types';

/**
 * Reparte `totalMinor` en proporción a `weights` sin perder ni un centavo: cada parte recibe lo suyo hacia abajo y lo
 * que sobra va, de uno en uno, a las que más perdieron al redondear (a igualdad, la primera). Pesos enteros ≥ 0.
 */
export function shareOut(totalMinor: Minor, weights: readonly number[]): Minor[] {
  if (weights.length === 0) return [];
  const total = BigInt(totalMinor);
  // Sin pesos no hay proporción que respetar: a partes iguales.
  const w = weights.some((x) => x > 0) ? weights.map((x) => BigInt(x)) : weights.map(() => 1n);
  const sum = w.reduce((a, b) => a + b, 0n);
  const floors = w.map((x) => (total * x) / sum);
  let left = Number(total - floors.reduce((a, b) => a + b, 0n));
  const order = w.map((x, i) => ({ i, lost: (total * x) % sum })).sort((a, b) => (a.lost > b.lost ? -1 : a.lost < b.lost ? 1 : a.i - b.i));
  const out = floors.map(Number);
  for (const { i } of order) {
    if (left === 0) break;
    out[i]! += 1;
    left -= 1;
  }
  return out;
}

export interface SplitBalance {
  totalMinor: Minor;
  /** Lo ya repartido. */
  assignedMinor: Minor;
  /** Lo que falta por repartir. Negativo: las partes pasan del total. */
  differenceMinor: Minor;
  /** Se puede guardar: dos partes o más, todas con monto, y suman el total. */
  ready: boolean;
}

/** Cómo va el reparto mientras se escribe. Una parte sin monto cuenta cero. */
export function splitBalance(totalMinor: Minor, amounts: readonly (Minor | null)[]): SplitBalance {
  const assignedMinor = amounts.reduce<Minor>((s, a) => Money.add(s, a ?? 0), 0);
  const differenceMinor = Money.sub(totalMinor, assignedMinor);
  return { totalMinor, assignedMinor, differenceMinor, ready: differenceMinor === 0 && amounts.length >= 2 && amounts.every((a) => a !== null && a > 0) };
}

/** Lanza si las partes no forman el recibo. `minimum` = 1 solo al juntar. */
export function assertParts(totalMinor: Minor, amounts: readonly Minor[], minimum = 2): void {
  if (amounts.length < minimum) throw new DomainError('split_mismatch', { reason: 'few', parts: amounts.length });
  amounts.forEach((amount, index) => {
    if (!Money.isValidAmount(amount)) throw new DomainError('invalid_amount', { amount, index });
    if (amount === 0 && minimum > 1) throw new DomainError('split_mismatch', { reason: 'empty', index });
  });
  // Exacta y sin desbordar: la suma de montos válidos puede pasar de los enteros seguros.
  const difference = BigInt(totalMinor) - amounts.reduce((s, a) => s + BigInt(a), 0n);
  if (difference !== 0n) throw new DomainError('split_mismatch', { totalMinor, differenceMinor: Number(difference) });
}
