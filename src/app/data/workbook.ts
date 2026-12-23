// Abrir un Excel en el navegador. Lo usan importar (features/import) y conciliar: el núcleo recibe ya las filas.
import type { StatementSource } from '../../core';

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
 * Un archivo del banco → lo que piden `reconciliation.preview` y `start`. Un Excel se abre aquí (la primera hoja con
 * datos, o la que se pida); lo demás va tal cual y el núcleo reconoce el formato. Un Excel roto también va tal cual: el
 * núcleo dice por qué no se puede leer.
 */
export async function statementSource(file: File, sheet?: string): Promise<{ source: StatementSource; sheets: string[] }> {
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
  return { source: { kind: 'bytes', bytes }, sheets: [] };
}
