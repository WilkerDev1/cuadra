import { describe, expect, it } from 'vitest';
import { COL_AMOUNT, COL_DATE, COL_DESCRIPTION } from './grid';
import { COL_ACCOUNT, COL_KIND, type ListField, type SheetRow } from './sheet';
import { isTable, pasteTable } from './table';

const field = (id: string, label: string) => ({ id, label, type: 'list', active: true, options: [] }) as unknown as ListField;
let n = 0;
const ctx = { fields: [field('cat', 'Categoría'), field('per', 'Persona')], locale: 'es-DO', minorDigits: 2, kind: 'expense' as const, money: (m: number) => (m / 100).toLocaleString('en-US', { minimumFractionDigits: 2 }), makeId: () => `n${(n += 1)}` };
const cells = (rows: readonly SheetRow[]) => rows.map((r) => r.cells);

describe('pegar una tabla', () => {
  it('es una tabla si trae tabuladores', () => {
    expect(isTable('Hielo\t350')).toBe(true);
    expect(isTable('hielo 350\npan 100')).toBe(false);
  });
  it('con cabecera, cada columna va a su sitio aunque vengan en otro orden; lo que no se conoce se deja', () => {
    const rows = pasteTable([], 'Monto\tConcepto\tSaldo\tCategoría\tFecha\n350\tHielo\t9,000\tSuministros\t23/12/2026', null, ctx)!;
    expect(cells(rows)).toEqual([{ [COL_KIND]: 'expense', [COL_AMOUNT]: '350.00', [COL_DESCRIPTION]: 'Hielo', cat: 'Suministros', [COL_DATE]: '23/12/2026' }]);
  });
  it('con una columna para lo que entra y otra para lo que sale, el tipo sale de cuál lleva el monto', () => {
    const rows = pasteTable([], 'Fecha\tDetalle\tEntrada\tSalida\n23/12\tVentas\tRD$ 8,450.00\t\n23/12\tHielo\t0.00\t350', null, ctx)!;
    expect(rows.map((r) => [r.cells[COL_KIND], r.cells[COL_AMOUNT]])).toEqual([['income', '8,450.00'], ['expense', '350.00']]);
  });
  it('con una sola columna de montos, si alguno es negativo el signo dice qué sale', () => {
    const rows = pasteTable([], 'Concepto\tMonto\nVentas\t8450\nHielo\t-350\nPan\t(100)', null, ctx)!;
    expect(rows.map((r) => [r.cells[COL_KIND], r.cells[COL_AMOUNT]])).toEqual([['income', '8,450.00'], ['expense', '350.00'], ['expense', '100.00']]);
  });
  it('sin negativos son todas del tipo elegido, salvo que una columna lo diga', () => {
    expect(pasteTable([], 'Concepto\tMonto\nPan\t100', null, ctx)![0]!.cells[COL_KIND]).toBe('expense');
    expect(pasteTable([], 'Concepto\tTipo\tMonto\nVentas\tIngreso\t100\nDepósito\tTransferencia\t50', null, ctx)!.map((r) => r.cells[COL_KIND])).toEqual(['income', 'transfer']);
  });
  it('las filas nuevas van tras lo escrito; la fila en blanco del final no queda en medio', () => {
    const before: SheetRow[] = [{ id: 'a', cells: { [COL_DESCRIPTION]: 'Hielo', [COL_AMOUNT]: '350' } }, { id: 'b', cells: { [COL_KIND]: 'expense' } }];
    expect(pasteTable(before, 'Concepto\tMonto\nPan\t100', null, ctx)!.map((r) => r.cells[COL_DESCRIPTION])).toEqual(['Hielo', 'Pan']);
  });
  it('sin cabecera entra desde la celda donde se pega, por posición, y baja por las filas que ya hay', () => {
    const before: SheetRow[] = [{ id: 'a', cells: { [COL_DESCRIPTION]: 'Hielo' } }, { id: 'b', cells: { [COL_DESCRIPTION]: 'Pan' }, usual: ['cat'], ask: true }];
    const rows = pasteTable(before, '350\n100\n25', { row: 'a', columns: ['out'] }, ctx)!;
    expect(cells(rows)).toEqual([
      { [COL_DESCRIPTION]: 'Hielo', [COL_KIND]: 'expense', [COL_AMOUNT]: '350.00' },
      { [COL_DESCRIPTION]: 'Pan', [COL_KIND]: 'expense', [COL_AMOUNT]: '100.00' },
      { [COL_KIND]: 'expense', [COL_AMOUNT]: '25.00' },
    ]);
    // Lo que se pega lo dice la persona: ya no es una propuesta.
    expect(rows[1]!.ask).toBeUndefined();
    expect(pasteTable([], 'Hielo\t350', { row: 'x', columns: [COL_DESCRIPTION, COL_ACCOUNT, 'in'] }, ctx)![0]!.cells).toMatchObject({ [COL_DESCRIPTION]: 'Hielo', [COL_ACCOUNT]: '350' });
  });
  it('sin cabecera ni celda no se adivina', () => {
    expect(pasteTable([], 'Hielo\t350', null, ctx)).toBeNull();
  });
  it('un monto que no se entiende se queda como vino, para corregirlo a la vista', () => {
    expect(pasteTable([], 'Concepto\tMonto\nPan\tcien', null, ctx)![0]!.cells[COL_AMOUNT]).toBe('cien');
  });
});
