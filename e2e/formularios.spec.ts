// Los formularios por dentro: lo que solo se ve con el foco, el teclado y el ratón de verdad, y que no guarden de más.
import type { Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';
import { sheet } from './helpers';

/** Entra en otro de los espacios del ejemplo y devuelve su id. */
async function space(page: Page, name: string): Promise<string> {
  await go(page, '/');
  await page.getByRole('main').getByText(name, { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: new RegExp(name) })).toBeAttached();
  return wsFromUrl(page);
}

test('cuenta nueva: Esc cierra el mes, borrar la fecha no la quita y la clase no se desmarca', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/cuentas/nueva`);
  const form = sheet(page, mobile, 'Nueva cuenta');
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Alcancía E2E');
  const kind = form.getByRole('button', { name: 'Ahorro', exact: true });
  await kind.click();
  await kind.click();
  await expect(kind).toHaveAttribute('aria-pressed', 'true');

  await form.getByRole('textbox', { name: 'Cuánto hay en ella' }).fill('500');
  const date = form.getByRole('textbox', { name: 'Desde el día', exact: true });
  await date.fill('');
  await date.blur();
  await expect(date).not.toHaveValue('');

  // Abierto con su botón, que no se lleva el foco al pulsarlo.
  await form.getByRole('button', { name: 'Calendario de Desde el día' }).click();
  const calendar = page.getByRole('dialog', { name: 'Desde el día', exact: true });
  await expect(calendar).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(calendar).toBeHidden();
  await expect(form).toBeVisible();
});

test('al cerrar el panel de crear, el foco vuelve a quien lo abrió', async ({ page, colmado, mobile }) => {
  test.skip(mobile, 'en el teléfono es una hoja modal, que ya lo devuelve el navegador');
  await go(page, `/e/${colmado}/cuentas`);
  const opener = page.getByRole('main').getByRole('button', { name: 'Nueva cuenta' }).or(page.getByRole('main').getByRole('link', { name: 'Nueva cuenta' })).first();
  const form = sheet(page, mobile, 'Nueva cuenta');
  for (const close of ['Escape', 'Cerrar']) {
    await opener.click();
    await expect(form.getByRole('textbox', { name: 'Nombre' })).toBeFocused();
    if (close === 'Escape') await page.keyboard.press('Escape');
    else await form.getByRole('button', { name: 'Cerrar' }).click();
    await expect(form).toBeHidden();
    await expect(opener).toBeFocused();
  }
});

test('partir: elegir quién pagó no quita a las personas puestas', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/partir`);
  const form = sheet(page, mobile, 'Partir una cuenta');
  await form.getByRole('textbox', { name: 'Cuánto fue' }).fill('900');
  await form.getByRole('textbox', { name: 'De qué' }).fill('Cena E2E');
  const add = async (label: string, name: string) => {
    await form.getByRole('combobox', { name: label, exact: true }).fill(name);
    await page.getByRole('option', { name: `Crear «${name}»` }).click();
  };
  await add('Con quién', 'Ana E2E');
  await add('Con quién', 'Beto E2E');
  await form.getByRole('radio', { name: 'Otra persona' }).click();
  await add('Quién', 'Caro E2E');
  await form.getByRole('radio', { name: 'Yo' }).click();
  await expect(form.getByRole('textbox', { name: 'Parte de Ana E2E' })).toBeVisible();
  await expect(form.getByRole('textbox', { name: 'Parte de Beto E2E' })).toBeVisible();
});

test('pegar opciones con una que no cabe no añade ninguna ni pierde lo pegado', async ({ page, context, colmado }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  await go(page, `/e/${colmado}/ajustes/campos`);
  const main = page.getByRole('main');
  await main.getByRole('link', { name: /Método de pago/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Método de pago' })).toBeVisible();
  const options = main.getByRole('list', { name: 'Opciones' });
  await expect(options.locator('.ajfold')).toHaveCount(7);
  const box = main.getByRole('textbox', { name: 'Buscar o añadir' });
  await box.focus();
  await page.evaluate((text) => navigator.clipboard.writeText(text), `Vale E2E\n${'x'.repeat(81)}`);
  await page.keyboard.press('ControlOrMeta+V');
  await expect(main.getByText('La etiqueta admite hasta 80 caracteres.')).toBeVisible();
  await expect(box).toHaveValue(/^Vale E2E, x{81}$/);
  // La casilla también busca: al vaciarla vuelve la lista entera, sin ninguna nueva.
  await box.fill('');
  await expect(options.locator('.ajfold')).toHaveCount(7);
});

test('proyección: un Enter suelto en lo que se prueba no guarda el fijo', async ({ page, colmado: _, mobile }) => {
  const ws = await space(page, 'Mis finanzas');
  await go(page, `/e/${ws}/por-venir/proyeccion`);
  await page.getByRole('combobox', { name: 'Elige un fijo' }).fill('Alquiler');
  await page.getByRole('option', { name: /Alquiler del apartamento/ }).click();
  const amount = page.getByRole('textbox', { name: 'Monto' });
  await amount.fill('30000');
  await amount.press('Enter');
  if (mobile) await amount.blur();
  await expect(page.getByRole('button', { name: 'Guardar el cambio' })).toBeVisible();
  await go(page, `/e/${ws}/por-venir/fijos`);
  await expect(page.getByRole('main').getByText('18,000').first()).toBeVisible();
  await expect(page.getByRole('main').getByText('30,000')).toHaveCount(0);
});

test('dos Enter seguidos al crear un fijo lo crean una vez', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/por-venir/fijos/nuevo`);
  const form = sheet(page, mobile, 'Nuevo fijo');
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Fumigación E2E');
  const amount = form.getByRole('textbox', { name: 'Monto' });
  await amount.fill('1200');
  await amount.focus();
  await page.keyboard.press('Enter');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Deshacer' }).first()).toBeVisible();
  await go(page, `/e/${colmado}/por-venir/fijos`);
  await expect(page.getByRole('main').getByRole('link', { name: /Fumigación E2E/ })).toHaveCount(1);
});

test('anular números perdidos pregunta antes, diciendo cuáles', async ({ page, colmado: _, mobile }) => {
  const ws = await space(page, 'Estudio Creativo Brisa, SRL');
  await go(page, `/e/${ws}/ajustes/impuestos/comprobantes/anular`);
  const form = sheet(page, mobile, 'Anular números perdidos');
  await form.getByRole('textbox', { name: 'Primer número' }).fill('B0100000981');
  await form.getByRole('textbox', { name: 'Último número' }).fill('B0100000983');
  await form.getByRole('button', { name: 'Anular números perdidos' }).click();
  const ask = page.getByRole('dialog', { name: '¿Anular 3 números?' }).or(page.getByRole('alertdialog', { name: '¿Anular 3 números?' }));
  await expect(ask).toContainText('Del B0100000981 al B0100000983');
  await ask.getByRole('button', { name: 'Cancelar' }).click();
  await expect(ask).toBeHidden();
  await expect(form.getByRole('textbox', { name: 'Primer número' })).toHaveValue('B0100000981');
});

test('factura nueva: la hoja donde se escribe no se recorta', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/facturas/nueva`);
  const notes = page.getByRole('textbox', { name: 'Nota al pie de los conceptos' });
  await notes.scrollIntoViewIfNeeded();
  await expect(notes).toBeInViewport();
});

test('lo escrito en una factura y en los datos del negocio no se corta', async ({ page, colmado: _, mobile }) => {
  const ws = await space(page, 'Estudio Creativo Brisa, SRL');
  const whole = (el: Element) => [el, ...el.querySelectorAll('*')].every((n) => n.scrollWidth <= n.clientWidth + 1);
  await go(page, `/e/${ws}/facturas/nueva`);
  await page.getByRole('combobox', { name: 'Descripción' }).first().fill('Logo nuevo');
  await page.getByRole('textbox', { name: 'Precio' }).first().fill('2450');
  const tax = page.getByRole('group', { name: 'Concepto 1' }).getByRole('combobox', { name: 'Impuesto' });
  await expect(tax).toContainText('Exento de ITBIS');
  expect(await tax.evaluate(whole)).toBe(true);
  // Sí o no, con la casilla del resto de los formularios.
  await expect(page.getByRole('checkbox', { name: 'Los precios ya llevan el impuesto' })).toBeVisible();

  await go(page, `/e/${ws}/ajustes/documentos`);
  const address = page.getByRole('textbox', { name: 'Dirección' });
  await expect(address).toHaveValue(/Santiago de los Caballeros/);
  expect(await address.evaluate((el) => el.scrollWidth <= el.clientWidth && el.scrollHeight <= el.clientHeight)).toBe(true);
  if (!mobile) return;
  // Intro guarda: la dirección es un solo texto, aunque ocupe dos renglones.
  await address.press('End');
  await address.press('Enter');
  await expect(address).not.toHaveValue(/\n/);
});

test('deuda nueva: quien se elige dice lo que ya te debe, también si se apunta lo que le debes', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/deudas/nueva?lado=owe`);
  const form = sheet(page, mobile, 'Nueva deuda');
  const who = form.getByRole('combobox', { name: 'Persona', exact: true });
  await who.fill('Julio');
  const julio = page.getByRole('option', { name: /Julio, el del taller/ });
  await expect(julio).toContainText(/debe\s*RD\$3,400\.00/);
  await julio.click();
  await expect(form.getByText('Te debe RD$3,400.00')).toBeVisible();
});


test('deuda nueva: «Me deben» viene marcado, y «Debo» si se llega desde lo que debes', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/deudas/nueva`);
  await expect(sheet(page, mobile, 'Nueva deuda').getByRole('radio', { name: 'Me deben' })).toBeChecked();

  await go(page, `/e/${colmado}/deudas?lado=owe`);
  await page.getByRole('button', { name: 'Nueva deuda' }).first().click();
  await expect(sheet(page, mobile, 'Nueva deuda').getByRole('radio', { name: 'Debo' })).toBeChecked();
});

test('deuda nueva: el foco va donde se escribe, y con el dedo no salta el teclado para elegir', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/deudas/nueva`);
  const form = sheet(page, mobile, 'Nueva deuda');
  const who = form.getByRole('combobox', { name: 'Persona' });
  await expect(who).toBeVisible();
  if (mobile) await expect(page.locator(':is(input, textarea):focus')).toHaveCount(0);
  else await expect(who).toBeFocused();

  // Pedida otra con la hoja abierta, empieza de cero: con el qué ya puesto, lo que falta es la cifra.
  await go(page, `/e/${colmado}/deudas/nueva?lado=owe&que=Nevera`);
  await expect(sheet(page, mobile, 'Nueva deuda').getByRole('textbox', { name: 'Monto' })).toBeFocused();
});
