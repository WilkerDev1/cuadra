// Libros: la cifra abre su mayor y el mayor su movimiento; un asiento que no cuadra no se guarda; la categoría cambia de cuenta.
import type { Page } from '@playwright/test';
import { expect, go, minorOf, test } from './fixtures';
import { chooseItem, searchAndChoose, sheet } from './helpers';

const books = (page: Page) => page.getByRole('main');

test('de la cifra al movimiento y de vuelta, con el mismo periodo', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/libros?periodo=last_month&comparar=no`);
  const main = books(page);
  await expect(main.getByRole('heading', { name: 'Resultados' })).toBeVisible();
  // En ancho es la tabla del contador; en el teléfono, una lista. La cifra es la misma.
  const row = mobile ? main.getByRole('list', { name: 'Resultados' }).getByRole('link', { name: /^Ventas/ }).first() : main.getByRole('row', { name: /Ventas/ }).first();
  const figure = mobile ? row : row.getByRole('cell').last();
  await expect(figure).toContainText(/\d\.\d{2}/);
  const sales = minorOf(await figure.innerText());
  expect(sales).toBeGreaterThan(0);

  await (mobile ? row : row.getByRole('link')).click();
  await expect(page).toHaveURL(/\/mayor\//);
  await expect(main.getByRole('button', { name: /Mes anterior/ })).toBeVisible();
  // El mayor dice arriba la misma cifra que se tocó, no lo que la cuenta arrastra desde siempre.
  const now = main.locator('.lb-now .ui-amount');
  await expect.poll(async () => minorOf(await now.innerText())).toBe(sales);

  const line = main.locator('a[href*="/movimientos/"]').first();
  await line.click();
  await expect(page).toHaveURL(/\/movimientos\/[^/?]+/);
  await page.goBack();
  await expect(now).toBeVisible();
  await page.goBack();
  await expect.poll(async () => minorOf(await figure.innerText())).toBe(sales);
});

test('asiento: dice cuánto falta, no se guarda descuadrado, se completa, se revierte y se anula', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/asientos/nuevo`);
  const form = sheet(page, mobile, 'Nuevo asiento');
  await form.getByRole('textbox', { name: 'Concepto' }).fill('Depreciación de la nevera');
  const balance = form.locator('#adj-balance');
  const pick = async (line: number, name: string) => {
    const box = form.getByRole('group', { name: `Línea ${line}` }).getByRole('combobox', { name: 'Cuenta' });
    await box.click();
    await box.fill(name);
    await form.getByRole('option', { name: new RegExp(name) }).first().click();
  };
  await pick(1, 'Alquiler');
  await pick(2, 'Capital inicial');
  await form.getByRole('group', { name: 'Línea 1' }).getByRole('textbox', { name: 'Debe' }).fill('1250.50');
  await expect(balance).toContainText('Faltan RD$1,250.50 en el haber');
  await form.getByRole('button', { name: 'Guardar asiento' }).click();
  await expect(page).toHaveURL(/asientos\/nuevo/);
  await form.getByRole('button', { name: 'Completar' }).click();
  await expect(balance).toContainText('Cuadra en RD$1,250.50');
  await form.getByRole('button', { name: 'Guardar asiento' }).click();

  const entry = sheet(page, mobile, 'Asiento de ajuste');
  await expect(entry.getByRole('heading', { name: 'Depreciación de la nevera' })).toBeVisible();
  await entry.getByRole('button', { name: 'Revertir' }).click();
  const reverse = sheet(page, mobile, 'Revertir asiento');
  await expect(reverse.locator('#adj-balance')).toContainText('Cuadra en RD$1,250.50');
  await expect(reverse.getByRole('group', { name: 'Línea 1' }).getByRole('textbox', { name: 'Haber' })).toHaveValue(/1,?250\.50/);
  await reverse.getByRole('button', { name: 'Guardar asiento' }).click();
  await expect(entry.getByRole('heading', { name: /Reverso del asiento/ })).toBeVisible();

  await entry.getByRole('button', { name: 'Más acciones' }).click();
  await chooseItem(page, 'Anular');
  const ask = page.getByRole('dialog', { name: /Anular el asiento/ });
  await ask.getByRole('textbox', { name: 'Motivo' }).fill('Prueba');
  await ask.getByRole('button', { name: 'Anular' }).click();
  await expect(entry.getByText('Anulado').first()).toBeVisible();
});

test('una categoría cambia de cuenta y se deshace; los libros siguen cuadrando', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/libros?libro=enlaces`);
  const main = books(page);
  const rent = main.getByRole('combobox', { name: /Alquiler/ }).first();
  const before = await rent.inputValue();
  await searchAndChoose(rent, 'Otros gastos');
  // Con su número: es lo elegido, no lo escrito.
  await expect(rent).toHaveValue(/^[\d.]+ Otros gastos/);
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(rent).toHaveValue(before);
  await go(page, `/e/${colmado}/libros?libro=balanza`);
  await expect(main.getByRole('region', { name: 'Balanza' }).getByText('Cuadra', { exact: true })).toBeVisible();
});

test('de un libro a otro por el mismo sitio, y del sello a la balanza', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/libros?periodo=last_month`);
  const main = books(page);
  await main.getByRole('radio', { name: /^Corregir/ }).click();
  await expect(main.getByRole('heading', { name: 'Por revisar' })).toBeVisible();
  await main.getByRole('link', { name: 'Catálogo de cuentas' }).click();
  await expect(main.getByRole('heading', { name: 'Catálogo de cuentas' })).toBeVisible();
  await main.getByRole('radio', { name: 'Entregar' }).click();
  await expect(main.getByRole('link', { name: /^Balance general/ })).toContainText(/\d\.\d{2}/);
  await main.getByRole('radio', { name: 'Mirar' }).click();
  // El periodo no se pierde por el camino.
  await expect(page).toHaveURL(/periodo=last_month/);
  await main.getByRole('link', { name: 'Cuadra', exact: true }).click();
  await expect(main.getByRole('heading', { name: 'Balanza' })).toBeVisible();
});
