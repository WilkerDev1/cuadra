// Lo que cambia en una pantalla se ve en las demás sin recargar: cada consulta declara las tablas de las que sale
// (src/test/queryTables.test.ts lo comprueba todas; aquí, tres sitios donde se notaba).
import type { Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';

const filter = (f: object) => Buffer.from(JSON.stringify(f)).toString('base64url');
/** Un PNG de un punto. */
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhWpBMAAAAABJRU5ErkJggg==', 'base64');

const main = (page: Page) => page.getByRole('main');
/** La tarea abierta: hoja en el teléfono y panel de detalle en escritorio. */
const sheet = (page: Page) => page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));

/**
 * Cuántos movimientos deja ahora el filtro puesto; sin ninguno no hay totales, sino el aviso. Mira una vez, sin esperar:
 * la lista puede estar cambiando, y de eso se encarga quien pregunta con `expect.poll`.
 */
async function count(page: Page): Promise<number> {
  if (await main(page).getByText('Nada con estos filtros.').isVisible()) return 0;
  const shown = (await main(page).getByRole('region', { name: 'Totales del filtro' }).allInnerTexts()).join(' ');
  const n = /([\d,]+) movimientos?/.exec(shown)?.[1];
  return n === undefined ? Number.NaN : Number(n.replace(/,/g, ''));
}
async function atFirst(page: Page): Promise<number> {
  await expect.poll(() => count(page)).toBeGreaterThan(0);
  return count(page);
}

/** Marca la página: si algo la recarga, lo guardado en memoria se pierde y la prueba no diría nada. */
const mark = (page: Page) => page.evaluate(() => void Object.assign(window, { sinRecargar: true }));
const marked = (page: Page) => page.evaluate(() => 'sinRecargar' in window);

test('con «sin foto» puesto, el que recibe una foto sale de la lista', async ({ page, colmado, mobile }) => {
  const list = `/e/${colmado}/movimientos?periodo=all&f=${filter({ hasAttachment: false })}`;
  await go(page, list);
  const before = await atFirst(page);
  await mark(page);
  // La fila con categoría ya no empieza por «Entrada» o «Salida»: lo dice su cifra.
  const rows = mobile ? main(page).getByRole('listitem').getByRole('link', { name: /(entrada|salida) de /i }) : main(page).getByRole('table', { name: 'Movimientos' }).getByRole('link');
  await rows.first().click();
  await page.locator('input[data-receipt="file"]').first().setInputFiles({ name: 'recibo.png', mimeType: 'image/png', buffer: PNG });
  await expect(sheet(page).getByRole('button', { name: /recibo/ }).first()).toBeVisible();
  await page.goBack();
  await expect.poll(() => count(page)).toBe(before - 1);
  expect(await marked(page)).toBe(true);
});

test('«No me dieron» en Impuestos saca el movimiento de «sin comprobante»', async ({ page, colmado: _ }) => {
  await go(page, '/');
  await main(page).getByText('Estudio Creativo Brisa, SRL', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = wsFromUrl(page);
  const list = `/e/${ws}/movimientos?periodo=all&f=${filter({ receiptMissing: true })}`;
  await go(page, list);
  const before = await atFirst(page);
  await mark(page);
  await go(page, `/e/${ws}/impuestos/arreglar`);
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'No me dieron' }).click();
  await expect(page.getByRole('button', { name: 'Deshacer' }).last()).toBeVisible();
  await go(page, list);
  await expect.poll(() => count(page)).toBeLessThan(before);
  expect(await marked(page)).toBe(true);
});

test('al poner a las categorías su tipo de gasto, «sin comprobante» se vuelve a sumar', async ({ page, colmado }) => {
  const list = `/e/${colmado}/movimientos?periodo=all&f=${filter({ receiptMissing: true })}`;
  await go(page, list);
  // Sin nada fiscal todavía, no le falta comprobante a nadie.
  await expect.poll(() => count(page)).toBe(0);
  await mark(page);
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /Impuestos/ }).click();
  await go(page, `/e/${colmado}/ajustes/impuestos/tipos`);
  const use = main(page).getByRole('button', { name: 'Ponerlos' });
  await use.click();
  await expect(use).toHaveCount(0);
  await go(page, list);
  await expect.poll(() => count(page)).toBeGreaterThan(0);
  expect(await marked(page)).toBe(true);
});
