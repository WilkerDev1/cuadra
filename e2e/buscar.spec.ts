// Buscar: llegar a cualquier cosa del libro sin saber en qué pantalla está. Con teclado en el escritorio, con el pulgar en
// el teléfono, y sin que cerrar cambie de sitio.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';

const box = (page: Page) => page.getByRole('combobox', { name: 'Buscar' });
const option = (page: Page, name: string | RegExp) => page.getByRole('option', { name });
const marked = (page: Page) => page.locator('[role="option"][aria-selected="true"]');
const button = (page: Page) => page.getByRole('button', { name: /^Buscar/ }).filter({ visible: true }).first();
/** Lo que se ve de una fila: ni debajo de las fichas del pie, ni fuera de la pantalla. */
const inside = (page: Page) =>
  page.evaluate(() => {
    const list = document.querySelector('.search__list')!.getBoundingClientRect();
    const foot = document.querySelector('.search__kinds')?.getBoundingClientRect();
    return { side: document.querySelector('.search__in')!.scrollWidth - document.querySelector('.search__in')!.clientWidth, under: foot === undefined ? 0 : list.bottom - foot.top, out: (foot ?? list).bottom - window.innerHeight };
  });

test('una persona se reconoce por lo que debe y se abre; volver deja donde se estaba', async ({ page, colmado, mobile }) => {
  await button(page).click();
  await expect(box(page)).toBeFocused();
  await box(page).fill('carmen');
  await expect(page.getByRole('status').filter({ hasText: /resultado/ })).toBeAttached();
  const carmen = option(page, /^(DC\s*)?Doña Carmen/).first();
  await expect(carmen).toContainText('Te debe');
  await expect(carmen).toContainText('RD$');
  await expect(carmen.locator('mark')).toHaveText('Carmen');
  if (mobile) await carmen.click();
  else await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/personas\/[\w-]+$/);
  await expect(page.getByRole('heading', { name: 'Doña Carmen' }).first()).toBeVisible();
  await expect(box(page)).toBeHidden();
  await page.goBack();
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}$`));
  await expect(box(page)).toBeHidden();
});

test('sin escribir, lo último que se abrió y lo que más se mueve', async ({ page, colmado }) => {
  await button(page).click();
  await expect(page.getByRole('group', { name: 'Lo que más mueves' }).getByRole('option').first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'Lo último' })).toHaveCount(0);
  await box(page).fill('carmen');
  await option(page, /Doña Carmen/).first().click();
  // Queda apuntado lo que se llega a ver, no una dirección por la que se pasa.
  await expect(page.getByRole('heading', { name: 'Doña Carmen' }).first()).toBeVisible();
  await go(page, `/e/${colmado}`);
  await button(page).click();
  await expect(page.getByRole('group', { name: 'Lo último' }).getByRole('option')).toContainText('Doña Carmen');
});

test('nada encontrado no es un callejón: se quita lo que sobra o se anota', async ({ page, colmado: _ }) => {
  await button(page).click();
  await box(page).fill('zzz 200');
  await expect(page.getByText('Nada con «zzz 200»')).toBeVisible();
  await option(page, /sin «zzz»|cualquier monto/).click();
  await expect(box(page)).toHaveValue('200');
  await expect(box(page)).toBeFocused();
  await box(page).fill('zzz 200');
  await option(page, 'Anotar «zzz 200»').click();
  await expect(page).toHaveURL(/\/nuevo\?/);
  await expect(page.getByText('zzz').or(page.locator('textarea')).first()).toBeVisible();
});

test('quedarse con una clase, y volver a todas', async ({ page, colmado: _ }) => {
  await button(page).click();
  await box(page).fill('pan');
  const kinds = page.getByRole('group', { name: 'Qué buscar' });
  await kinds.getByRole('button', { name: /^Movimientos/ }).click();
  await expect(page.getByRole('group', { name: 'Personas' })).toHaveCount(0);
  expect(await page.getByRole('option').count()).toBeGreaterThan(10);
  await kinds.getByRole('button', { name: /Movimientos/ }).last().click();
  await expect(page.getByRole('group', { name: 'Personas' })).toBeVisible();
  await expect(box(page)).toHaveValue('pan');
});

test('«Ver los N» abre Movimientos con los mismos N', async ({ page, colmado: _ }) => {
  await button(page).click();
  await box(page).fill('pan');
  const all = option(page, /^Ver los \d+ en Movimientos$/);
  const total = /\d+/.exec(await all.innerText())![0];
  await all.click();
  await expect(page).toHaveURL(/\/movimientos\?/);
  await expect(page.getByRole('main').getByText(new RegExp(`(^|\\D)${total} movimientos`)).first()).toBeVisible();
});

test('lo de un módulo apagado no sale, y desde aquí mismo se apaga', async ({ page, colmado: _ }) => {
  await button(page).click();
  await box(page).fill('mis finanzas');
  await option(page, /Mis finanzas/).first().click();
  await expect(page.getByRole('heading', { level: 1, name: /Mis finanzas/ })).toBeAttached();
  await button(page).click();
  await box(page).fill('fondo para emergencias');
  await expect(option(page, /Fondo para emergencias/).first()).toContainText('RD$');
  await box(page).fill('quitar apartados');
  await option(page, /^Quitar Apartados/).click();
  await expect(box(page)).toBeHidden();
  await button(page).click();
  await box(page).fill('fondo para emergencias');
  await expect(page.getByText('Nada con «fondo para emergencias»').or(page.getByRole('option').first()).first()).toBeVisible();
  await expect(page.getByRole('group', { name: 'Apartados' })).toHaveCount(0);
  await expect(option(page, /^Fondo para emergencias/)).toHaveCount(0);
});

test('con teclado: abrir, recorrer, abrir lo marcado y cerrar', async ({ page, colmado: _, mobile }) => {
  test.skip(mobile);
  const from = page.getByRole('navigation', { name: 'Principal' }).getByRole('link', { name: 'Inicio' });
  await from.focus();
  await page.keyboard.press('/');
  await expect(box(page)).toBeFocused();
  await expect(marked(page)).toHaveCount(0);
  await box(page).fill('caja');
  await expect(marked(page)).toHaveCount(1);
  const first = await marked(page).getAttribute('id');
  await expect(box(page)).toHaveAttribute('aria-activedescendant', first!);
  await page.keyboard.press('ArrowDown');
  await expect(marked(page)).not.toHaveAttribute('id', first!);
  await page.keyboard.press('ArrowUp');
  await expect(marked(page)).toHaveAttribute('id', first!);
  // La última fila marcada se ve entera.
  await page.keyboard.press('ArrowUp');
  await expect(marked(page)).toBeInViewport({ ratio: 1 });
  await page.keyboard.press('Escape');
  await expect(box(page)).toBeHidden();
  await expect(from).toBeFocused();
  // Enter sin esperar a los resultados abre el primero de lo escrito, no lo que hubiera antes.
  await page.keyboard.press('Control+k');
  await page.keyboard.type('carmen');
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(/\/personas\/[\w-]+$/);
});

test('en el teléfono: Atrás cierra, y el teclado no tapa ninguna fila', async ({ page, colmado, mobile }) => {
  test.skip(!mobile);
  await button(page).click();
  await expect(page.getByRole('button', { name: 'Cerrar' })).toBeInViewport({ ratio: 1 });
  await page.goBack();
  await expect(box(page)).toBeHidden();
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}$`));
  await expect(button(page)).toBeFocused();

  // Con el teclado abierto queda poco más de media pantalla.
  await page.setViewportSize({ width: 390, height: 508 });
  await button(page).click();
  await box(page).fill('pan');
  await expect(option(page, /Panadería/).first()).toBeInViewport({ ratio: 1 });
  await expect(box(page)).toBeInViewport({ ratio: 1 });
  expect(await inside(page)).toMatchObject({ side: 0 });
  expect((await inside(page)).under).toBeLessThanOrEqual(0.5);
  expect((await inside(page)).out).toBeLessThanOrEqual(0.5);
});
