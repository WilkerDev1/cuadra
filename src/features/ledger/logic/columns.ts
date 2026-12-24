// Qué columnas caben en la tabla de movimientos. El concepto nunca baja de su mínimo: antes se va la última columna. En
// rem, así cuentan también el texto grande y el panel abierto al lado.
import type { Field, Id } from '../../../core';

export type Column = { key: 'date' | 'seq' | 'account' | 'amount' | 'balance'; width: number } | { key: 'field'; field: Field; width: number };

const CONCEPT_MIN = 18;
const MARK = 2.75;
/** Lo que se ensancha la categoría, que lleva su icono delante, si sobra sitio. Nunca a costa de otra columna. */
const CATEGORY_EXTRA = 3;
const FIELD_WIDTH: Record<Field['type'], number> = { list: 9.5, text: 9.5, date: 7, number: 6.5, bool: 6 };

export interface ColumnsInput {
  /** Ancho de la tabla, en rem. */
  width: number;
  /** El libro de una sola cuenta: sin columna de cuenta y con su saldo. */
  single: boolean;
  /** Sin días en la lista (ordenada por monto): la fecha va en su columna. */
  dated?: boolean;
  fields: readonly Field[];
  /** Campos con algún valor en la lista: una columna vacía no se enseña. */
  filled: ReadonlySet<Id>;
}

/** En el orden en que se ven, de izquierda a derecha, sin la casilla ni el concepto. */
export function columnsFor({ width, single, dated = false, fields, filled }: ColumnsInput): Column[] {
  const shown = fields.filter((f) => f.showInList && filled.has(f.id));
  const field = (f: Field): Column => ({ key: 'field', field: f, width: FIELD_WIDTH[f.type] });
  const category = shown.filter((f) => f.role === 'category').map(field);
  const others = shown.filter((f) => f.role !== 'category').map(field);
  const amount: Column = { key: 'amount', width: 9.5 };
  // Por importancia: lo que no cabe se cae por el final.
  const wanted: Column[] = [amount, ...(dated ? [{ key: 'date', width: 7 } as const] : []), ...(single ? [{ key: 'balance', width: 9.5 } as const] : []), ...category, ...(single ? [] : [{ key: 'account', width: 10 } as const]), ...others, { key: 'seq', width: 4.5 }];
  const fits = new Set<Column>();
  let room = width - MARK - CONCEPT_MIN;
  for (const c of wanted) {
    if (c !== amount && c.width > room) break;
    fits.add(c);
    room -= c.width;
  }
  const extra = category.length === 0 ? 0 : Math.max(0, Math.min(CATEGORY_EXTRA, room / category.length));
  const order = [...wanted.filter((c) => c.key === 'date'), ...category, ...others, ...wanted.filter((c) => c.key === 'account' || c.key === 'seq'), ...wanted.filter((c) => c.key === 'amount' || c.key === 'balance')];
  return order.filter((c) => fits.has(c)).map((c) => (category.includes(c) ? { ...c, width: c.width + extra } : c));
}
