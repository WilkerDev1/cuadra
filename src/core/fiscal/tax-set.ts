// Juego de impuestos que se crea al activar los impuestos en un espacio. Son filas normales de `taxes`: cada tasa es
// una fila, se puede cambiar de nombre, desactivar o añadir otra. Una tasa que la ley cambió trae las dos filas, la
// vieja con su fecha de fin, para que un movimiento de antes se anote con la de su día.
//
// Los porcentajes, sus fechas y su fuente están en do/rates.ts. Aquí solo se elige cuáles se ofrecen y cómo se llaman.
import type { AppliesTo, IsoDate, TaxKind } from '../types';
import { RATES, type RateKey } from './do/rates';

export interface TaxSetEntry {
  key: string;
  name: string;
  kind: TaxKind;
  rateBp: number;
  appliesTo: AppliesTo;
  /** Primer día en que vale. null: desde siempre, a efectos del libro. */
  from: IsoDate | null;
  /** Último día en que vale. */
  to: IsoDate | null;
  /** Su sitio en el juego. Dos tasas con el mismo sitio son la misma cosa antes y después de un cambio de ley. */
  slot: number;
}

/** Una tasa de la ley en todos sus tramos: una entrada por tramo, en el mismo sitio. La fecha y el porcentaje salen de `RATES`. */
const byLaw = (slot: number, rate: RateKey, key: string, label: string, kind: TaxKind, appliesTo: AppliesTo = 'both'): TaxSetEntry[] =>
  RATES[rate].map((row, n) => ({
    slot,
    key: `${key}_${row.value / 100}`,
    name: `${label} ${row.value / 100} %`,
    kind,
    rateBp: row.value,
    appliesTo,
    // Del primer tramo se sabe desde cuándo hay fuente, no desde cuándo vale: en el libro no pone límite.
    from: n === 0 ? null : row.from,
    to: row.to,
  }));

export const DOMINICAN_TAX_SET: readonly TaxSetEntry[] = [
  ...byLaw(0, 'itbis_general', 'itbis', 'ITBIS', 'vat'),
  ...byLaw(1, 'itbis_reduced', 'itbis', 'ITBIS', 'vat'),
  { slot: 2, key: 'itbis_exento', name: 'Exento de ITBIS', kind: 'vat', rateBp: 0, appliesTo: 'both', from: null, to: null },
  // A una sociedad por servicios profesionales o alquiler de equipos (NG 02-05).
  ...byLaw(3, 'vat_withheld_30', 'ret_itbis', 'Retención de ITBIS', 'withholding'),
  // A personas físicas por servicios, vigilancia, RST y compras a no registrados.
  ...byLaw(4, 'vat_withheld_100', 'ret_itbis', 'Retención de ITBIS', 'withholding'),
  // Honorarios, comisiones y alquileres pagados a personas físicas: los dos llevan siempre la misma tasa.
  ...byLaw(5, 'isr_fees', 'ret_isr', 'Retención de ISR', 'withholding'),
  // Servicios técnicos y trabajos no personales.
  ...byLaw(6, 'isr_technical', 'ret_isr', 'Retención de ISR', 'withholding'),
  // Remesas al exterior (Ley 253-12) y lo que el Estado le retiene a quien le vende (art. 309, lit. e).
  ...byLaw(7, 'isr_abroad', 'ret_isr', 'Retención de ISR', 'withholding', 'out'),
  ...byLaw(8, 'isr_state', 'ret_isr', 'Retención de ISR', 'withholding', 'in'),
];

/**
 * Las que solo tocan en un caso se ofrecen cuando el comprobante lo dice (o ya están puestas): el 27 % en un pago al
 * exterior y el 5 % en un cobro al Estado.
 */
const ONLY_WITH: Readonly<Record<string, RegExp>> = { ret_isr_27: /^\s*(B17|E47)/i, ret_isr_5: /^\s*(B15|E45)/i };
export const isOfferedWith = (key: string | null, voucher: string): boolean => key === null || ONLY_WITH[key]?.test(voucher) !== false;
