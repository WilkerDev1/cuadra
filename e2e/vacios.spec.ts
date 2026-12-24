// Las pantallas sin estrenar: se empieza tocando la propia pantalla, y lo primero se ve en grande.
import { expect, go, test, wsFromUrl } from './fixtures';
import type { Page } from '@playwright/test';
import { sheet } from './helpers';

/** Un libro personal recién abierto, con sus cuentas y nada más. */
async function fresh(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Mi dinero' }).click();
  await page.getByRole('button', { name: 'Saltar' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: '¿Cuánto tienes?' })).toBeVisible();
  return wsFromUrl(page);
}

test('un fijo: la pieza abre el formulario empezado, y al guardarlo queda en grande', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Qué pagas todos los meses?' })).toBeVisible();
  // Crear está en las piezas: la cabecera no lo repite.
  await expect(page.getByRole('button', { name: 'Nuevo fijo' })).toHaveCount(0);
  await main.getByRole('link', { name: 'Luz', exact: true }).click();
  const form = sheet(page, mobile, 'Nuevo fijo');
  await expect(form.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Luz');
  await form.getByRole('textbox', { name: 'Monto', exact: true }).fill('2300');
  await form.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(form).toBeHidden();
  const piece = main.getByRole('article').filter({ hasText: 'Luz' });
  await expect(piece).toContainText('2,300.00');
  // Lo que ya está no se vuelve a ofrecer.
  const more = main.getByRole('region', { name: '¿Qué más pagas?' });
  await expect(more.getByRole('link', { name: 'Agua', exact: true })).toBeVisible();
  await expect(more.getByRole('link', { name: 'Luz', exact: true })).toHaveCount(0);
});

test('Movimientos: lo escrito en la hoja va a anotarse, y vuelve a ella ya escrito', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/movimientos`);
  const main = page.getByRole('main');
  await main.getByRole('textbox', { name: 'Qué y cuánto, una cosa por renglón' }).fill('350 gasolina');
  await main.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/nuevo\?modo=texto&texto=350/);
});

test('un san: tocar el número lo deja puesto', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/ajustes/modulos`);
  const san = page.getByRole('switch', { name: /^San/ });
  await san.click();
  await expect(san).toBeChecked();
  await go(page, `/e/${ws}/personas/sanes`);
  await page.getByRole('main').getByRole('link', { name: 'Número 7', exact: true }).click();
  await expect(sheet(page, mobile, /san/i)).toBeVisible();
  await expect(page).toHaveURL(/numero=7/);
});

test('con los montos escondidos no se invita a escribir', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, '/seguridad');
  await page.getByRole('switch', { name: 'Esconder los montos' }).click();
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  await expect(main.getByText('Ningún fijo')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Luz', exact: true })).toHaveCount(0);
  await go(page, `/e/${ws}`);
  await expect(main.getByText('El libro está en blanco.')).toBeVisible();
  await expect(main.getByRole('button', { name: /¿Cuánto hay en/ })).toHaveCount(0);
});
