// Captura por texto: una frase rellena el formulario, varias filas caen en «Anotar varios», y lo compartido desde
// otra app llega aunque haya que desbloquear. Los textos son ejemplos inventados.
import type { Locator, Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';
import { balanceOf, chooseItem, concept, enablePassword, expectBalance, PASSWORD, sheet } from './helpers';

/** Pegar de verdad: el navegador dispara `paste` y luego `input`. */
async function paste(page: Page, field: Locator, text: string): Promise<void> {
  await field.focus();
  await page.evaluate((t) => navigator.clipboard.writeText(t), text);
  await page.keyboard.press('ControlOrMeta+V');
}

test.beforeEach(async ({ context }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
});

test('una frase rellena el formulario y no guarda sola', async ({ page, colmado, mobile }) => {
  const before = await balanceOf(page, colmado, 'Banco');
  await go(page, `/e/${colmado}/nuevo?modo=texto`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  const field = form.getByRole('textbox', { name: 'Escribe o pega' });
  await expect(field).toBeFocused();
  await field.fill('pagué 1,500 de luz ayer con Banco');
  await field.press('Enter');
  const echo = form.getByRole('group', { name: 'Lo que entendimos' });
  await expect(echo).toBeFocused();
  if (!mobile) await expect(echo.getByRole('button', { name: /^1,500: Monto/ })).toBeVisible();
  await expect(form.getByRole('radio', { name: 'Salida' })).toBeChecked();
  await expect(concept(form)).toHaveValue(/luz/i);

  if (mobile) {
    // En el teléfono cada dato queda en su hueco, sin repetir la frase.
    await expect(form.getByRole('status').filter({ hasText: '1,500.00' }).first()).toBeVisible();
    await expect(form.getByRole('button', { name: /^Cuenta: Banco/ })).toBeVisible();
    await expect(form.getByRole('button', { name: /^Fecha: / })).toHaveText('Ayer');
  } else {
    // Un toque en «ayer» lleva a la fecha.
    await echo.getByRole('button', { name: /^ayer: Fecha/ }).click();
    await expect(form.getByLabel('Fecha', { exact: true }).or(form.getByRole('button', { name: 'Ayer' })).first()).toBeVisible();
  }
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  await expectBalance(page, colmado, 'Banco', before - 150_000);
});

test('releer un texto corregido y quitar lo leído', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/nuevo?modo=texto`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  const field = form.getByRole('textbox', { name: 'Escribe o pega' });
  await field.fill('----');
  await form.getByRole('button', { name: 'Leer' }).click();
  await expect(form.getByText('No encontramos un movimiento en ese texto.')).toBeVisible();
  await field.fill('tornillos E2E ayer');
  await field.press('Enter');
  await expect(form.getByText('Falta el monto.')).toBeVisible();
  await form.getByRole('button', { name: 'Cambiar el texto' }).click();
  await field.fill('luz 500 agua 300');
  await field.press('Enter');
  await form.getByRole('group', { name: '¿Cuál es el monto?' }).getByRole('button', { name: 'RD$300.00' }).click();
  await expect(form.getByRole('group', { name: '¿Cuál es el monto?' })).toBeHidden();
  await form.getByRole('button', { name: 'Quitar lo leído' }).click();
  await expect(concept(form)).toHaveValue('');
});

test('varias filas se revisan y se guardan juntas', async ({ page, colmado, mobile }) => {
  const before = await balanceOf(page, colmado, 'Banco');
  const cash = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/nuevo?modo=texto`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  await paste(page, form.getByRole('textbox', { name: 'Escribe o pega' }), 'pagué 1,200 de internet con Banco\nvendí 900 con Banco\nZunchos E2E 45');
  const main = page.getByRole('dialog', { name: 'Anotar varios' });
  await expect(main.getByRole('heading', { level: 1, name: 'Anotar varios' })).toBeAttached();
  expect(page.url()).not.toContain('internet');
  // «Zunchos 45» no dice si entra o sale: se avisa en su renglón, pero ya no impide guardar.
  const unsure = main.locator(mobile ? '.bt-line' : 'tr[data-row]').filter({ hasText: '¿Entra o sale? El texto no lo dice.' });
  await expect(unsure).toHaveCount(1);
  await expect(page.locator('[data-save]')).toHaveText('Anotar los 3');
  if (mobile) {
    await expect(unsure).toContainText('Zunchos');
    await unsure.locator('.bt-line__open').click();
    const row = main.getByRole('group', { name: 'Fila 3' });
    await row.getByRole('radio', { name: 'Salida' }).click();
    await row.getByRole('button', { name: 'Listo' }).click();
    await expect(row).toBeHidden();
  } else {
    await expect(unsure.getByRole('textbox', { name: 'Concepto, fila 3' })).toHaveValue(/Zunchos/);
    await main.getByRole('button', { name: /^Tipo de Zunchos/ }).click();
    await chooseItem(page, 'Salida');
  }
  // Dicho el tipo, el aviso se va.
  await expect(main.getByText('¿Entra o sale? El texto no lo dice.')).toHaveCount(0);
  await page.locator('[data-save]').click();
  await expect(main.getByRole('region', { name: 'Anotado' })).toContainText('3 anotados');
  await expectBalance(page, colmado, 'Banco', before - 120_000 + 90_000);
  await expectBalance(page, colmado, 'Caja', cash - 4_500);
});

test('de varias filas, la que el libro no admite se queda con su motivo y las demás se anotan', async ({ page, colmado, mobile }) => {
  const before = await balanceOf(page, colmado, 'Banco');
  await go(page, `/e/${colmado}/cierres`);
  await page.getByRole('main').getByRole('button', { name: /^Cerrar (con \d+ pendientes?|\w+)$/ }).click();
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(page.getByRole('dialog', { name: /^¿Cerrar / })).toBeHidden();
  await go(page, `/e/${colmado}/nuevo?modo=texto`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  // La segunda fila cae en el periodo cerrado, y eso solo se sabe al escribirla.
  await paste(page, form.getByRole('textbox', { name: 'Escribe o pega' }), 'pagué 100 de Zunchos E2E con Banco\n5/1/2020 pagué 200 de Clavos E2E con Banco');
  const main = page.getByRole('dialog', { name: 'Anotar varios' });
  const why = main.getByText('Esa fecha está en un periodo cerrado.');
  await expect(why).toBeVisible();
  await expect(page.locator('[data-save]')).toHaveText('Anotar 1 de 2');
  await page.locator('[data-save]').click();
  await expect(page.getByText('Guardado 1 movimiento')).toBeVisible();
  // La otra sigue en la hoja, con su motivo: el botón ya no ofrece anotarla.
  await expect(why).toBeVisible();
  await expect(page.locator('[data-save]')).toHaveText('Completar la fila');
  await expectBalance(page, colmado, 'Banco', before - 10_000);
});

test('una transferencia pasa a su formulario', async ({ page, colmado, mobile }) => {
  const before = await balanceOf(page, colmado, 'Banco');
  await go(page, `/e/${colmado}/nuevo?modo=texto`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  await form.getByRole('textbox', { name: 'Escribe o pega' }).fill('pasé 700 de Caja a Banco');
  await form.getByRole('textbox', { name: 'Escribe o pega' }).press('Enter');
  const xfer = sheet(page, mobile, 'Transferencia');
  await expect(xfer.getByRole('group', { name: 'Lo que entendimos' })).toBeVisible();
  if (mobile) await expect(xfer.getByRole('button', { name: /^Hacia Banco/ })).toBeVisible();
  else await expect(xfer.getByRole('combobox', { name: 'Hacia' })).toHaveValue('Banco');
  await xfer.getByRole('button', { name: 'Transferir', exact: true }).click();
  await expect(xfer).toBeHidden();
  await expectBalance(page, colmado, 'Banco', before + 70_000);
});

test('«Con tu IA» avisa y copia las instrucciones', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/nuevo?modo=texto`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  await form.getByRole('button', { name: 'Con tu IA' }).click();
  const dialog = page.getByRole('dialog', { name: 'Ordénalo con tu IA' });
  await expect(dialog.getByText('Lo que pegues en esa IA sale de tu dispositivo.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await expect(dialog).toBeHidden();
  await form.getByRole('button', { name: 'Con tu IA' }).click();
  await dialog.getByRole('button', { name: 'Copiar instrucciones' }).click();
  await expect(dialog).toBeHidden();
  // La hoja sigue abierta: ahí se pega la respuesta.
  await expect(form.getByRole('textbox', { name: 'Escribe o pega' })).toBeVisible();
  const copied = await page.evaluate(() => navigator.clipboard.readText());
  expect(copied).toContain('fecha | tipo | monto | concepto | cuenta | categoría');
  expect(copied).not.toContain('Colmado');
});

test('lo compartido desde otra app rellena el formulario y sale de la dirección', async ({ page, colmado, mobile }) => {
  await page.goto('/?texto=pagu%C3%A9%20350%20de%20hielo&titulo=Nota');
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await expect(form.getByRole('status').filter({ hasText: '350.00' }).first()).toBeVisible();
  else await expect(form.getByRole('button', { name: /^350: Monto/ })).toBeVisible();
  expect(wsFromUrl(page)).toBe(colmado);
  expect(page.url()).not.toContain('hielo');
  expect(await page.evaluate(() => sessionStorage.getItem('cuadra.shared'))).toBeNull();
  // Ya se recogió: volver a abrir «Nuevo» no lo repite.
  await page.reload();
  await expect(concept(form)).toHaveValue('');
});

test('lo compartido espera a la contraseña', async ({ page, colmado, mobile }) => {
  expect(colmado).not.toBe('');
  await enablePassword(page);
  await page.goto('/?texto=pagu%C3%A9%20350%20de%20hielo');
  const lock = page.getByLabel('Contraseña', { exact: true });
  await expect(lock).toBeVisible();
  expect(page.url()).not.toContain('hielo');
  await expect(page.getByText('hielo')).toHaveCount(0);
  await lock.fill(PASSWORD);
  await lock.press('Enter');
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await expect(form.getByRole('status').filter({ hasText: '350.00' }).first()).toBeVisible();
  else await expect(form.getByRole('button', { name: /^350: Monto/ })).toBeVisible();
});
