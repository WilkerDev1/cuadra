// Pendientes: lo que hay que decidir ahora, en Inicio y en su hoja. Posponer vuelve, anotar resuelve, y otro espacio está a un toque.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { chooseItem, sheet } from './helpers';

const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last();
// El nombre entero: en ancho, la tarjeta de Inicio («Pendientes, 4 cosas…») sigue al lado de la hoja.
const pending = (page: Page, mobile: boolean) => sheet(page, mobile, /^Pendientes$/);
const row = (within: ReturnType<typeof sheet>, name: RegExp) => within.getByRole('link', { name });

test('de Inicio a la hoja: posponer quita la fila y baja el número; deshacer la devuelve', async ({ page, colmado: ws, mobile }) => {
  // Con la coma: es la tarjeta, no la hoja que aún se está cerrando.
  const card = page.getByRole('region', { name: /^Pendientes,/ });
  await expect(card.getByRole('heading', { name: /^Pendientes, \d+ cosas? por atender$/ })).toBeVisible();
  const before = await card.getByRole('heading').innerText();
  await expect(card.getByRole('listitem').or(card.getByRole('link'))).not.toHaveCount(0);
  await card.getByRole('link', { name: /^Ver (el|los \d+) pendientes?$/ }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${ws}/pendientes$`));

  const list = pending(page, mobile);
  await expect(list.getByText('Atrasado', { exact: true })).toBeVisible();
  const debt = row(list, /^Cobrar a Julio/);
  await expect(debt).toBeVisible();
  await list.getByRole('button', { name: /^Más acciones de Cobrar a Julio/ }).click();
  await page.getByRole('menuitem', { name: 'Mañana' }).click();
  await expect(debt).toHaveCount(0);
  await expect(page.getByText(/^Pospuesto hasta mañana: Cobrar a Julio/).last()).toBeVisible();
  await undo(page).click();
  await expect(debt).toBeVisible();

  // Otro día, con el teclado.
  await list.getByRole('button', { name: /^Más acciones de Cobrar a Julio/ }).press('Enter');
  await page.getByRole('menuitem', { name: 'Elegir día' }).press('Enter');
  const days = page.getByRole('dialog', { name: '¿Qué día vuelve?' });
  await expect(days.getByRole('listitem').or(days.getByRole('button'))).not.toHaveCount(0);
  await days.locator('.ui-row__main').nth(3).press('Enter');
  await expect(debt).toHaveCount(0);

  await go(page, `/e/${ws}`);
  await expect(card.getByRole('heading')).not.toHaveText(before, { useInnerText: true });
  await expect(card.getByText(/Cobrar a Julio/)).toHaveCount(0);
  // Pospuesto no es «lo que viene»: lo atrasado no vuelve a salir por la tarjeta de al lado.
  const coming = page.getByRole('region', { name: 'Lo que viene' });
  await expect(coming.getByRole('listitem').or(coming.getByRole('link'))).not.toHaveCount(0);
  await expect(coming.getByText(/Julio, el del taller/)).toHaveCount(0);
});

test('lo del día se anota de una vez con los montos a la vista, y otro espacio se abre desde aquí', async ({ page, colmado: ws, mobile }) => {
  // Nombres y montos que la muestra no tiene: un gasto parecido ya anotado haría preguntar en vez de ofrecer «Pagado».
  for (const [name, amount] of [['Fumigación E2E', '317'], ['Toldo E2E', '1213']] as const) {
    await go(page, `/e/${ws}/por-venir/fijos/nuevo`);
    await page.getByRole('textbox', { name: 'Nombre' }).fill(name);
    await page.getByRole('textbox', { name: 'Monto', exact: true }).fill(amount);
    await page.keyboard.press('Enter');
    await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveCount(0);
  }
  await go(page, `/e/${ws}/pendientes`);
  const list = pending(page, mobile);
  // El nombre del enlace dice la cifra en palabras; a la vista están los dígitos.
  await expect(row(list, /^Fumigación E2E/)).toContainText('317.00');
  await expect(row(list, /^Toldo E2E/)).toContainText('1,213.00');
  await list.getByRole('button', { name: 'Registrar los 2' }).click();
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
  await expect(row(list, /^Haz un respaldo/)).toBeVisible();
  // Nada se corta ni se sale en la pantalla estrecha.
  expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0);
});
