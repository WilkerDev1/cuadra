// Lo que un movimiento dice de su conciliación (3.12). El filtro, el listado y el detalle leen lo mismo, como
// subconsulta de la consulta que ya hacían: ni un viaje más.
import type { Id, IsoDate, Transaction } from '../types';

/** Verdadero si `t` está en una conciliación terminada. Dos búsquedas por clave. */
export const reconciledSql = (t: string): string =>
  `EXISTS (SELECT 1 FROM statement_items si JOIN statements st ON st.id = si.statement_id WHERE si.transaction_id = ${t}.id AND st.status = 'done')`;

/** [conciliación, terminada, hasta], o NULL si no está marcado. Al descartar una se borran sus marcas. */
export const statementOfRowSql = (t: string): string =>
  `(SELECT json_array(st.id, st.status = 'done', st.through_date) FROM statement_items si JOIN statements st ON st.id = si.statement_id WHERE si.transaction_id = ${t}.id)`;

export function toStatementMark(json: string | null | undefined): Transaction['statement'] {
  if (json === null || json === undefined) return null;
  const [id, done, throughDate] = JSON.parse(json) as [Id, number, IsoDate];
  return { id, done: done === 1, throughDate };
}
