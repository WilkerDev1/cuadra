// Pendientes: lo que hay que decidir ahora, en Inicio y en su pantalla. Posponer vuelve, anotar resuelve, y otro espacio está a un toque.
import type { Locator, Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { chooseItem } from './helpers';

const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last();
const pending = (page: Page) => page.getByRole('main');
const row = (within: Locator, name: RegExp) => within.getByRole('link', { name });

test('de Inicio a Pendientes: posponer quita la fila y baja el número; deshacer la devuelve', async ({ page, colmado: ws }) => {
  const card = page.getByRole('region', { name: /^Pendientes,/ });
  await expect(card.getByRole('heading', { name: /^Pendientes, \d+ cosas? por atender$/ })).toBeVisible();
  const before = await card.getByRole('heading').innerText();
  await expect(card.getByRole('listitem').or(card.getByRole('link'))).not.toHaveCount(0);
  await card.getByRole('link', { name: /^Ver (el|los \d+) pendientes?$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${ws}/pendientes$`));

  const list = pending(page);
  // Lo primero va solo, arriba, con su botón; el resto, por cuándo toca.
  const first = list.getByRole('region', { name: 'Lo primero' });
  await expect(first.getByRole('link', { name: /^Julio, el del taller/ })).toBeVisible();
  await expect(first).toContainText('3,400');
  await expect(first.getByRole('button', { name: /^Cobrar: Julio/ })).toBeVisible();
  await expect(list.getByText('Atrasado', { exact: true })).toBeVisible();
  const debt = row(list, /^Julio, el del taller/);
  await list.getByRole('button', { name: /^Más acciones de Julio/ }).click();
  await page.getByRole('menuitem', { name: 'Mañana' }).click();
  await expect(debt).toHaveCount(0);
  await expect(page.getByText(/^Pospuesto hasta mañana: Julio/).last()).toBeVisible();
  // La fila se fue: el foco sigue en la lista, no arriba del todo.
  await expect(list.locator(':focus')).toHaveCount(1);
  await undo(page).click();
  await expect(debt).toBeVisible();

  // Otro día, con el teclado.
  await list.getByRole('button', { name: /^Más acciones de Julio/ }).press('Enter');
  // El menú pone el foco en su primera opción al abrirse: antes de eso, el Enter caería en ella.
  await expect(page.getByRole('menuitem', { name: 'Mañana' })).toBeFocused();
  await page.getByRole('menuitem', { name: 'Elegir día' }).press('Enter');
  const days = page.getByRole('dialog', { name: '¿Qué día vuelve?' });
  await expect(days.getByRole('listitem').or(days.getByRole('button'))).not.toHaveCount(0);
  await days.locator('.ui-row__main').nth(3).press('Enter');
  await expect(debt).toHaveCount(0);
  await expect(list.locator(':focus')).toHaveCount(1);
  // Lo pospuesto se puede traer de vuelta sin esperar a su día.
  await list.getByText('Pospuestos').click();
  await expect(list.getByRole('button', { name: /^Traer ya: Julio/ })).toBeVisible();

  await go(page, `/e/${ws}`);
  await expect(card.getByRole('heading')).not.toHaveText(before, { useInnerText: true });
  await expect(card.getByText(/Julio, el del taller/)).toHaveCount(0);
  // Pospuesto no es «lo que viene»: lo atrasado no vuelve a salir por la tarjeta de al lado.
  const coming = page.getByRole('region', { name: 'Lo que viene' });
  await expect(coming.getByRole('listitem').or(coming.getByRole('link'))).not.toHaveCount(0);
  await expect(coming.getByText(/Julio, el del taller/)).toHaveCount(0);
});

test('lo del día se anota de una vez con los montos a la vista, y otro espacio se abre desde aquí', async ({ page, colmado: ws }) => {
  // Nombres y montos que la muestra no tiene: un gasto parecido ya anotado haría preguntar en vez de ofrecer «Pagado».
  for (const [name, amount] of [['Fumigación E2E', '317'], ['Toldo E2E', '1213']] as const) {
    await go(page, `/e/${ws}/por-venir/fijos/nuevo`);
    await page.getByRole('textbox', { name: 'Nombre' }).fill(name);
    await page.getByRole('textbox', { name: 'Monto', exact: true }).fill(amount);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveCount(0);
  }
  await go(page, `/e/${ws}/pendientes`);
  const list = pending(page);
  // El nombre del enlace dice la cifra en palabras; a la vista están los dígitos.
  await expect(row(list, /^Fumigación E2E/)).toContainText('317.00');
  await expect(row(list, /^Toldo E2E/)).toContainText('1,213.00');
  await list.getByRole('button', { name: 'Anotar los 2' }).click();
  await expect(row(list, /E2E/)).toHaveCount(0);
  await undo(page).click();
  await expect(row(list, /E2E/)).toHaveCount(2);
  await list.getByRole('button', { name: 'Pagado: Toldo E2E' }).click();
  await expect(row(list, /^Toldo E2E/)).toHaveCount(0);
  // Lo de hoy, pospuesto, tampoco vuelve por «Lo que viene».
  await list.getByRole('button', { name: /^Más acciones de Fumigación E2E/ }).click();
  await chooseItem(page, 'Mañana');
  await expect(row(list, /^Fumigación E2E/)).toHaveCount(0);
  await go(page, `/e/${ws}`);
  const coming = page.getByRole('region', { name: 'Lo que viene' });
  await expect(coming.getByRole('listitem').or(coming.getByRole('link'))).not.toHaveCount(0);
  await expect(coming.getByText(/E2E/)).toHaveCount(0);
  await go(page, `/e/${ws}/pendientes`);

  await list.getByRole('link', { name: /^Mis finanzas/ }).click();
  await expect(page).not.toHaveURL(new RegExp(ws));
  await expect(page).toHaveURL(/\/pendientes$/);
  await expect(row(list, /^Respaldo/)).toBeVisible();
  // Nada se corta ni se sale en la pantalla estrecha.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});

test('«Cobrar» abre el cobro con lo que falta ya puesto; al cobrarlo entero, deja de pedirse', async ({ page, colmado: ws }) => {
  await go(page, `/e/${ws}/pendientes`);
  const list = pending(page);
  await list.getByRole('button', { name: /^Cobrar: Julio/ }).click();
  await expect(page).toHaveURL(/\/personas\/cobrar\?deuda=/);
  const cobrar = { name: 'Cobrar', exact: true };
  const form = page.getByRole('dialog', cobrar).or(page.getByRole('region', cobrar));
  await expect(form).toContainText('RD$3,400');
  await form.getByRole('button', cobrar).click();
  await expect(page).toHaveURL(new RegExp(`/e/${ws}/pendientes$`));
  await expect(row(list, /^Julio, el del taller/)).toHaveCount(0);
});

test('por cobrar y por pagar suman lo que enseñan, y dejan solo lo suyo', async ({ page, colmado: ws }) => {
  await go(page, `/e/${ws}/pendientes`);
  const list = pending(page);
  await list.getByRole('link', { name: /^Estudio Creativo/ }).click();
  await expect(page).not.toHaveURL(new RegExp(ws));
  const collect = list.getByRole('button', { name: /^Por cobrar/ });
  await expect(collect).toContainText('101,778.00');
  await expect(list.getByText(/^606/)).toBeVisible();
  await collect.click();
  await expect(collect).toHaveAttribute('aria-pressed', 'true');
  await expect(list.getByText(/^606/)).toHaveCount(0);
  await expect(row(list, /^Cooperativa del Valle/)).toBeVisible();
  await expect(row(list, /^Boutique Brisa Marina/)).toBeVisible();
  await collect.click();
  await expect(list.getByText(/^606/)).toBeVisible();
});
