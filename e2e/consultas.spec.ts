// Filtros y vistas guardadas, panel → movimientos y Resumen por categoría: las cifras cuadran entre pantallas.
import type { Page } from '@playwright/test';
import { expect, go, minorOf, test } from './fixtures';
import { choose, chooseItem } from './helpers';

/** Todas las cifras visibles de un texto, en orden. */
function amounts(text: string): number[] {
  return [...text.replace(/\s/g, '').matchAll(/[−-]?RD\$[\d,]+\.\d{2}/g)].map((m) => minorOf(m[0]));
}

async function filterTotals(page: Page) {
  const region = page.getByRole('main').getByRole('region', { name: 'Lo que entró y salió' });
  await expect(region).toContainText('RD$');
  // Por su nombre: el neto va antes o después según el ancho.
  const text = (await region.innerText()).replace(/\s+/g, ' ');
  const after = (name: string) => amounts(text.slice(text.indexOf(name)))[0] ?? 0;
  const [inMinor, outMinor] = [after('Entró'), after('Salió')];
  const count = /(\d[\d,]*) movimientos?/.exec(text)?.[1] ?? '';
  return { inMinor: Math.abs(inMinor), outMinor: Math.abs(outMinor), count };
}

test('filtro y vista guardada', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const all = await filterTotals(page);
  await page.getByRole('button', { name: 'Filtros', exact: true }).click();
  const sheet = page.getByRole('dialog', { name: 'Filtros' });
  await sheet.getByRole('group', { name: 'Tipo' }).getByRole('button', { name: 'Salida', exact: true }).click();
  await sheet.getByRole('group', { name: 'Categoría' }).getByRole('button', { name: 'Electricidad', exact: true }).click();
  await sheet.getByRole('button', { name: /^Ver [\d,]+ movimientos?$/ }).click();
  await expect(sheet).toBeHidden();
  await expect(page).toHaveURL(/[?&]f=/);
  const filtered = await filterTotals(page);
  expect(filtered.inMinor).toBe(0);
  expect(filtered.outMinor).toBeGreaterThan(0);
  expect(filtered.outMinor).toBeLessThan(all.outMinor);

  await page.getByRole('button', { name: 'Guardar vista' }).click();
  const save = page.getByRole('dialog', { name: 'Guardar estos filtros como vista' });
  await save.getByRole('textbox', { name: 'Nombre' }).fill('Luz E2E');
  await save.getByRole('button', { name: /^Guardar/ }).click();
  await expect(save).toBeHidden();

  // Las vistas están en el título, que lleva el nombre de la puesta.
  const title = (name: string) => page.getByRole('main').getByRole('heading', { level: 1 }).getByRole('button', { name, exact: true });
  await title('Luz E2E').click();
  await chooseItem(page, 'Todos los movimientos');
  await expect.poll(async () => (await filterTotals(page)).outMinor).toBe(all.outMinor);
  await title('Movimientos').click();
  await chooseItem(page, 'Luz E2E');
  await expect.poll(async () => (await filterTotals(page)).outMinor).toBe(filtered.outMinor);
  // La vista sobrevive a recargar la página.
  await page.reload();
  await expect(title('Luz E2E')).toBeVisible();
});

test.describe('panel de escritorio', () => {
  test.skip(({ isMobile }) => isMobile, 'el panel con gráfica de flujo es de escritorio');

test('panel: un mes de la gráfica abre sus movimientos con el mismo total', async ({ page, colmado }) => {
  expect(colmado).not.toBe(''); // el fixture deja la página en el Inicio del colmado
  await page.getByRole('radiogroup', { name: 'Periodo' }).getByRole('radio', { name: '12 meses' }).click();
  // El título lleva el periodo, que cambia de forma según la fecha («2026» o «ene 2026 – dic 2026»): no se mira.
  const chart = page.getByRole('img', { name: /^Entradas y salidas de .*por mes/ });
  await expect(chart).toBeVisible();
  // La tabla equivalente da la cifra que la persona ve; el penúltimo mes está completo en el ejemplo.
  await page.getByText('Ver como tabla', { exact: true }).click();
  const table = page.getByRole('table', { name: /^Entradas y salidas/ });
  const rows = table.getByRole('row').filter({ has: page.getByRole('link') });
  await expect(rows).toHaveCount(12);
  const row = rows.nth(10);
  const [inMinor = 0, outMinor = 0] = (await row.getByRole('cell').allInnerTexts()).flatMap(amounts).map(Math.abs);
  expect(inMinor).toBeGreaterThan(0);
  // Teclado: Fin lleva al mes en curso; una flecha atrás, al anterior; Intro lo abre.
  await chart.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/movimientos\?/);
  const totals = await filterTotals(page);
  expect(totals.inMinor).toBe(inMinor);
  expect(totals.outMinor).toBe(outMinor);
});
});

test('resumen por categoría y su detalle', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/resumen`);
  const main = page.getByRole('main');
  if (mobile) await main.getByRole('button', { name: 'Editar resumen' }).click();
  const controls = mobile ? page.getByRole('dialog', { name: 'Editar resumen' }) : main;
  // Con varias pruebas en paralelo la pantalla puede tardar en atar sus controles: se repite hasta que la URL
  // recoge la agrupación.
  await expect(async () => {
    await choose(controls.getByRole('combobox', { name: 'Agrupar por' }), 'Categoría');
    await expect(page).toHaveURL(/[?&]por=(?!mes)/, { timeout: 2_000 });
  }).toPass({ timeout: 20_000 });
  await controls.getByRole('radiogroup', { name: 'Medida' }).getByText('Salidas', { exact: true }).click();
  if (mobile) await controls.getByRole('button', { name: 'Listo' }).click();
  await expect(page).toHaveURL(/medida=salidas/);
  const link = main.getByRole('link', { name: /^Compra de mercancía: / }).first();
  await expect(link).toBeVisible();
  const label = (await link.getAttribute('aria-label')) ?? (await link.innerText());
  const [value = 0] = amounts(label).map(Math.abs);
  expect(value).toBeGreaterThan(0);
  await link.click();
  await expect(page).toHaveURL(/\/movimientos\?/);
  const totals = await filterTotals(page);
  expect(totals.outMinor).toBe(value);
});
