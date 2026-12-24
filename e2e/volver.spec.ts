// El recorrido de vuelta: cada ficha vuelve a su propia página, con el mismo filtro, el mismo desplazamiento y la misma
// fila. ‹ y Atrás bajan un paso; × cierra la ficha entera.
import type { Locator, Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { chooseItem, sheet } from './helpers';

const h1 = (page: Page, name: string | RegExp) => page.getByRole('main').getByRole('heading', { level: 1, name });
const rows = (page: Page) => page.getByRole('main').locator('a.lg-t__link, .ui-row__main').filter({ visible: true });
/** La ficha se llama como lo que es. */
const detail = (page: Page, mobile: boolean) => sheet(page, mobile, /^(Entrada|Salida|Transferencia)$/);
/** Movimientos ya pintada: mientras llega su código se ven las filas de Inicio, y se pulsaría una de ellas. */
const open = async (page: Page, path: string) => {
  await go(page, path);
  await expect(h1(page, 'Movimientos')).toBeAttached();
};
const duplicate = async (page: Page, mobile: boolean) => {
  await detail(page, mobile).getByRole('button', { name: 'Más acciones' }).click();
  await chooseItem(page, 'Duplicar');
};

test('Movimientos, ficha, cuenta y Atrás: detrás de la ficha está Movimientos', async ({ page, colmado, mobile }) => {
  await open(page, `/e/${colmado}/movimientos?q=venta`);
  await rows(page).first().click();
  await expect(detail(page, mobile)).toBeVisible();
  await detail(page, mobile).getByRole('link').filter({ hasText: /Caja|Banco|Efectivo/ }).first().click();
  await expect(page).toHaveURL(/\/cuentas\/[\w-]+$/);
  await page.goBack();
  await expect(detail(page, mobile)).toBeVisible();
  await expect(h1(page, 'Movimientos')).toBeAttached();
  await detail(page, mobile).getByRole('button', { name: 'Cerrar' }).click();
  await expect(page).toHaveURL(/\/movimientos\?q=venta$/);
  await expect(detail(page, mobile)).toBeHidden();
});

/**
 * Baja por la lista, abre una fila de en medio, va a su cuenta y vuelve: la misma fila, con el foco y a la vista.
 * `nameOf` lee el concepto de una fila. Devuelve el concepto.
 */
async function leaveAndReturn(page: Page, mobile: boolean, list: Locator, nameOf: (row: Locator) => Promise<string>): Promise<string> {
  await expect(list.first()).toBeVisible();
  // Insiste: con la lista recién pintada, el primer giro puede dar todavía en el esqueleto, que no tiene a dónde bajar.
  await expect(async () => {
    await page.mouse.wheel(0, 2400);
    await expect.poll(() => page.evaluate(() => window.scrollY), { timeout: 1_000 }).toBeGreaterThan(1500);
  }).toPass();
  // Una fila de en medio, que solo existe porque la lista está desplazada.
  const at = Math.floor((await list.count()) / 2);
  const row = list.nth(at);
  const name = await nameOf(row);
  await row.click();
  await expect(page).toHaveURL(/\/movimientos\/[\w-]+$/);
  // `dispatchEvent`: el clic de Playwright puede desplazar la lista de detrás antes de salir, y aquí se mide su sitio.
  const account = detail(page, mobile).getByRole('link').filter({ hasText: /Caja|Banco|Efectivo/ }).first();
  await expect(account).toBeVisible();
  const top = await page.evaluate(() => window.scrollY);
  await account.dispatchEvent('click', { button: 0 });
  await expect(page).toHaveURL(/\/cuentas\/[\w-]+$/);
  await expect(h1(page, /Caja|Banco|Efectivo/)).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeLessThan(200);
  await page.goBack();
  await page.goBack();
  await expect(page).toHaveURL(/\/movimientos$/);
  // El sitio es la fila, no el número: con la ficha al lado las filas miden otra cosa y el desplazamiento cambia.
  await expect.poll(() => page.evaluate(() => document.activeElement?.textContent ?? '')).toContain(name);
  await expect(page.locator(':focus')).toBeInViewport();
  expect(await page.evaluate(() => window.scrollY)).toBeGreaterThan(top / 2);
  return name;
}

test('volver de otra pantalla deja la lista donde estaba y el foco en su fila', async ({ page, colmado, mobile }) => {
  await open(page, `/e/${colmado}/movimientos`);
  // El concepto, no la primera línea de la fila: la cifra va antes.
  await leaveAndReturn(page, mobile, rows(page), (row) => row.locator('.ui-row__title').innerText());
});

test('en la tabla, volver de otra pantalla deja la misma fila y su foco', async ({ page, colmado, mobile }) => {
  test.skip(mobile, 'la tabla es de pantalla ancha');
  await open(page, `/e/${colmado}/movimientos`);
  await page.getByRole('main').getByRole('button', { name: 'Ver en tabla' }).click();
  const table = page.getByRole('main').getByRole('table', { name: 'Movimientos' });
  const name = await leaveAndReturn(page, mobile, table.locator('a.lg-t__link'), (row) => row.innerText());
  // Sigue siendo la tabla, y el foco está en el enlace de esa fila, no en algo que la contenga.
  await expect(table.locator('a.lg-t__link:focus')).toHaveText(name);
});

test('de ficha en ficha: ‹ baja una y × las cierra todas', async ({ page, colmado, mobile }) => {
  await open(page, `/e/${colmado}/movimientos`);
  // Una venta: según el día, lo primero del ejemplo es una transferencia, y su menú es otro.
  await rows(page).filter({ hasText: /Ventas? de/ }).first().click();
  await expect(detail(page, mobile)).toBeVisible();
  await expect(detail(page, mobile).getByRole('button', { name: 'Atrás' })).toBeHidden();
  const first = page.url();
  await duplicate(page, mobile);
  const entry = sheet(page, mobile, /^(Nuevo|Duplicar)/);
  await expect(entry).toBeVisible();
  await entry.getByRole('button', { name: 'Atrás' }).click();
  await expect(page).toHaveURL(first);
  await expect(detail(page, mobile)).toBeVisible();
  await duplicate(page, mobile);
  await entry.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page).toHaveURL(/\/movimientos$/);
  await expect(page.getByRole('dialog').filter({ visible: true })).toHaveCount(0);
});

test('recargar y el enlace directo ponen detrás la lista que toca', async ({ page, colmado, mobile }) => {
  await open(page, `/e/${colmado}/movimientos?q=venta`);
  await rows(page).first().click();
  await expect(detail(page, mobile)).toBeVisible();
  await page.reload();
  await expect(detail(page, mobile)).toBeVisible();
  await expect(h1(page, 'Movimientos')).toBeAttached();
  const url = page.url();
  await detail(page, mobile).getByRole('button', { name: 'Cerrar' }).click();
  await expect(page).toHaveURL(/\?q=venta$/);

  await page.goto('about:blank');
  await page.goto(url);
  await expect(detail(page, mobile)).toBeVisible();
  await expect(h1(page, 'Movimientos')).toBeAttached();
  await detail(page, mobile).getByRole('button', { name: 'Cerrar' }).click();
  await expect(page).toHaveURL(/\/movimientos$/);
});
