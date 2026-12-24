// Lo que se dicen la app y el worker que arma un libro de ejemplo.
import type { DemoBook, DemoProgress } from '../../core';

/** Las filas viajan de estas en estas: recibir un libro entero en un solo mensaje detendría la pantalla. */
export const ROWS_PER_MESSAGE = 1000;

type Tables = DemoBook['tables'];
type TableName = keyof Tables;

export type BuildReply =
  | { type: 'progress'; progress: DemoProgress }
  | { type: 'rows'; table: TableName; rows: Tables[TableName]['rows'] }
  /** El libro, con las tablas ya sin filas: llegaron antes. */
  | { type: 'done'; book: DemoBook }
  | { type: 'error'; message: string };

export function sendBook(book: DemoBook, send: (reply: BuildReply, transfer?: Transferable[]) => void): void {
  if (book.image !== undefined) {
    const img = book.image;
    const transfer = img.byteOffset === 0 && img.byteLength === img.buffer.byteLength ? [img.buffer] : undefined;
    send({ type: 'done', book }, transfer);
    return;
  }
  const tables = {} as Tables;
  for (const [name, { columns, rows }] of Object.entries(book.tables) as Array<[TableName, Tables[TableName]]>) {
    tables[name] = { columns, rows: [] };
    for (let at = 0; at < rows.length; at += ROWS_PER_MESSAGE) send({ type: 'rows', table: name, rows: rows.slice(at, at + ROWS_PER_MESSAGE) });
  }
  send({ type: 'done', book: { ...book, tables } });
}
