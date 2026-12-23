// Importar movimientos desde CSV y desde Excel: archivo → columnas → vista previa → importar como lote.
import type { Page } from '@playwright/test';
import { writeFile } from 'node:fs/promises';
import writeXlsxFile from 'write-excel-file/node';
import { expect, go, test } from './fixtures';
import { searchList } from './helpers';

/** Día `n` del mes pasado: lo normal al importar un extracto es que no sea del mes en curso. */
function lastMonth(n: number): string {
  // La fecha de hoy es la del navegador de las pruebas (zona fija en fixtures.ts), no la de la máquina.
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Santo_Domingo' }).format(new Date());
  const [year = 0, month = 0] = today.split('-').map(Number);
  return new Date(Date.UTC(year, month - 2, n)).toISOString().slice(0, 10);
}

const ROWS: Array<[string, string, number]> = [
  [lastMonth(2), 'Importado E2E: venta de cajas', 1250.5],
  [lastMonth(3), 'Importado E2E: pago de gas', -480],
  [lastMonth(4), 'Importado E2E: venta al por mayor', 3200],
];

async function importFile(page: Page, ws: string, mobile: boolean, file: string, tag: string) {
  await go(page, `/e/${ws}/importar`);
  const main = page.getByRole('main');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), main.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
  await expect(main.getByText(/3 filas/).first()).toBeVisible();
  await main.getByRole('button', { name: 'Siguiente' }).click();
  await expect(main.getByRole('heading', { name: 'Qué es cada columna' })).toBeVisible();
  await main.getByRole('button', { name: 'Siguiente' }).click();
  await expect(main.getByRole('heading', { name: 'Revisa antes de importar' })).toBeVisible();
  await expect(main.getByRole('table', { name: 'Vista previa de las filas del archivo' })).toContainText(`${tag}: pago de gas`);
  await main.getByRole('button', { name: 'Siguiente' }).click();
  await main.getByRole('button', { name: 'Importar 3 movimientos' }).click();
  await expect(main.getByRole('heading', { name: '3 movimientos anotados' })).toBeVisible({ timeout: 30_000 });
  // El enlace del final abre el lote con todo lo importado, sea del mes que sea.
  await main.getByRole('link', { name: 'Ver el lote' }).click();
  await expect(main.getByText(`${tag}: venta al por mayor`).first()).toBeVisible();
  // En Movimientos el mes en curso no los tiene: la pantalla lo dice y ofrece ver todas las fechas.
  await go(page, `/e/${ws}/movimientos`);
  await searchList(page, mobile, tag);
  await expect(main.getByText(/Hay 3 movimientos en otras/)).toBeVisible();
  await main.getByRole('button', { name: 'Ver todas las fechas' }).click();
  // Quedan en el libro, con su signo.
  const totals = page.getByRole('region', { name: 'Totales del filtro' });
  await expect(totals).toContainText('3 movimientos');
  await expect(totals).toContainText('4,450.50');
  await expect(totals).toContainText('480.00');
}

test('importar CSV', async ({ page, colmado, mobile }) => {
  const file = test.info().outputPath('movimientos.csv');
  const tag = 'CSV E2E';
  const csv = ['Fecha,Concepto,Monto', ...ROWS.map(([d, c, m]) => `${d},"${c.replace('Importado E2E', tag)}",${m.toFixed(2)}`)].join('\r\n');
  await writeFile(file, csv, 'utf8');
  await importFile(page, colmado, mobile, file, tag);
});

test('importar Excel (.xlsx)', async ({ page, colmado, mobile }) => {
  const file = test.info().outputPath('movimientos.xlsx');
  const tag = 'XLSX E2E';
  const data = [
    [{ value: 'Fecha' }, { value: 'Concepto' }, { value: 'Monto' }],
    ...ROWS.map(([d, c, m]) => [{ value: new Date(`${d}T12:00:00Z`), type: Date, format: 'yyyy-mm-dd' }, { value: c.replace('Importado E2E', tag) }, { value: m, type: Number }]),
  ];
  await writeXlsxFile(data as never, {}).toFile(file);
  await importFile(page, colmado, mobile, file, tag);
});
