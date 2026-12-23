// Redondeo de impuestos: al centavo más cercano y la mitad hacia arriba (hacia afuera en negativos). Exacto, con
// enteros: ninguna tasa pasa por coma flotante. La cuenta es la de Money, la misma que usan facturas y movimientos.
import { Money } from '../../money';
import type { BasisPoints, Minor } from './types';

/** a × num ÷ den. */
export const mulDiv = Money.mulDiv;

export const applyRate = (base: Minor, rate: BasisPoints): Minor => mulDiv(base, rate, 10_000);
