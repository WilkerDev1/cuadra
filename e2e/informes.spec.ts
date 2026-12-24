// Informe resumido → CSV y Excel: el contenido descargado coincide con lo que se ve en pantalla.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import readXlsxFile from 'read-excel-file/node';
import { expect, go, minorOf, test } from './fixtures';
import { chooseItem } from './helpers';

/** Exporta por el menú de «Otras formas de exportar». */
async function exportAs(page: Page, format: string) {
  await page.getByRole('button', { name: 'Otras formas de exportar' }).click();
  await chooseItem(page, format);
}

test('informe: descarga CSV y XLSX con el contenido correcto', async ({ page, colmado, isMobile }) => {
  await go(page, `/e/${colmado}/informes/resumido`);
  const report = page.getByRole('article', { name: /Informe resumido/ });
  // En el teléfono la hoja va en renglones: el nombre con su saldo final al lado.
  const cajaRow = isMobile
    ? report.getByRole('list', { name: 'Estado por cuenta' }).getByRole('listitem').filter({ hasText: /^Caja/ })
    : report.getByRole('table', { name: 'Estado por cuenta' }).getByRole('row').filter({ has: page.getByRole('cell', { name: 'Caja', exact: true }) });
  await expect(cajaRow).toContainText(/\d\.\d{2}/);
  const finalText = isMobile ? await cajaRow.locator('> span').nth(1).innerText() : (await cajaRow.getByRole('cell').allInnerTexts()).at(-1);
  const finalMinor = minorOf(finalText ?? '');
  const finalDecimal = (finalMinor / 100).toFixed(2);

  // CSV: BOM, cabeceras y el saldo final de Caja en decimal canónico.
  const [csvDownload] = await Promise.all([page.waitForEvent('download'), exportAs(page, 'CSV')]);
  expect(csvDownload.suggestedFilename()).toMatch(/\.csv$/);
  const csv = await readFile((await csvDownload.path()) ?? '', 'utf8');
  expect(csv.charCodeAt(0)).toBe(0xfeff);
  expect(csv).toContain('Saldo final');
  const cajaLine = csv.split(/\r?\n/).find((l) => l.startsWith('Caja,'));
  expect(cajaLine, 'fila de Caja en el CSV').toBeDefined();
  expect(cajaLine).toContain(finalDecimal);

  // Excel: la misma fila, con el saldo como número.
  const [xlsxDownload] = await Promise.all([page.waitForEvent('download'), exportAs(page, 'Excel')]);
  expect(xlsxDownload.suggestedFilename()).toMatch(/\.xlsx$/);
  const sheets = await readXlsxFile(await readFile((await xlsxDownload.path()) ?? ''));
  const rows = sheets.flatMap((s) => s.data);
  const caja = rows.find((r) => r[0] === 'Caja');
  expect(caja, 'fila de Caja en el Excel').toBeDefined();
  expect(caja).toContain(Number(finalDecimal));
});
