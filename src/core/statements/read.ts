// La entrada de los estados de cuenta: reconoce el formato, llama a su lector y entrega lo mismo para todos.
import { csvRows } from '../tabular/csv';
import { decodeCsvBytes, isBlank, type Cell } from '../tabular/cells';
import { readCamt } from './camt';
import { finishStatement } from './finish';
import { fileInvalid, MAX_STATEMENT_BYTES, MAX_STATEMENT_ROWS } from './limits';
import { readMt940 } from './mt940';
import { readOfx } from './ofx';
import { readQif } from './qif';
import { readTable } from './table';
import { readPlainText } from './text';
import type { ParsedStatement, RawStatement, ReadContext, StatementLayout } from './types';

/** Lo que se trajo: un archivo tal cual, texto pegado, o las filas de una hoja de Excel o de un PDF (los abre la interfaz). `pages`: en qué página del PDF estaba cada fila. */
export type StatementSource = { kind: 'bytes'; bytes: Uint8Array } | { kind: 'text'; text: string } | { kind: 'rows'; rows: readonly (readonly Cell[])[]; pages?: readonly number[] };

export interface ReadStatementOptions extends ReadContext {
  /** Solo tablas: cómo leer las columnas. Sin él se deduce. */
  layout?: Partial<StatementLayout> | undefined;
}

const MAX_COLUMNS = 200;

function decode(bytes: Uint8Array): string {
  if (bytes.length > MAX_STATEMENT_BYTES) throw fileInvalid('too_large', { max: MAX_STATEMENT_BYTES });
  const starts = (...magic: number[]) => magic.every((b, i) => bytes[i] === b);
  if (starts(0x50, 0x4b, 0x03, 0x04)) throw fileInvalid('excel');
  if (starts(0xd0, 0xcf, 0x11, 0xe0)) throw fileInvalid('excel_old');
  if (starts(0x25, 0x50, 0x44, 0x46)) throw fileInvalid('pdf');
  if (starts(0x89, 0x50, 0x4e, 0x47) || starts(0xff, 0xd8, 0xff) || starts(0x47, 0x49, 0x46, 0x38)) throw fileInvalid('image');
  if (!(starts(0xff, 0xfe) || starts(0xfe, 0xff)) && bytes.subarray(0, 4_000).includes(0)) throw fileInvalid('unknown');
  return decodeCsvBytes(bytes).text;
}

function countLines(text: string): number {
  let count = 1;
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) count += 1;
  return count;
}

const trimColumns = (rows: readonly (readonly Cell[])[]): readonly (readonly Cell[])[] =>
  rows.some((r) => r.length > MAX_COLUMNS) ? rows.map((r) => (r.length > MAX_COLUMNS ? r.slice(0, MAX_COLUMNS) : r)) : rows;

/** Con columnas si las hay; si no, renglón a renglón. */
function readLoose(text: string, opts: ReadStatementOptions): RawStatement {
  if (countLines(text) > MAX_STATEMENT_ROWS) throw fileInvalid('too_many_lines', { max: MAX_STATEMENT_ROWS });
  const delimiter = opts.layout?.delimiter ?? undefined;
  const parsed = csvRows(text, delimiter === undefined ? {} : { delimiter });
  const rows = trimColumns(parsed.rows);
  const table = readTable(rows, opts, { source: parsed.delimiter === '\t' ? 'text' : 'csv', layout: opts.layout, delimiter: parsed.delimiter });
  if (opts.layout !== undefined) return table;
  const good = table.lines.length;
  if (good > 0 && (table.skippedCount ?? 0) * 2 <= good) return table;
  const plain = readPlainText(text, opts);
  if (plain.lines.length > good) return plain;
  if (good > 0) return table;
  // Una tabla en la que no se encontraron las columnas se enseña para señalarlas; un texto cualquiera, no.
  const wide = rows.filter((r) => r.filter((c) => !isBlank(c)).length >= 2).length;
  if (wide >= 2 && wide * 2 >= rows.filter((r) => r.some((c) => !isBlank(c))).length) return table;
  throw fileInvalid('unknown');
}

function readRaw(source: StatementSource, opts: ReadStatementOptions): RawStatement[] {
  if (source.kind === 'rows') {
    if (!source.rows.some((r) => r.some((c) => !isBlank(c)))) throw fileInvalid('empty');
    return [readTable(trimColumns(source.rows), opts, { source: 'xlsx', layout: opts.layout, pages: source.pages })];
  }
  const text = (source.kind === 'bytes' ? decode(source.bytes) : source.text).replace(/^\uFEFF/, '');
  if (text.length > MAX_STATEMENT_BYTES) throw fileInvalid('too_large', { max: MAX_STATEMENT_BYTES });
  const head = text.slice(0, 5_000).trimStart();
  if (head === '') throw fileInvalid('empty');
  if (head.startsWith('%PDF')) throw fileInvalid('pdf');
  if (/^OFXHEADER|<\?OFX|<OFX>/i.test(head)) return readOfx(text, opts);
  if (/<(?:[\w.-]{1,40}:)?BkToCstmrStmt|camt\.053/.test(head)) return readCamt(text, opts);
  if (/^<(?:!doctype html|html|table|head|meta)/i.test(head)) throw fileInvalid('html');
  if (head.startsWith('<')) throw fileInvalid('unknown');
  if (/^!(?:type|account|option|clear)/i.test(head)) return readQif(text, opts);
  if (/(?:^|\n|\{4:\s{0,4}):20:/.test(head) && /\n:(?:25|28C|60[FM]):/.test(head)) return readMt940(text, opts);
  return [readLoose(text, opts)];
}

/** Los estados diarios de una misma cuenta que se continúan son uno solo. */
function joined(parts: RawStatement[]): RawStatement[] {
  const out: RawStatement[] = [];
  for (const p of parts) {
    const last = out.at(-1);
    if (last !== undefined && last.closingMinor != null && last.closingMinor === p.openingMinor && last.account?.number === p.account?.number && last.account?.currency === p.account?.currency) {
      last.lines.push(...p.lines);
      last.skipped = [...(last.skipped ?? []), ...(p.skipped ?? [])];
      last.closingMinor = p.closingMinor ?? null;
      last.throughDate = p.throughDate ?? last.throughDate ?? null;
    } else out.push({ ...p, lines: [...p.lines] });
  }
  return out;
}

/** Un archivo puede traer varias cuentas: sale un estado por cada una, y las que no dicen nada se dejan fuera. */
export function readStatement(source: StatementSource, opts: ReadStatementOptions): ParsedStatement[] {
  const raw = readRaw(source, opts);
  const useful = joined(raw)
    .map(finishStatement)
    .filter((s) => s.lines.length > 0 || s.closingMinor !== null || s.table !== null);
  if (useful.length === 0) throw fileInvalid('no_lines');
  return useful;
}
