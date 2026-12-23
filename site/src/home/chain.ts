// La cadena del historial, con las mismas funciones que sellan el libro de la app: cada movimiento lleva su sello, y el
// eslabón de cada uno sale de ese sello y del eslabón anterior.
import { base32Of, formatCode } from '../../../src/core/integrity/codes';
import { chainHash, sealOf } from '../../../src/core/integrity/seal';

export interface Entry {
  id: string;
  text: string;
  day: string;
  direction: 'in' | 'out';
  cents: number;
}

export const ENTRIES: readonly Entry[] = [
  { id: 'venta', text: 'Venta del día', day: '3 ene', direction: 'in', cents: 845_000 },
  { id: 'ramon', text: 'Pago de Ramón', day: '4 ene', direction: 'in', cents: 200_000 },
  { id: 'suplidor', text: 'Suplidor', day: '6 ene', direction: 'out', cents: 567_000 },
  { id: 'luz', text: 'Luz', day: '8 ene', direction: 'out', cents: 150_000 },
];
/** El que alguien cambia por fuera, y por cuánto. */
export const VICTIM = 'suplidor';
export const FORGED = 67_000;

const AT = '2027-01-08T12:00:00.000Z';

/** Los eslabones, en orden: uno por movimiento. */
export function links(entries: readonly Entry[]): string[] {
  let prevHash = '';
  return entries.map((entry, i) => {
    const seal = sealOf({
      id: entry.id, workspace_id: 'ejemplo', account_id: 'caja', seq: i + 1, kind: entry.direction === 'in' ? 'income' : 'expense', direction: entry.direction,
      amount_minor: entry.cents, date: AT.slice(0, 10), description: entry.text, notes: '', status: 'active', void_reason: null, voided_at: null,
      voided_with_batch: 0, batch_id: null, transfer_group_id: null, recorded_at: AT,
    }, []);
    prevHash = chainHash(
      { scope: 'ejemplo', pos: i + 1, prevHash },
      { id: `a${i}`, workspace_id: 'ejemplo', at: AT, action: 'create', entity_type: 'transaction', entity_id: entry.id, account_id: 'caja', batch_id: null, message: '', params: null, meta: null },
      [], [[entry.id, seal]],
    );
    return prevHash;
  });
}

/** El código que se apunta fuera del equipo, como el de los informes impresos: doce signos de la huella final. */
export const codeFrom = (hash: string): string[] => formatCode(base32Of(hash, 12)).split('-');

/** El dibujo del sello: 64 bits de la huella, uno por cuadro. */
export function stampPath(hash: string): string {
  let path = '';
  for (let row = 0; row < 8; row++) {
    const bits = Number.parseInt(hash.slice(row * 2, row * 2 + 2), 16);
    for (let column = 0; column < 8; column++) if (bits & (128 >> column)) path += `M${column} ${row}h1v1h-1z`;
  }
  return path;
}
