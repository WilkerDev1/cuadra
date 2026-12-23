// Qué movimientos tocan una cuenta de los libros (TxFilter.ledgerAccountId). Lo resuelve la parte de Libros con las
// mismas reglas que el Mayor: el enlace de cada categoría, cuenta e impuesto vale desde su fecha.
//
// Una cifra de los libros abre su Mayor, no Movimientos: los libros van en devengado y la suma sería otra. Esto es para
// lo que sí son movimientos, como «ver los que caen en esta cuenta».
import type { SqlValue } from '../ports';
import type { Id } from '../types';

/**
 * Condición SQL sobre el alias `t` de transactions. `add` registra un valor y devuelve su marcador; un valor que la
 * condición no use no se registra (node:sqlite lo rechaza). Mientras no se resuelva no casa con nada: es mejor una lista
 * vacía que una que enseñe el espacio entero como si fuera esa cuenta.
 */
export function ledgerAccountSql(_t: string, _ledgerAccountId: Id, _add: (value: SqlValue) => string): string {
  return '0';
}
