// Entró o salió. Todo lo que decide el lado de una fila pasa por `directionOf`, que dice además si es seguro: lo dudoso
// se pregunta (`unclear_kind`), porque preguntar de más cansa y guardar al revés rompe la confianza.
import type { Direction, Minor } from '../types';

/** Un monto como viene escrito: con su signo y, si la trae, su marca («+», «CR», «DB»). */
export interface Written {
  value: Minor;
  mark: Direction | null;
}

/** Una columna que ya dice de qué lado es (Débito, Ingreso…) y con qué signo escribe los suyos; 0: no se sabe. */
export interface SidedColumn {
  side: Direction;
  sign: 1 | -1 | 0;
}

/** De dónde sale el lado, según las columnas del archivo. */
export type Basis =
  | { by: 'column'; column: SidedColumn }
  /** La persona dijo de qué lado son todas. */
  | { by: 'said'; side: Direction }
  /** Un monto con signo: negativo sale. */
  | { by: 'sign' }
  /** Lo dice la columna Tipo; null: no se reconoce. `signed`: los montos traen signo. */
  | { by: 'type'; type: Direction | 'transfer' | null; signed: boolean }
  /** Montos sin signo: lo dice cada fila. */
  | { by: 'row' };

export interface Sided {
  side: Direction;
  sure: boolean;
}

/**
 * El signo normal de una columna es el de la mayoría de sus movimientos (quien llama deja fuera totales, saldos, títulos
 * y anuladas); el de la minoría es una devolución. Un valor solo es del lado de la columna, tenga el signo que tenga.
 */
export function sidedColumn(side: Direction, values: readonly Written[]): SidedColumn {
  const plain = values.filter((v) => v.mark === null && v.value !== 0);
  const negative = plain.filter((v) => v.value < 0).length;
  if (plain.length <= 1) return { side, sign: negative === 1 ? -1 : 1 };
  const balance = plain.length - 2 * negative;
  return { side, sign: balance === 0 ? 0 : balance < 0 ? -1 : 1 };
}

const sure = (side: Direction): Sided => ({ side, sure: true });

/** `guess`: lo que se deduce de la fila (categoría, costumbre, palabras), solo cuando el archivo no lo dice. */
export function directionOf({ value, mark }: Written, basis: Basis, opening: boolean, guess: () => Sided | null): Sided {
  if (mark !== null) return sure(mark);
  const negative = value < 0;
  // Un saldo inicial es a favor salvo que se diga lo contrario.
  const out = (basis.by === 'column' && basis.column.side === 'out') || (basis.by === 'said' && basis.side === 'out') || (basis.by === 'type' && basis.type === 'out');
  if (opening) return sure(negative || out ? 'out' : 'in');
  switch (basis.by) {
    case 'said':
      return sure(basis.side);
    case 'column': {
      const { side, sign } = basis.column;
      if (sign === 0) return { side, sure: false };
      return sure(value === 0 || negative === sign < 0 ? side : side === 'in' ? 'out' : 'in');
    }
    case 'sign':
      return sure(negative ? 'out' : 'in');
    case 'type':
      if (basis.type === 'in' || basis.type === 'out') return sure(basis.type);
      if (basis.type === 'transfer') return negative ? sure('out') : basis.signed ? sure('in') : { side: 'out', sure: false };
      return { side: negative ? 'out' : (guess()?.side ?? 'out'), sure: false };
    case 'row':
      return value <= 0 ? sure(negative ? 'out' : 'in') : (guess() ?? { side: 'out', sure: false });
  }
}
