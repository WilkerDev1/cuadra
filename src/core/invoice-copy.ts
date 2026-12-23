// Lo que el historial guarda de un documento al emitirlo: entero. Desde ese momento no cambia, así que la verificación
// compara la fila con esta copia (integrity/verify.ts). Puro.
import type { InvoiceLineRecord, InvoiceRecord } from './sql/rows';

/** Lo que sí cambia después: anularlo. */
const LIVE = new Set<keyof InvoiceRecord>(['status', 'voided_at', 'void_reason', 'updated_at']);

/** Las líneas de una factura en una celda, como las lleva la copia. `invoiceId`: la columna que la nombra. */
export const linesJsonSql = (invoiceId: string): string =>
  `(SELECT json_group_array(json_array(l.description, l.quantity_milli, l.unit_price_minor, l.discount_minor, l.tax_id, l.tax_minor, l.total_minor) ORDER BY l.ord)
    FROM invoice_lines l WHERE l.invoice_id = ${invoiceId})`;

export function invoiceCopy(record: InvoiceRecord, lines: ReadonlyArray<Omit<InvoiceLineRecord, 'invoice_id' | 'ord'>>): Record<string, unknown> {
  return {
    ...Object.fromEntries(Object.entries(record).filter(([column]) => !LIVE.has(column as keyof InvoiceRecord))),
    lines: lines.map((l) => [l.description, Number(l.quantity_milli), Number(l.unit_price_minor), Number(l.discount_minor), l.tax_id, Number(l.tax_minor), Number(l.total_minor)]),
  };
}
