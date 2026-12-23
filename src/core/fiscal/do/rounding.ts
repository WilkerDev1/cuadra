// Redondeo de impuestos: al centavo más cercano y la mitad hacia arriba (hacia afuera en negativos). Exacto, con
// enteros: ninguna tasa pasa por coma flotante. La cuenta es la de Money, la misma que usan facturas y movimientos.
import { Money } from '../../money';
import type { BasisPoints, Minor } from './types';

/** a × num ÷ den. */
export const mulDiv = (a: Minor, num: number, den: number): Minor => Money.mulDiv(a, num, den);

export const applyRate = (base: Minor, rate: BasisPoints): Minor => mulDiv(base, rate, 10_000);

/**
 * Igual, con la mitad hacia abajo. Para el ISR retenido: la herramienta de la DGII compara con un tope que redondea el
 * medio centavo al par, así que hacia arriba puede pasarlo por un centavo.
 */
export const applyRateHalfDown = (base: Minor, rate: BasisPoints): Minor => Money.mulDiv(base, rate, 10_000, 'down');
