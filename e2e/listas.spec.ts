// Las listas, como las oye un lector de pantalla: cada fila es un elemento de la suya, una vez, y nada más lo es.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';

/** Qué falla en las listas que hay pintadas. */
const wrong = (page: Page) =>
  page.evaluate(() => {
    const owner = (el: Element) => el.parentElement?.closest('[role], ul, ol, li');
    const isList = (el: Element | null | undefined) => el?.matches('[role="list"], ul:not([role]), ol:not([role])') === true;
    const item = '[role="listitem"], li:not([role])';
    const found: string[] = [];
    const say = (what: string, el: Element) => found.push(`${what}: ${el.className} «${el.textContent?.slice(0, 40)}»`);
    for (const el of document.querySelectorAll('.ui-row-swipe, .ui-list > .ui-listgroup')) {
      if (isList(owner(el)) && !el.matches(item)) say('fila sin anunciar', el);
    }
    for (const el of document.querySelectorAll('[role="listitem"]')) {
      const up = owner(el);
      if (up?.matches(item)) say('elemento dentro de otro sin lista en medio', el);
      else if (!isList(up)) say('elemento fuera de una lista', el);
      if (el.textContent?.trim() === '' && el.querySelector('input, button, a, img, svg') === null) say('elemento vacío', el);
    }
    return found;
  });

const ROUTES = ['', '/movimientos', '/cuentas', '/pendientes', '/por-venir', '/por-venir/fijos', '/personas', '/deudas', '/facturas', '/personas/sanes', '/libros?libro=diario', '/libros?libro=balanza', '/libros?libro=cuentas', '/ajustes'];

test('toda fila de una lista se anuncia como su elemento, sin repetirse ni quedar vacía', async ({ page, colmado }) => {
  // Son muchas pantallas en una sola prueba.
  test.slow();
  for (const route of ROUTES) {
    await go(page, `/e/${colmado}${route}`);
    const main = page.getByRole('main');
    await expect(main.locator('.ui-row-swipe, .ui-piece, .ui-starts, [role="list"], ul, table').filter({ visible: true }).first()).toBeVisible();
    expect(await wrong(page), route).toEqual([]);
  }
});

test('las filas que se deslizan, las de casilla y las de una lista larga se cuentan de una en una', async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'en ancho Movimientos es una tabla');
  await go(page, `/e/${colmado}/movimientos`);
  const rows = page.getByRole('main').locator('.ui-row-swipe[data-markable]');
  await expect(rows.first()).toBeVisible();
  // La lista es virtual: cada fila va en la envoltura que ya la anuncia.
  await expect(page.getByRole('main').getByRole('listitem').filter({ has: page.locator('.ui-row-swipe[data-markable]') })).toHaveCount(await rows.count());
  await go(page, `/e/${colmado}/cuentas`);
  await page.getByRole('main').locator('.ui-row__main, .ui-piece a').first().click();
  const moves = page.getByRole('main').locator('.ui-row-swipe').first();
  await expect(moves).toBeVisible();
  expect(await wrong(page)).toEqual([]);
});
