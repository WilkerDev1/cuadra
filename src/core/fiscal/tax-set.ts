// Juego de impuestos que se crea al activar los impuestos en un espacio. Son filas normales de `taxes`: cada tasa es
// una fila, se puede cambiar de nombre, desactivar o añadir otra. Una tasa que la ley cambió trae las dos filas, la
// vieja con su fecha de fin, para que un movimiento de antes se anote con la de su día.
//
// Fuente: Código Tributario (arts. 309, 341 y 343), Ley 30-26 y Aviso 10-26 de la DGII para el cambio del 1 de julio
// de 2026, y el folleto de retenciones de la DGII de diciembre de 2026 (informativo, sin validez legal).
import type { AppliesTo, IsoDate, TaxKind } from '../types';

export interface TaxSetEntry {
  key: string;
  name: string;
  kind: TaxKind;
  rateBp: number;
  appliesTo: AppliesTo;
  /** Primer día en que vale. null: desde siempre, a efectos del libro. */
  from: IsoDate | null;
  /** Primer día en que ya no vale. */
  until: IsoDate | null;
  /** Su sitio en el juego. Dos tasas con el mismo sitio son la misma cosa antes y después de un cambio de ley. */
  slot: number;
}

const LAW_30_26 = '2026-07-01';
const entry = (slot: number, key: string, name: string, kind: TaxKind, rateBp: number, more: Partial<TaxSetEntry> = {}): TaxSetEntry => ({
  slot,
  key,
  name,
  kind,
  rateBp,
  appliesTo: 'both',
  from: null,
  until: null,
  ...more,
});

export const DOMINICAN_TAX_SET: readonly TaxSetEntry[] = [
  entry(0, 'itbis_18', 'ITBIS 18 %', 'vat', 1800),
  entry(1, 'itbis_16', 'ITBIS 16 %', 'vat', 1600),
  entry(2, 'itbis_exento', 'Exento de ITBIS', 'vat', 0),
  // A una sociedad por servicios profesionales o alquiler de equipos (NG 02-05).
  entry(3, 'ret_itbis_30', 'Retención de ITBIS 30 %', 'withholding', 3000),
  // A personas físicas por servicios, vigilancia, RST y compras a no registrados.
  entry(4, 'ret_itbis_100', 'Retención de ITBIS 100 %', 'withholding', 10_000),
  // Honorarios, comisiones y alquileres pagados a personas físicas.
  entry(5, 'ret_isr_15', 'Retención de ISR 15 %', 'withholding', 1500, { from: LAW_30_26 }),
  // Servicios técnicos y trabajos no personales.
  entry(6, 'ret_isr_3', 'Retención de ISR 3 %', 'withholding', 300, { from: LAW_30_26 }),
  entry(5, 'ret_isr_10', 'Retención de ISR 10 %', 'withholding', 1000, { until: LAW_30_26 }),
  entry(6, 'ret_isr_2', 'Retención de ISR 2 %', 'withholding', 200, { until: LAW_30_26 }),
];

export const taxSetEntry = (key: string | null): TaxSetEntry | undefined => (key === null ? undefined : DOMINICAN_TAX_SET.find((t) => t.key === key));
