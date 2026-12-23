// Texto CSV → filas. El único módulo que usa papaparse.
import Papa from 'papaparse';
import { csvUnsafeText } from '../export/tabular';
import { tableFromRows, type RawTable } from './cells';

/** Cada línea por su cuenta; la que tiene la comilla rota se corta por el separador, con la comilla a la vista. */
function parseLineByLine(text: string, delimiter: string): string[][] {
  return text.split(/\r\n|\n|\r/).map((line) => {
    const one = Papa.parse<string[]>(line, { delimiter, skipEmptyLines: false });
    if (one.errors.some((e) => e.type === 'Quotes')) return line.split(delimiter);
    return one.data[0] ?? [''];
  });
}

/** CSV → todas sus filas, con el preámbulo. Detecta delimitador (, ; tab |) y quita el BOM. */
export function csvRows(text: string, opts: { delimiter?: string } = {}): { rows: string[][]; delimiter: string } {
  const clean = text.replace(/^\uFEFF/, '');
  const parsed = Papa.parse<string[]>(clean, {
    delimiter: opts.delimiter ?? '',
    delimitersToGuess: [',', ';', '\t', '|'],
    skipEmptyLines: false,
  });
  // Una comilla sin cerrar hace que la celda se trague las filas siguientes sin avisar: se relee línea a línea.
  const swallowed = parsed.errors.some((e) => e.type === 'Quotes') && parsed.data.some((r) => r.some((c) => c.includes('\n') || c.includes('\r')));
  const data = swallowed ? parseLineByLine(clean, parsed.meta.delimiter) : parsed.data;
  // Quita el apóstrofo que pone csvSafeText al exportar (cabeceras incluidas: el CSV modelo y los exportados
  // llevan los nombres de campo protegidos y deben volver a reconocerse).
  const rows = (data.filter((r) => Array.isArray(r)) as string[][]).map((r) => r.map(csvUnsafeText));
  return { rows, delimiter: parsed.meta.delimiter };
}

/** CSV → tabla: salta el preámbulo y separa las cabeceras. */
export function parseCsvText(text: string, opts: { delimiter?: string } = {}): RawTable {
  const { rows, delimiter } = csvRows(text, opts);
  // papaparse deja una fila [''] por el salto de línea final.
  return { ...tableFromRows(rows, { source: 'csv' }), delimiter };
}

/** Filas → CSV con BOM, para que Excel lea bien las tildes. */
export function csvText(rows: readonly (readonly string[])[]): string {
  return `\uFEFF${Papa.unparse(rows as string[][], { delimiter: ',', newline: '\r\n' })}\r\n`;
}
