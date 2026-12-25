// Recibos: una compra que va a varias categorías son varios movimientos con el mismo grupo (transaction_groups).
// Aquí está lo único que hay que saber para no confundirse al leerlos; quien divide y junta es splits.ts.
//
// - La cabeza del recibo es su primer movimiento (el de menor número). Nunca sale del grupo.
// - Una parte que se juntó queda anulada y con monto 0. Así la suma de TODAS las filas de un grupo, anuladas o
//   no, es siempre la del recibo, y una parte juntada se distingue de una compra anulada entera.
// - Un movimiento sin grupo es su propio recibo: las tres expresiones valen también para él.

/** Verdadero si `t` encabeza su recibo. Una búsqueda por clave en transaction_groups; casi siempre, vacía. */
export const receiptHeadSql = (t: string): string =>
  `NOT EXISTS (SELECT 1 FROM transaction_groups rg JOIN transaction_groups rm ON rm.group_id = rg.group_id
     JOIN transactions rt ON rt.id = rm.transaction_id WHERE rg.transaction_id = ${t}.id AND rt.seq < ${t}.seq)`;

/** El monto del recibo entero al que pertenece `t`. */
export const receiptMinorSql = (t: string): string =>
  `COALESCE((SELECT SUM(rt.amount_minor) FROM transaction_groups rg JOIN transaction_groups rm ON rm.group_id = rg.group_id
     JOIN transactions rt ON rt.id = rm.transaction_id WHERE rg.transaction_id = ${t}.id), ${t}.amount_minor)`;

/** El movimiento que encabeza el recibo de `id` (una expresión SQL); él mismo si no está dividido. */
export const receiptHeadIdSql = (id: string): string =>
  `COALESCE((SELECT rt.id FROM transaction_groups rg JOIN transaction_groups rm ON rm.group_id = rg.group_id
     JOIN transactions rt ON rt.id = rm.transaction_id WHERE rg.transaction_id = ${id} ORDER BY rt.seq LIMIT 1), ${id})`;

/** Lo que TransactionRow dice de su grupo: [grupo, puesto, partes, total], o NULL si no está dividido. */
export const splitOfRowSql = (t: string): string =>
  `(SELECT json_array(rg.group_id, SUM(rt.seq <= ${t}.seq), COUNT(*), SUM(rt.amount_minor))
      FROM transaction_groups rg JOIN transaction_groups rm ON rm.group_id = rg.group_id
      JOIN transactions rt ON rt.id = rm.transaction_id AND rt.amount_minor > 0
     WHERE rg.transaction_id = ${t}.id AND ${t}.amount_minor > 0 GROUP BY rg.group_id HAVING COUNT(*) > 1)`;

/** Un movimiento con los que van con él: el otro lado de la transferencia o las partes de su recibo. Lista de ids. */
export const kinSql = (id: string): string =>
  `SELECT ${id}
     UNION SELECT ko.id FROM transactions kt JOIN transactions ko ON ko.transfer_group_id = kt.transfer_group_id WHERE kt.id = ${id}
     UNION SELECT km.transaction_id FROM transaction_groups kg JOIN transaction_groups km ON km.group_id = kg.group_id WHERE kg.transaction_id = ${id}`;
