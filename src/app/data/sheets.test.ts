import { afterEach, describe, expect, it } from 'vitest';
import Papa from 'papaparse';
import { reportToSheets, type Sheet } from '../../core';
import { ledgerFixture } from '../../core/services/ledger.fixture';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { fileStem } from './download';
import { moneyFormat, sheetsToCsv, sheetsToExcel, sheetsToXlsxBlob, toExcelCell } from './sheets';

let h: TestCuadra | undefined;
afterEach(async () => {
  await h?.driver.close();
  h = undefined;
});

async function buildDoc() {
  h = await createTestCuadra();
  const fx = ledgerFixture(h.driver, h.ids);
  const ws = await fx.workspace({ name: 'Colmado Ñandú', ownerName: 'Ana' });
  const caja = await fx.account(ws, 'Caja');
  await fx.opening(caja, 100000, '2026-06-01');
  await fx.income(caja, 123456, '2026-06-05', '=SUMA(A1:A9)');
  await fx.expense(caja, 7, '2026-06-06', '+15 de pan, "dulce"');
  await fx.expense(caja, 20000, '2026-06-07', '007');
  const { reports } = h.cuadra;
  return reports.build(ws, reports.preset('detailed', { from: '2026-06-01', to: '2026-06-30' }));
}

describe('CSV', () => {
  it('neutraliza fórmulas, escribe el dinero como decimal exacto y se vuelve a leer', async () => {
    const doc = await buildDoc();
    const csv = sheetsToCsv(reportToSheets(doc));
    expect(csv.startsWith('\uFEFF')).toBe(true);
    expect(csv).toContain("'=SUMA(A1:A9)");
    expect(csv).toContain("'+15 de pan");
    expect(csv).toContain('1234.56');
    expect(csv).toContain('0.07');
    expect(csv).not.toMatch(/,-?\d+\.\d{3,}/);
    const back = Papa.parse<string[]>(csv.slice(1), { skipEmptyLines: false }).data;
    // La hoja de movimientos conserva «007» como texto y las comillas del concepto.
    const flat = back.flat();
    expect(flat).toContain('007');
    expect(flat).toContain('\'+15 de pan, "dulce"');
  });

  it('con una sola hoja no antepone su nombre', () => {
    const sheet: Sheet = { name: 'X', columns: [{ key: 'a', header: 'A', type: 'text' }], rows: [['uno']] };
    expect(sheetsToCsv([sheet])).toBe('\uFEFFA\r\nuno');
  });
});

describe('Excel', () => {
  it('el texto va como texto y el dinero como número exacto con formato', async () => {
    const doc = await buildDoc();
    const sheets = sheetsToExcel(reportToSheets(doc));
    const movements = sheets.find((s) => s.sheet === 'Movimientos');
    expect(movements).toBeDefined();
    const header = movements?.data[0]?.map((c) => c?.value);
    const iDesc = header?.indexOf('Descripción') ?? -1;
    const iIn = header?.indexOf('Entrada') ?? -1;
    const rows = movements?.data.slice(1) ?? [];
    const dosCeroSiete = rows.find((r) => r[iDesc]?.value === '007');
    expect(dosCeroSiete?.[iDesc]).toMatchObject({ value: '007', type: String });
    const formula = rows.find((r) => r[iDesc]?.value === '=SUMA(A1:A9)');
    expect(formula?.[iDesc]?.type).toBe(String);
    expect(formula?.[iIn]).toMatchObject({ value: 1234.56, type: Number, format: moneyFormat(2) });
  });

  it('los siete centavos no se pierden ni se ensucian', () => {
    const cell = toExcelCell(7, { key: 'x', header: 'X', type: 'money' }, 2);
    expect(cell?.value).toBe(0.07);
    expect(toExcelCell(-150, { key: 'x', header: 'X', type: 'money' }, 2)?.value).toBe(-1.5);
    expect(toExcelCell(12345, { key: 'x', header: 'X', type: 'money' }, 0)?.value).toBe(12345);
  });

  it('las fechas salen como fecha de calendario sin correrse por la zona horaria', () => {
    const cell = toExcelCell('2026-06-05', { key: 'd', header: 'Fecha', type: 'date' }, 2);
    expect((cell?.value as Date).toISOString()).toBe('2026-06-05T00:00:00.000Z');
    expect(toExcelCell('no es fecha', { key: 'd', header: 'Fecha', type: 'date' }, 2)).toMatchObject({ type: String });
    expect(toExcelCell(null, { key: 'd', header: 'Fecha', type: 'date' }, 2)).toBeNull();
  });

  it('el formato de dinero lleva paréntesis en los negativos', () => {
    expect(moneyFormat(2)).toBe('#,##0.00;(#,##0.00)');
    expect(moneyFormat(0)).toBe('#,##0;(#,##0)');
  });

  it('genera un .xlsx de verdad (zip) con el escritor real', async () => {
    const doc = await buildDoc();
    const universal = (await import('write-excel-file/universal')).default;
    const blob = await sheetsToXlsxBlob(reportToSheets(doc), universal as never);
    const bytes = new Uint8Array(await blob.arrayBuffer());
    expect(String.fromCharCode(bytes[0] ?? 0, bytes[1] ?? 0)).toBe('PK');
    expect(bytes.length).toBeGreaterThan(1000);
  });

  it('los totales son fórmulas y llevan su resultado escrito, para quien no calcula', async () => {
    const doc = await buildDoc();
    const sheets = reportToSheets(doc);
    const universal = (await import('write-excel-file/universal')).default;
    const file = await sheetsToXlsxBlob(sheets, universal as never);
    if (process.env['CUADRA_XLSX']) (await import('node:fs')).writeFileSync(process.env['CUADRA_XLSX'], new Uint8Array(await file.arrayBuffer()));
    const { default: read } = await import('read-excel-file/universal');
    const back = Object.fromEntries((await read(file)).map(({ sheet, data }) => [sheet, data]));
    expect(back['Resumen']?.at(-1)).toEqual(['Saldo final', 2034.49]);
    expect(back['Cuentas']?.at(-1)).toEqual(['Total', 0, 1000, 1234.56, 200.07, 0, 0, 2034.49]);
    const movements = back['Movimientos'] ?? [];
    expect(movements[1]?.[0]).toBeInstanceOf(Date);
    // Lo que entró y salió, sin el saldo inicial: va en el renglón de debajo.
    expect(movements.slice(-2).map((r) => r.filter((v) => typeof v === 'number'))).toEqual([[1234.56, 200.07], [1000, 0]]);
    expect(sheetsToExcel(sheets).every((s) => s.stickyRowsCount === 1)).toBe(true);
  });
});

describe('nombre de archivo', () => {
  it('quita tildes, espacios y signos', () => {
    expect(fileStem('Informe resumido', 'Colmado Ñandú, SRL', 'noviembre 2026')).toBe('Informe-resumido-Colmado-Nandu-SRL-noviembre-2026');
    expect(fileStem('///')).toBe('informe');
  });
});

describe('una hoja suelta', () => {
  const sheet = {
    name: 'Movimientos',
    columns: [
      { key: 'description', header: 'Descripción', type: 'text' as const },
      { key: 'in', header: 'Entrada', type: 'money' as const },
      { key: 'seq', header: 'Nº', type: 'integer' as const },
    ],
    rows: [
      ['=SUMA(A1)', 185050, 7],
      ['Pan', null, 8],
    ],
    currency: { code: 'DOP', minorDigits: 2 as const, symbol: 'RD$' },
  };
  it('CSV con BOM, dinero decimal y protección de fórmulas', () => {
    const csv = sheetsToCsv([sheet]);
    expect(csv.startsWith('﻿')).toBe(true);
    expect(csv).toContain("'=SUMA(A1),1850.50,7");
  });
  it('XLSX con número y formato de moneda', () => {
    const data = sheetsToExcel([sheet])[0]?.data ?? [];
    expect(data[0]?.[0]).toMatchObject({ value: 'Descripción', fontWeight: 'bold', align: 'left' });
    expect(data[1]?.[1]).toEqual({ value: 1850.5, type: Number, format: '#,##0.00;(#,##0.00)' });
    expect(data[2]?.[1]).toBeNull();
    expect(moneyFormat(0)).toBe('#,##0;(#,##0)');
    expect(fileStem('Movimientos', 'Colmado La Esquina (Ejemplo)', '2026-11-27')).toBe('Movimientos-Colmado-La-Esquina-Ejemplo-2026-11-27');
  });
});
