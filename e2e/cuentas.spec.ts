// Contar la caja: de la diferencia a cuadrar, la venta del día, llevarlo al banco y su ficha. Con cifras de verdad.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { balanceOf, quickExpense } from './helpers';

/** La caja del colmado con un pago anotado dos veces: por dónde se abre y lo que dice el libro. */
async function withRepeated(page: Page, ws: string, mobile: boolean): Promise<number> {
  const before = await balanceOf(page, ws, 'Caja');
  for (let i = 0; i < 2; i++) await quickExpense(page, ws, mobile, '1350', 'Pago del hielo E2E');
  await go(page, `/e/${ws}/cuentas`);
  await page.getByRole('main').getByRole('link', { name: /^Caja/ }).first().click();
  await expect(page.getByRole('heading', { level: 1, name: 'Caja' })).toBeVisible();
  return before - 270_000;
}
const typed = (minor: number) => (minor / 100).toFixed(2);
const shown = (minor: number) => (minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 });
const overflow = (page: Page) =>
  page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, ...[...document.querySelectorAll('main, .ui-sheet[open] .ui-sheet__body')].map((el) => el.scrollWidth - el.clientWidth)));

test('contar: lo repetido se encuentra, la caja cuadra y lo del día va al banco', async ({ page, colmado: ws, mobile }) => {
  const expectedMinor = await withRepeated(page, ws, mobile);
  const real = expectedMinor + 135_000;
  await page.getByRole('main').getByRole('button', { name: 'Contar', exact: true }).click();

  await expect(page.getByRole('textbox', { name: 'Billetes de 2,000, cantidad' })).toBeFocused();
  // Lo que dice el libro no se enseña antes de comparar.
  await expect(page.getByText('El libro dice')).toHaveCount(0);
  // Con el teclado: una pieza, Enter a la siguiente, flecha para sumar.
  await page.keyboard.type('3');
  await page.keyboard.press('Enter');
  await page.keyboard.press('ArrowUp');
  await expect(page.getByRole('textbox', { name: 'Billetes de 1,000, cantidad' })).toHaveValue('1');
  await expect(page.locator('.count-piece').first()).toContainText('6,000.00');
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('radio', { name: 'Solo el total' }).click();
  await page.getByRole('textbox', { name: 'Cuánto hay' }).fill(typed(real));
  await page.keyboard.press('Enter');
  await expect(page.getByText(/El libro dice/)).toContainText(shown(expectedMinor));
  await page.getByRole('radio', { name: 'No son ventas' }).click();
  await expect(page.getByText('Parece anotado dos veces').first()).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Anular', exact: true }).first().click();
  await expect(page.getByText('La caja cuadra')).toBeVisible();
  await page.getByRole('button', { name: 'Guardar' }).click();

  await page.getByRole('textbox', { name: 'Se queda en la caja' }).fill('5000');
  await page.getByRole('button', { name: `Llevar RD$${shown(real - 500_000)}` }).click();
  await expect(page).toHaveURL(/\/cuentas\/[^/]+$/);

  await page.getByRole('main').getByRole('link', { name: /^Conteo/ }).first().click();
  await expect(page).toHaveURL(/\/arqueos\//);
  await expect(page.getByRole('article')).toContainText(shown(real));
  await expect(page.getByRole('article')).toContainText('Cuadró');
  await page.goBack();
  await expect(page).toHaveURL(/\/cuentas\/[^/]+$/);
});

test('cerrar el día: lo que sobra es venta; al deshacer se anula y el conteo se queda', async ({ page, colmado: ws, mobile }) => {
  const expectedMinor = await withRepeated(page, ws, mobile);
  await page.getByRole('main').getByRole('button', { name: 'Contar', exact: true }).click();
  await page.getByRole('radio', { name: 'Solo el total' }).click();
  await page.getByRole('textbox', { name: 'Cuánto hay' }).fill(typed(expectedMinor + 500_000));
  await page.getByRole('button', { name: 'Comparar' }).click();
  await page.getByRole('radio', { name: 'Son ventas', exact: true }).click();
  await expect(page.getByText(/^Vendiste (hoy|desde el \d)/)).toBeVisible();
  await page.getByRole('button', { name: 'Anotar RD$5,000.00 en Ventas' }).click();
  const said = page.locator('.ui-toast').filter({ hasText: 'Día cerrado y venta anotada' });
  await expect(said).toBeVisible();

  // Lo anotado sube el saldo; al deshacerlo vuelve a lo de antes, y el conteo sigue ahí.
  const main = page.getByRole('main');
  await said.getByRole('button', { name: 'Deshacer' }).click();
  await page.getByRole('button', { name: 'Ahora no' }).click();
  await expect(main).toContainText(shown(expectedMinor));
  await main.getByRole('link', { name: /^Conteo/ }).first().click();
  await expect(page.getByRole('article')).toContainText('Venta del día');
  await expect(page.getByRole('article')).toContainText('Se anotó y se anuló');
});
