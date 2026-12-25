// Abrir un Excel en el navegador, y lo que da un archivo del banco a quien concilia: el núcleo recibe ya las filas.
import { fileInvalid, pdfTables, sniffMime, toIsoDate, type IsoDate, type StatementSource } from '../../core';
import { readPdf } from './pdf';

type SheetData = readonly (readonly (string | number | boolean | Date | null)[])[];
export interface WorkbookSheet {
  sheet: string;
  data: SheetData;
}

export async function readWorkbook(file: File): Promise<WorkbookSheet[]> {
  try {
    const mod = await import('read-excel-file/browser');
    return (await mod.default(file)) as WorkbookSheet[];
  } catch (first) {
    // Sin Web Workers (WebView antiguo o política de seguridad): la versión universal lee en el hilo principal.
    try {
      const mod = await import('read-excel-file/universal');
      return (await mod.default(file)) as WorkbookSheet[];
    } catch {
      throw first;
    }
  }
}

/** Solo las hojas con algo escrito. */
export const filledSheets = (sheets: readonly WorkbookSheet[]): WorkbookSheet[] =>
  sheets.filter((s) => s.data.some((row) => row.some((c) => c !== null && c !== undefined && c !== '')));

/**
 * Un archivo del banco → lo que piden `reconciliation.preview` y `start`. Un Excel y un PDF se abren aquí (la primera hoja
 * con datos o la primera tabla, o la que se pida); lo demás va tal cual y el núcleo reconoce el formato. Un Excel roto
 * también va tal cual: el núcleo dice por qué no se puede leer. Un PDF que no se deja abrir lo dice aquí, y si pide
 * contraseña se vuelve a llamar con ella.
 */
export async function statementSource(file: File, sheet?: string, pdf: { password?: string; today?: IsoDate } = {}): Promise<{ source: StatementSource; sheets: string[] }> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const zip = bytes[0] === 0x50 && bytes[1] === 0x4b;
  if (zip) {
    try {
      const sheets = filledSheets(await readWorkbook(file));
      const chosen = sheets.find((s) => s.sheet === sheet) ?? sheets[0];
      return { source: { kind: 'rows', rows: chosen?.data ?? [] }, sheets: sheets.map((s) => s.sheet) };
    } catch {
      // cae abajo
    }
  }
  if (sniffMime(bytes.subarray(0, 1_024)) === 'application/pdf') {
    const tables = pdfTables(await readPdf(bytes, pdf.password), pdf.today ?? toIsoDate(new Date()));
    // Cada tabla se llama como su moneda; dos en la misma, con su número detrás.
    const names = tables.map((t, i) => [t.currency, tables.findIndex((x) => x.currency === t.currency) === i && t.currency !== null ? null : i + 1].filter((x) => x !== null).join(' '));
    const chosen = tables[Math.max(0, names.indexOf(sheet ?? ''))];
    if (chosen === undefined) throw fileInvalid('no_lines');
    return { source: { kind: 'rows', rows: chosen.rows, pages: chosen.pages }, sheets: names };
  }
  return { source: { kind: 'bytes', bytes }, sheets: [] };
}
