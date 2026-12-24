// Filtros y vistas guardadas, panel → movimientos y Resumen por categoría: las cifras cuadran entre pantallas.
import type { Page } from '@playwright/test';
import { expect, go, minorOf, test } from './fixtures';
import { chooseItem, titleMenu } from './helpers';

/** Todas las cifras visibles de un texto, en orden. */
function amounts(text: string): number[] {
  return [...text.replace(/\s/g, '').matchAll(/[−-]?RD\$[\d,]+\.\d{2}/g)].map((m) => minorOf(m[0]));
}

/** La primera cifra de un renglón: en las listas del Resumen van sin el símbolo. */
const figure = (text: string) => minorOf(/[\d,]+\.\d{2}/.exec(text.replace(/\s/g, ''))?.[0] ?? '0.00');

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

test('filtro y vista guardada', async ({ page, colmado, mobile }) => {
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
  const title = (name: string) => titleMenu(page, mobile).getByRole('button', { name, exact: true });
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

test('el Resumen se abre por dentro hasta los movimientos, y se vuelve', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/resumen`);
  const main = page.getByRole('main');
  // Un negocio empieza por lo que quedó; tocar la otra cifra la pone delante.
  await expect(main.getByRole('heading', { name: /^Quedó/ })).toBeVisible();
  await main.getByRole('group', { name: 'Ver en su lugar' }).getByRole('button', { name: /^Salió/ }).click();
  await expect(main.getByRole('heading', { name: /^Salió/ })).toBeVisible();
  const row = main.getByRole('list', { name: 'En qué' }).getByRole('button', { name: /^Compra de mercancía/ });
  await expect(row).toBeVisible();
  const value = figure(await row.innerText());
  expect(value).toBeGreaterThan(0);
  await row.click();
  // Dentro, la cifra es la del renglón, y ahora va por quién.
  await expect(main.getByRole('heading', { name: 'Compra de mercancía' })).toBeVisible();
  await expect(main.getByRole('combobox', { name: 'Repartir por' })).toContainText('Cliente o proveedor');
  await expect(main.locator('.ins-figure__value')).toContainText(new Intl.NumberFormat('es-DO').format(Math.trunc(value / 100)));
  await main.getByRole('list', { name: 'En qué' }).getByRole('button').first().click();
  // Al fondo, los movimientos: se abren sin salir de ahí.
  await expect(main.getByRole('list', { name: 'Movimientos' }).getByRole('listitem').first()).toBeVisible();
  await main.getByRole('navigation', { name: 'Dónde estás' }).getByRole('button', { name: 'Salió' }).click();
  await expect(row).toBeVisible();
  await page.goBack();
  await expect(main.getByRole('list', { name: 'Movimientos' })).toBeVisible();
});

test('la tabla del Resumen, a un toque: cada fila abre los movimientos que suman eso', async ({ page, colmado, isMobile }) => {
  await go(page, `/e/${colmado}/resumen?medida=salidas`);
  const main = page.getByRole('main');
  // En el teléfono va en el ⋯.
  if (isMobile) {
    await page.getByRole('button', { name: 'Más acciones del resumen' }).click();
    await chooseItem(page, 'Ver la tabla');
  } else await page.getByRole('button', { name: 'Ver la tabla' }).click();
  await expect(page).toHaveURL(/vista=tabla/);
  const table = main.getByRole('table', { name: 'Tabla del resumen' });
  const row = table.getByRole('row').filter({ hasText: 'Compra de mercancía' });
  const value = figure(await row.innerText());
  await row.getByRole('link').click();
  await expect(page).toHaveURL(/\/movimientos\?/);
  expect((await filterTotals(page)).outMinor).toBe(value);
});

test('una vista guardada se abre desde el Resumen y se cierra', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/resumen`);
  const main = page.getByRole('main');
  await main.getByRole('region', { name: 'Guardadas' }).getByRole('link', { name: /Gastos por categoría/ }).click();
  await expect(main.getByRole('heading', { name: /^Salió/ })).toBeVisible();
  await main.getByRole('button', { name: 'Cerrar Gastos por categoría' }).click();
  await expect(main.getByRole('heading', { name: /^Quedó/ })).toBeVisible();
});
