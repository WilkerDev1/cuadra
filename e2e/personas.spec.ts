// Fiar y cobrar (RECORRIDOS R2), y la factura de principio a fin (R6), a 390 y a 1440.
import type { Locator, Page } from '@playwright/test';
import { expect, go, minorOf, test, wsFromUrl } from './fixtures';
import { keypad, sheet } from './helpers';

/** Escribe el monto donde toque, en el teclado propio del móvil o en el campo, y lo guarda. */
async function put(page: Page, mobile: boolean, form: Locator, value: string, button: string) {
  if (mobile) await keypad(page, value);
  else await form.getByRole('textbox', { name: 'Monto' }).fill(value);
  await form.getByRole('button', { name: button, exact: true }).click();
}
const pick = async (form: Locator, name: string) => {
  await form.getByRole('combobox').first().fill(name);
  await form.getByRole('option', { name: new RegExp(`^${name}`) }).first().click();
};
const describe = (form: Locator) => form.getByRole('combobox', { name: 'Descripción' }).or(form.getByRole('textbox', { name: 'Descripción' })).first();
const money = (page: Page) => page.locator('.ppl-doc__sum');
/** Lo que falta, leído en la ficha. */
const owed = async (page: Page) => minorOf(await page.locator('.ui-detail .ui-amount--l').first().innerText());

test('fiar en tres toques, cobrar una parte y deshacerlo', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/personas`);
  await page.getByRole('main').getByRole('link', { name: /Doña Carmen/ }).first().click();
  await expect(page.locator('.ui-detail .ui-amount--l').first()).toContainText('RD$');
  const before = await owed(page);

  await go(page, `/e/${colmado}/personas/fiar`);
  const charge = sheet(page, mobile, 'Fiar');
  await pick(charge, 'Doña Carmen');
  await put(page, mobile, charge, '350', 'Fiar');
  await expect(page.getByText(/^Fiaste RD\$350\.00 a Doña Carmen\. Te debe/)).toBeVisible();

  // La fila de la lista cobra de una vez: llega con todo puesto y se cambia por una parte.
  await go(page, `/e/${colmado}/personas`);
  const row = page.locator('[data-row], tr').filter({ hasText: 'Doña Carmen' }).first();
  await row.getByRole('button', { name: /Cobrar/ }).click();
  const collect = sheet(page, mobile, 'Cobrar');
  await expect(collect.getByText('Doña Carmen').first()).toBeVisible();
  await put(page, mobile, collect, '200', 'Cobrar');
  const toast = page.locator('.ui-toast').filter({ hasText: /^Cobraste RD\$200\.00 de Doña Carmen\. Falta/ });
  await expect(toast).toBeVisible();

  const open = async () => {
    await go(page, `/e/${colmado}/personas`);
    await page.getByRole('main').getByRole('link', { name: /Doña Carmen/ }).first().click();
  };
  await toast.getByRole('button', { name: 'Deshacer' }).click();
  await open();
  await expect.poll(() => owed(page)).toBe(before + 35_000);
});

test('con la hoja de cobrar abierta, pedir cobrarle a otro cambia a quién se le cobra', async ({ page, colmado, mobile }) => {
  // En el teléfono la hoja tapa la lista.
  test.skip(mobile);
  await go(page, `/e/${colmado}/personas`);
  const main = page.getByRole('main');
  const form = sheet(page, mobile, 'Cobrar');
  const person = form.locator('.ppl-person');
  await main.getByRole('button', { name: 'Cobrar a Doña Carmen' }).click();
  await expect(person).toContainText('Doña Carmen');
  await form.getByRole('textbox', { name: 'Monto' }).fill('75');
  await main.getByRole('button', { name: 'Cobrar a Don Rafelito' }).click();
  await expect(person).toContainText('Don Rafelito');
  // Lo tecleado era para ella: con él no se cobra, y cerrar no pregunta.
  await expect(form.getByRole('textbox', { name: 'Monto' })).not.toHaveValue('75');
  await form.getByRole('button', { name: 'Cerrar' }).click();
  await expect(form).toHaveCount(0);
});

test('un RNC cuyo último dígito no cuadra avisa una vez y a la segunda se guarda', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/personas/nueva`);
  const form = sheet(page, mobile, 'Nueva persona');
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Proveedor de prueba');
  const rnc = form.getByRole('textbox', { name: 'Cédula o RNC' });
  await rnc.fill('101000001');
  // Con Enter va sin guiones; el campo se los pone al salir de él, y sigue siendo el mismo documento.
  await rnc.press('Enter');
  await expect(form.getByText('Si está bien escrito, guarda otra vez.')).toBeVisible();
  await form.getByRole('button', { name: 'Guardar' }).click();
  await expect(page).toHaveURL(/\/personas\/(?!nueva)[^/?]+$/);
});

test('una factura: escribirla, emitirla, cobrar una parte y no poder anularla con el cobro puesto', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /^Facturas/ }).check();

  await go(page, `/e/${colmado}/facturas`);
  await page.getByRole('main').getByRole('link', { name: 'Una factura' }).click();
  const task = page.getByRole('dialog');
  // Falta todo: lo dice en su sitio y lleva allí, sin perder nada.
  await task.getByRole('button', { name: 'Emitir n.º 1' }).click();
  await expect(task.getByText('Falta el cliente')).toBeVisible();
  await pick(task, 'Doña Carmen');
  await describe(task).fill('Compra del mes');
  await task.getByRole('textbox', { name: 'Precio' }).first().fill('1200');
  await expect(task.locator('.ppl-sums__total')).toContainText('1,200.00');
  await task.getByRole('button', { name: 'Emitir n.º 1' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Factura n.º 1' })).toBeVisible();
  await expect(page.getByRole('img', { name: /^Factura n\.º 1 para Doña Carmen/ })).toBeVisible();
  await page.getByRole('main').getByRole('button', { name: 'Cobrar', exact: true }).click();
  const collect = sheet(page, mobile, 'Cobrar');
  await expect(collect.getByText('Factura n.º 1').first()).toBeVisible();
  await put(page, mobile, collect, '500', 'Cobrar');
  await expect(money(page)).toContainText('Cobrada en parte');
  await expect(money(page)).toContainText('700.00');

  // El cobro va primero: se dice cuál es y se llega a él.
  await go(page, page.url().split('#')[1]! + '/anular');
  const annul = sheet(page, mobile, 'Anular');
  await expect(annul.getByText('Para anularla, quita primero esto:')).toBeVisible();
  await annul.getByRole('link', { name: /Cobro/ }).click();
  await expect(page).toHaveURL(/movimientos\//);

  // El historial lo cuenta con palabras y lleva a la factura.
  await go(page, `/e/${colmado}/historial`);
  await page.getByRole('link', { name: /^Doña Carmen Se emitió la factura n\.º 1/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Factura n.º 1' })).toBeVisible();
});

test('una cotización se vuelve factura y se anula con su motivo', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /^Facturas/ }).check();
  await go(page, `/e/${colmado}/facturas/nueva?tipo=cotizacion`);
  const task = page.getByRole('dialog');
  await pick(task, 'Doña Carmen');
  await describe(task).fill('Picadera para veinte');
  await task.getByRole('textbox', { name: 'Precio' }).first().fill('4500');
  await task.getByRole('button', { name: 'Emitir n.º 1' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cotización n.º 1' })).toBeVisible();

  await page.getByRole('main').getByRole('button', { name: 'Facturar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Emitir n.º 1' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Factura n.º 1' })).toBeVisible();

  await go(page, page.url().split('#')[1]! + '/anular');
  const annul = sheet(page, mobile, 'Anular');
  await annul.getByRole('button', { name: 'Anular', exact: true }).click();
  await expect(annul.getByText('Escribe por qué se anula')).toBeVisible();
  await annul.getByRole('textbox', { name: 'Motivo' }).fill('Se arrepintió');
  await annul.getByRole('button', { name: 'Anular', exact: true }).click();
  await expect(money(page)).toContainText('Anulada');
});

test('con los montos escondidos, el papel que se ve en la pantalla tampoco los enseña', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /^Facturas/ }).check();
  await go(page, `/e/${colmado}/facturas/nueva?tipo=cotizacion`);
  const task = page.getByRole('dialog');
  await pick(task, 'Doña Carmen');
  await describe(task).fill('Picadera para veinte');
  await task.getByRole('textbox', { name: 'Precio' }).first().fill('4500');
  await task.getByRole('button', { name: 'Emitir n.º 1' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Cotización n.º 1' })).toBeVisible();
  const at = page.url().split('#')[1]!;
  const paper = page.locator('.paper');
  await expect(paper).toContainText('4,500.00');

  await go(page, '/seguridad');
  await page.getByRole('switch', { name: 'Esconder los montos' }).click();
  // La cotización, y la lista, que con una sola enseña su papel.
  for (const path of [at, `/e/${colmado}/facturas`]) {
    await go(page, path);
    await expect(paper).toContainText('Picadera para veinte');
    await expect(paper).toContainText('••••');
    await expect(paper).not.toContainText('500.00');
  }
});

test('en ancho, el concepto con impuesto va en un solo renglón', async ({ page, colmado: _, mobile }) => {
  test.skip(mobile);
  // El que lleva ITBIS en el ejemplo es el estudio.
  await go(page, '/');
  await page.getByRole('main').getByText('Estudio Creativo Brisa').first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await go(page, `/e/${wsFromUrl(page)}/facturas/nueva`);
  const line = page.getByRole('dialog').getByRole('group', { name: 'Concepto 1' });
  await describe(line).fill('Asesoría');
  const top = async (label: string) => (await line.locator('.ui-field', { has: page.getByText(label, { exact: true }) }).boundingBox())!.y;
  // En otro renglón estaría una fila entera más abajo.
  expect(Math.abs((await top('Impuesto')) - (await top('Precio')))).toBeLessThan(16);
});
