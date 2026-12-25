// Las hojas neutras del núcleo (`Sheet`: movimientos, resumen, informes, historial) como CSV (papaparse) y Excel
// (write-excel-file). Es el único escritor de tablas de la app; lo usa `ExportButton`. El dinero nunca se divide en flotante: el CSV usa `sheetToRows` (decimal canónico en texto) y
// el Excel convierte el texto decimal canónico a número (una cadena como "1234.50" es exacta para el doble más
// cercano; dividir 123450 / 100 no lo sería siempre).
import Papa from 'papaparse';
import { Money, csvSafeText, sheetToRows } from '../../core';
import type { Sheet, SheetCell, SheetColumn, Translate } from '../../core';

// ── CSV ─────────────────────────────────────────────────────────────────────────────────

/**
 * Una sola cadena CSV con todas las hojas, una tras otra: el nombre de la hoja, su tabla y una línea en
 * blanco. Con un BOM para que Excel lea bien las tildes. Todo pasa por `sheetToRows` (texto seguro y dinero decimal).
 */
export function sheetsToCsv(sheets: readonly Sheet[]): string {
  const rows: SheetCell[][] = [];
  for (const sheet of sheets) {
    if (rows.length > 0) rows.push([]);
    if (sheets.length > 1) rows.push([csvSafeText(sheet.name)]);
    for (const row of sheetToRows(sheet)) rows.push(row);
  }
  return `\uFEFF${Papa.unparse(rows, { newline: '\r\n' })}`;
}

// ── Excel ───────────────────────────────────────────────────────────────────────────────

/** Celda de Excel: lo mínimo de `write-excel-file` que usamos. */
export interface ExcelCell {
  value: string | number | Date;
  type?: StringConstructor | NumberConstructor | DateConstructor | 'Formula';
  format?: string;
  fontWeight?: 'bold';
  align?: 'left' | 'center' | 'right';
}
export interface ExcelSheet {
  data: Array<Array<ExcelCell | null>>;
  sheet: string;
  columns: Array<{ width?: number }>;
  /** La cabecera se queda fija al bajar. */
  stickyRowsCount: number;
}

const WIDTH: Record<SheetColumn['type'], number> = { text: 28, date: 12, money: 16, integer: 8, number: 12 };

/** Formato de número de Excel con los decimales de la moneda; negativos entre paréntesis como en el informe. */
export function moneyFormat(minorDigits: number): string {
  const body = minorDigits > 0 ? `#,##0.${'0'.repeat(minorDigits)}` : '#,##0';
  return `${body};(${body})`;
}

function isoToDate(iso: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (m === null) return null;
  return new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])));
}

/** Una celda de la hoja neutra → celda de Excel. El texto va siempre como texto (nunca como fórmula ni número). */
export function toExcelCell(cell: SheetCell, column: SheetColumn, minorDigits: number): ExcelCell | null {
  if (cell === null) return null;
  switch (column.type) {
    case 'money':
      if (typeof cell !== 'number') return { value: String(cell), type: String };
      return { value: Number(Money.toDecimalString(cell, minorDigits)), type: Number, format: moneyFormat(minorDigits) };
    case 'integer':
      return typeof cell === 'number' ? { value: cell, type: Number, format: '0' } : { value: String(cell), type: String };
    case 'number':
      return typeof cell === 'number' ? { value: cell, type: Number } : { value: String(cell), type: String };
    case 'date': {
      const date = typeof cell === 'string' ? isoToDate(cell) : null;
      return date === null ? { value: String(cell), type: String } : { value: date, type: Date, format: 'yyyy-mm-dd', align: 'left' };
    }
    default:
      return { value: String(cell), type: String };
  }
}

/** Hojas neutras → hojas de `write-excel-file`: encabezado fijo en negrita, anchos por tipo y fórmulas en los totales. */
export function sheetsToExcel(sheets: readonly Sheet[]): ExcelSheet[] {
  return sheets.map((sheet) => {
    const digits = sheet.currency?.minorDigits ?? 2;
    const header: Array<ExcelCell | null> = sheet.columns.map((c) => ({ value: c.header, type: String, fontWeight: 'bold', align: c.type === 'money' ? 'right' : 'left' }));
    const cells = (row: readonly SheetCell[]) => row.map((cell, i) => toExcelCell(cell, sheet.columns[i] as SheetColumn, digits));
    const data = sheet.rows.map(cells);
    for (const line of sheet.footer ?? []) data.push(cells(line).map((cell) => (cell === null ? null : { ...cell, fontWeight: 'bold' })));
    for (const { row, column, formula } of sheet.formulas ?? []) {
      const line = data[row];
      const cell = line?.[column];
      if (line !== undefined && cell) line[column] = { ...cell, value: formula, type: 'Formula' };
    }
    return {
      sheet: sheet.name,
      data: [header, ...data],
      columns: sheet.columns.map((c) => ({ width: c.width ?? WIDTH[c.type] })),
      stickyRowsCount: 1,
    };
  });
}

/**
 * El escritor deja las fórmulas sin su resultado, y una vista previa (la del teléfono, la del correo) no calcula: saldrían
 * en blanco. Aquí se escribe al lado el número que ya sabemos; Excel lo recalcula al abrir.
 */
function withResults(sheets: readonly Sheet[]) {
  const transform = (xml: string, _options: unknown, { sheetIndex }: { sheetIndex: number }): string => {
    const sheet = sheets[sheetIndex];
    const formulas = [...(sheet?.formulas ?? [])].sort((a, b) => a.row - b.row || a.column - b.column);
    if (sheet === undefined || formulas.length === 0) return xml;
    let i = 0;
    return xml.replaceAll('</f>', () => {
      const { row, column } = formulas[i++] as { row: number; column: number };
      const value = (sheet.rows[row] ?? sheet.footer?.[row - sheet.rows.length])?.[column];
      const type = sheet.columns[column]?.type;
      if (typeof value !== 'number') return '</f>';
      return `</f><v>${type === 'money' ? Money.toDecimalString(value, sheet.currency?.minorDigits ?? 2) : value}</v>`;
    });
  };
  return { files: { transform: { 'xl/worksheets/sheet{id}.xml': { transform } } } };
}

type ExcelWriter = (sheets: ExcelSheet[], options: { features: Array<ReturnType<typeof withResults>> }) => { toBlob: () => Promise<Blob> };

/** Libro de Excel. `writer` es inyectable para las pruebas; en la app se carga `write-excel-file` al vuelo. */
export async function sheetsToXlsxBlob(sheets: readonly Sheet[], writer?: ExcelWriter): Promise<Blob> {
  const write: ExcelWriter =
    writer ?? ((await import('write-excel-file/browser')).default as unknown as ExcelWriter);
  return write(sheetsToExcel(sheets), { features: [withResults(sheets)] }).toBlob();
}

export const MIME = {
  csv: 'text/csv;charset=utf-8',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
} as const;

/**
 * `t` de la app para el exportador: las claves `export.*` no están en el diccionario (el núcleo trae su español
 * por defecto), así que se devuelven tal cual y `label()` cae en ese texto sin avisos de clave inexistente.
 */
export function exportTranslate(t: Translate): Translate {
  return (key, params) => (key.startsWith('export.') ? key : t(key, params));
}
