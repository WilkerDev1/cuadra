// Fiar y cobrar (RECORRIDOS R2), y la factura de principio a fin (R6), a 390 y a 1440.
import { readFile } from 'node:fs/promises';
import type { Locator, Page } from '@playwright/test';
import readXlsxFile from 'read-excel-file/node';
import { expect, go, minorOf, test, wsFromUrl } from './fixtures';
import { chooseItem, fillDate, keypad, sheet } from './helpers';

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
const card = (page: Page) => page.locator('.ui-detail');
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

test('tocar lo que te deben, o una parte, deja las filas que suman esa cifra', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/personas`);
  const main = page.getByRole('main');
  const rows = main.locator('[data-row]');
  const sums = async () => {
    const texts = await rows.locator('.ui-row__trail').allInnerTexts();
    return texts.reduce((n, x) => n + minorOf(x), 0);
  };
  await expect(rows.filter({ hasText: 'Doña Carmen' })).toBeVisible();
  const all = await rows.count();

  const owed = main.getByRole('region', { name: 'Te deben' });
  const figure = owed.getByRole('button', { name: /^Te deben/ });
  await figure.click();
  await expect(figure).toHaveAttribute('aria-pressed', 'true');
  await expect(rows.filter({ hasText: 'Distribuidora' })).toHaveCount(0);
  expect(await sums()).toBe(minorOf(await figure.innerText()));

  const late = owed.getByRole('button', { name: /^Vencido/ });
  await late.click();
  await expect(rows).toHaveCount(1);
  expect(await sums()).toBe(minorOf(await late.innerText()));
  // Está en la dirección: recargar no lo pierde. Otra vez, lo quita.
  await page.reload();
  await expect(rows).toHaveCount(1);
  await late.click();
  await expect(rows).toHaveCount(all);
});

test('lo que toca ocupa el sitio de la ficha hasta que se elige a alguien, y vuelve al cerrarla', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/personas`);
  const rest = page.getByRole('heading', { name: 'Lo que toca' });
  // En el teléfono no hay sitio al lado: la lista ya empieza por lo que urge.
  if (mobile) await expect(page.locator('main [data-row]').first()).toContainText('Venció');
  else await expect(rest).toBeVisible();

  const link = page.getByRole('main').getByRole('link', { name: /Doña Carmen/ }).first();
  await link.focus();
  await page.keyboard.press('Enter');
  await expect(page.locator('.ui-detail').getByRole('heading', { name: 'Doña Carmen' })).toBeVisible();
  await expect(rest).toBeHidden();
  await page.getByRole('button', { name: mobile ? 'Cerrar' : 'Cerrar detalle', exact: true }).click();
  await expect(page.locator('.ui-detail')).toHaveCount(0);
  await expect(link).toBeFocused();
  if (!mobile) await expect(rest).toBeVisible();
});

test('la tabla de todos se ordena por una columna y se exporta', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/personas`);
  await page.getByRole('button', { name: 'Ver como tabla' }).click();
  const table = page.getByRole('table', { name: 'Personas' });
  await expect(table.getByRole('row').filter({ hasText: 'Doña Carmen' })).toBeVisible();
  // Las deudas de nadie también suman.
  await expect(table.getByRole('row').filter({ hasText: 'Deudas sin persona' })).toHaveCount(1);
  if (!mobile) {
    const head = table.getByRole('columnheader', { name: 'Persona' });
    const first = table.locator('tbody tr').first();
    await head.getByRole('button').click();
    await expect(head).toHaveAttribute('aria-sort', 'ascending');
    await expect(first).toContainText('Almacenes del Norte');
    await head.getByRole('button').click();
    await expect(first).toContainText('Yuleisy');
    const [file] = await Promise.all([page.waitForEvent('download'), page.getByRole('button', { name: 'Exportar a Excel', exact: true }).click()]);
    expect(file.suggestedFilename()).toMatch(/^Personas-.*\.xlsx$/);
    // Lo que se entrega suma lo que dice la pantalla.
    const [head0, ...rows] = (await readXlsxFile(await readFile((await file.path()) ?? ''))).flatMap((s) => s.data);
    const at = head0!.indexOf('Te debe');
    const total = rows.reduce((n, r) => n + Math.round(Number(r[at] ?? 0) * 100), 0);
    expect(total).toBe(minorOf(await table.locator('tfoot td[data-label="Te debe"]').innerText()));
  }
  await page.getByRole('button', { name: 'Ver como lista' }).click();
  await expect(table).toHaveCount(0);
});

test('lo que falta de alguien se añade desde una sola línea', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/personas`);
  await page.getByRole('main').getByRole('link', { name: /Doña Carmen/ }).first().click();
  const card = page.locator('.ui-detail');
  await card.getByRole('button', { name: 'Añadir teléfono, cédula o correo' }).click();
  await chooseItem(page, 'Teléfono');
  // Sale abierto y con el foco: se escribe sin tocar nada más.
  await expect(card.getByRole('textbox', { name: 'Teléfono' })).toBeFocused();
  await page.keyboard.type('809 555 0134');
  await page.keyboard.press('Enter');
  await expect(card.getByText(/809.*555.*0134/)).toBeVisible();
  await expect(card.getByRole('button', { name: 'Añadir cédula, correo o días para pagar' })).toBeVisible();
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
  await expect(form.getByText('Si está bien escrito, toca «Crear persona» otra vez.')).toBeVisible();
  await form.getByRole('button', { name: 'Crear persona' }).click();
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

  await expect(card(page).getByText('Factura n.º 1', { exact: true }).first()).toBeVisible();
  await expect(card(page).getByRole('img', { name: /^Factura n\.º 1 para Doña Carmen/ })).toBeVisible();
  // El papel, entero, a un toque.
  await card(page).getByRole('link', { name: 'Ver en grande' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Factura n.º 1' })).toBeVisible();
  await page.getByRole('button', { name: 'Volver al documento' }).click();
  await card(page).getByRole('button', { name: 'Cobrar', exact: true }).click();
  const collect = sheet(page, mobile, 'Cobrar');
  await expect(collect.getByText('Factura n.º 1').first()).toBeVisible();
  await put(page, mobile, collect, '500', 'Cobrar');
  await expect(card(page)).toContainText('Cobrada en parte');
  await expect(card(page)).toContainText('700.00');

  // El cobro va primero: se dice cuál es y se llega a él.
  await go(page, page.url().split('#')[1]! + '/anular');
  const annul = sheet(page, mobile, 'Anular');
  await expect(annul.getByText('Para anularla, quita primero esto:')).toBeVisible();
  await annul.getByRole('link', { name: /Cobro/ }).click();
  await expect(page).toHaveURL(/movimientos\//);

  // El historial lo cuenta con palabras y lleva a la factura.
  await go(page, `/e/${colmado}/historial`);
  await page.getByRole('link', { name: /^Doña Carmen Se emitió la factura n\.º 1/ }).click();
  await expect(card(page).getByText('Factura n.º 1', { exact: true }).first()).toBeVisible();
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
  await expect(card(page).getByText('Cotización n.º 1', { exact: true }).first()).toBeVisible();

  await card(page).getByRole('button', { name: 'Facturar', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Emitir n.º 1' }).click();
  await expect(card(page).getByText('Factura n.º 1', { exact: true }).first()).toBeVisible();

  await card(page).getByRole('button', { name: 'Más acciones', exact: true }).click();
  await page.getByRole('menuitem', { name: 'Anular' }).click();
  const annul = sheet(page, mobile, 'Anular');
  await annul.getByRole('button', { name: 'Anular', exact: true }).click();
  await expect(annul.getByText('Escribe por qué se anula')).toBeVisible();
  await annul.getByRole('textbox', { name: 'Motivo' }).fill('Se arrepintió');
  await annul.getByRole('button', { name: 'Anular', exact: true }).click();
  await expect(card(page)).toContainText('Anulada');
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
  await expect(card(page).getByText('Cotización n.º 1', { exact: true }).first()).toBeVisible();
  const at = page.url().split('#')[1]!;
  const papers = page.locator('.paper');
  await expect(papers.filter({ hasText: '4,500.00' })).not.toHaveCount(0);

  await go(page, '/seguridad');
  await page.getByRole('switch', { name: 'Esconder los montos' }).click();
  // La cotización, su papel en grande, y la lista, que con una sola enseña el suyo.
  for (const path of [at, `${at}/papel`, `/e/${colmado}/facturas`]) {
    await go(page, path);
    await expect(papers.filter({ hasText: 'Picadera para veinte' }).filter({ hasText: '••••' })).not.toHaveCount(0);
    await expect(papers.filter({ hasText: '500.00' })).toHaveCount(0);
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

test('Facturas: tocar lo vencido deja justo eso, y la tabla las trae todas', async ({ page, colmado: _, mobile }) => {
  await go(page, '/');
  await page.getByRole('main').getByText('Estudio Creativo Brisa').first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = wsFromUrl(page);
  await go(page, `/e/${ws}/facturas`);
  const main = page.getByRole('main');
  const late = main.getByRole('button', { name: /^Vencidas/ });
  const total = minorOf(await late.innerText());
  await late.click();
  await expect(late).toHaveAttribute('aria-pressed', 'true');
  await expect(main.getByText('Clínica Vida Plena')).toHaveCount(0);
  const rows = await main.locator('[data-row] .ui-amount').allInnerTexts();
  expect(rows.reduce((sum, x) => sum + minorOf(x), 0)).toBe(total);
  // La ficha abre encima sin perder el filtro.
  await main.getByRole('link', { name: /Boutique Brisa Marina/ }).first().click();
  await expect(card(page)).toContainText('Vencida');
  await expect(sheet(page, mobile, 'Documento')).toBeVisible();
  await go(page, `/e/${ws}/facturas?vista=tabla`);
  await expect(main.getByRole('table')).toContainText('Agroindustrias del Cibao');
});

test('Deudas: cuándo llega a cero, qué pasa si se pone más, y la tabla con las cerradas', async ({ page, colmado: _, mobile }) => {
  await go(page, '/');
  await page.getByRole('main').getByText('Mis finanzas').first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = wsFromUrl(page);
  await go(page, `/e/${ws}/deudas`);
  const main = page.getByRole('main');
  const plans = main.getByRole('list', { name: 'En cuotas' });
  await expect(plans.getByRole('listitem')).toHaveCount(1);
  await expect(plans).toContainText(/Cuota \d+ de \d+/);
  await expect(plans).toContainText(/En cero en \p{L}+ \d{4}/u);

  // Con el teclado: cada paso, una fecha más cercana. No se guarda nada.
  const slider = main.getByRole('slider', { name: 'Si pones más en cada cuota' });
  await expect(slider).toHaveAttribute('aria-valuetext', 'Lo de siempre');
  await slider.press('End');
  await expect(slider).toHaveAttribute('aria-valuetext', /^\+RD\$.*a más tardar, \d+ cuotas menos$/);
  await slider.press('Home');
  await expect(slider).toHaveAttribute('aria-valuetext', 'Lo de siempre');

  // Lo que no va en cuotas está recogido, y lo que se abre suma lo que dice su título.
  const fold = main.locator('summary', { hasText: 'Debes, sin cuotas' });
  const total = minorOf((await fold.innerText()).match(/RD\$[\d,.\s]+/)![0]);
  await fold.click();
  const rows = main.getByRole('list', { name: 'Debes, sin cuotas' }).locator('[data-row] .ui-amount');
  await expect(rows.first()).toBeVisible();
  expect((await rows.allInnerTexts()).reduce((sum, x) => sum + minorOf(x), 0)).toBe(total);

  // Tocar la cifra deja ese lado; otra vez lo devuelve.
  const owed = main.getByRole('button', { name: /^Te deben/ }).first();
  await owed.click();
  await expect(page).toHaveURL(/lado=owed/);
  await expect(plans).toHaveCount(0);
  await owed.click();
  await expect(plans).toHaveCount(1);

  // La ficha abre encima o al lado; sola, lleva su camino.
  await plans.getByRole('link').first().click();
  await expect(sheet(page, mobile, 'Deuda')).toBeVisible();
  await expect(card(page).getByRole('slider')).toHaveCount(mobile ? 1 : 0);

  await go(page, `/e/${ws}/deudas?vista=tabla`);
  const debt = main.getByRole('table', { name: 'Debes' }).getByRole('row').filter({ hasText: 'Préstamo del carro' });
  await expect(debt).toContainText(/\p{L}+ \d{4}/u);
  // Era menos lo abonado es lo que queda, también en el total; y ese total es la cifra de arriba.
  for (const row of [debt, main.getByRole('table', { name: 'Debes' }).getByRole('row').filter({ hasText: 'Total' })]) {
    const [was, paid, left] = (await row.locator('.ui-amount').allInnerTexts()).map(minorOf);
    expect(was! - paid!).toBe(left);
  }
  const owe = main.getByRole('button', { name: /^Debes/ }).first().locator('.ui-amount');
  await expect(main.getByRole('table', { name: 'Debes' }).getByRole('row').filter({ hasText: 'Total' })).toContainText((await owe.innerText()).replace(/^RD\$|\s/g, ''));
});

test('un san que llevas tú: apuntar quién puso, y tu cuota', async ({ page, colmado: _, mobile }) => {
  await go(page, '/');
  await page.getByRole('main').getByText('Mis finanzas').first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await go(page, `/e/${wsFromUrl(page)}/personas/sanes`);
  const main = page.getByRole('main');
  await expect(main.getByText('Faltan 10 por poner')).toBeVisible();
  await main.getByRole('button', { name: 'Yohanna', exact: true }).click();
  await expect(main.getByText('Faltan 9 por poner')).toBeVisible();
  await main.getByRole('button', { name: /^Puse / }).click();
  await expect(main.getByText('Faltan 8 por poner')).toBeVisible();
  await main.getByRole('link', { name: 'San de la oficina' }).click();
  const san = sheet(page, mobile, 'San');
  await expect(san.getByText('Ronda 5 de 10').first()).toBeVisible();
  // Sola en el teléfono, la ficha lleva a quién le falta; al lado de la pieza no lo repite y cuenta quién cobró ya.
  await expect((mobile ? san : main).getByRole('button', { name: 'Yohanna', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(san.getByRole('button', { name: 'Yohanna', exact: true })).toHaveCount(mobile ? 1 : 0);
  await expect(san.getByRole('list', { name: 'Ya cobraron' }).getByRole('link')).toHaveCount(4);
});

test('«Te deben» va antes que «Debes»: en la cabecera de Deudas, en la tabla y al anotar una', async ({ page, colmado: _ }) => {
  await go(page, '/');
  await page.getByRole('main').getByText('Mis finanzas').first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = wsFromUrl(page);
  const main = page.getByRole('main');
  await go(page, `/e/${ws}/deudas`);
  await expect(main.getByRole('button', { name: /^(Te deben|Debes)/ })).toHaveText([/^Te deben/, /^Debes/]);
  await go(page, `/e/${ws}/deudas?vista=tabla`);
  await expect(main.getByRole('heading', { level: 2, name: /^(Te deben|Debes)$/ })).toHaveText(['Te deben', 'Debes']);
  await go(page, `/e/${ws}/deudas/nueva`);
  await expect(page.getByRole('radio', { name: /^(Me deben|Debo)$/ })).toHaveCount(2);
  await expect(page.getByRole('radio', { name: /^(Me deben|Debo)$/ }).first()).toHaveAccessibleName('Me deben');
});

test('en «Lo que toca», lo vencido tiene su nombre y «Lo siguiente» no lo trae', async ({ page, colmado, mobile }) => {
  test.skip(mobile, 'en el teléfono no hay panel al lado: la lista ya empieza por «Vencido»');
  // El ejemplo trae un solo vencido, que ya va arriba: se anota otro, de ayer.
  await go(page, `/e/${colmado}/deudas/nueva?lado=owed&que=${encodeURIComponent('Lo de la nevera')}`);
  const form = sheet(page, mobile, 'Nueva deuda');
  await form.getByRole('textbox', { name: 'Monto' }).fill('500');
  await fillDate(form.getByRole('textbox', { name: 'Fecha', exact: true }), 'ayer');
  await fillDate(form.getByRole('textbox', { name: 'Vence', exact: true }), 'ayer');
  await form.getByRole('button', { name: 'Crear deuda' }).click();
  await page.waitForURL(/\/deudas\/(?!nueva)[^/?]+$/);

  for (const route of ['personas', 'deudas']) {
    await go(page, `/e/${colmado}/${route}`);
    const panel = page.locator('.ppl-today');
    const late = panel.getByRole('region', { name: 'Vencido' });
    await expect(late).toContainText('Lo de la nevera');
    await expect(late.locator('time:not([data-late])')).toHaveCount(0);
    await expect(panel.getByRole('region', { name: 'Lo siguiente' }).locator('time[data-late]')).toHaveCount(0);
  }

  // Las facturas, en el estudio: dos vencidas, la primera arriba y la otra con su nombre.
  await go(page, '/');
  await page.getByRole('main').getByText('Estudio Creativo Brisa, SRL', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await go(page, `/e/${wsFromUrl(page)}/facturas`);
  const panel = page.locator('.ppl-today');
  await expect(panel.getByRole('region', { name: 'Vencido' }).locator('time[data-late]')).toHaveCount(1);
  await expect(panel.getByRole('region', { name: 'Lo siguiente' }).locator('time[data-late]')).toHaveCount(0);
});

test('buscar el nombre de antes de dos fichas juntadas encuentra la que quedó y lo dice', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/personas/nueva`);
  const form = sheet(page, mobile, /persona/i);
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Distribuidora Sol Nasiente');
  await form.getByRole('button', { name: 'Crear persona' }).click();
  await page.waitForURL(/\/personas\/(?!nueva)[^/?]+$/);
  await go(page, `/e/${colmado}/personas`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Juntarlas' }).click();
  await expect(main.getByRole('button', { name: 'Juntarlas' })).toHaveCount(0);

  await main.getByRole('searchbox').fill('nasiente');
  const found = main.getByRole('link', { name: /Distribuidora Sol Naciente/ });
  await expect(found.first()).toBeVisible();
  await expect(main.getByText('Antes «Distribuidora Sol Nasiente»')).toBeVisible();

  // Elegir a quién también: sale la que quedó, dice por qué y no se ofrece crearla otra vez.
  await go(page, `/e/${colmado}/deudas/nueva?lado=owed`);
  const debt = sheet(page, mobile, 'Nueva deuda');
  await debt.getByRole('combobox', { name: 'Persona' }).fill('Distribuidora Sol Nasiente');
  const option = page.getByRole('option', { name: /Distribuidora Sol Naciente.*Antes «Distribuidora Sol Nasiente»/ });
  await expect(option).toBeVisible();
  await expect(page.getByRole('option', { name: /^Crear/ })).toHaveCount(0);
  await option.click();
  await expect(debt.getByRole('combobox', { name: 'Persona' })).toHaveValue('Distribuidora Sol Naciente');
});
