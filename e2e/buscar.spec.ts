// Buscar: llegar a cualquier cosa del libro sin saber en qué pantalla está. Con teclado en el escritorio, con el pulgar en
// el teléfono, y sin que cerrar cambie de sitio.
import type { Page } from '@playwright/test';
import { expect, go, minorOf, test } from './fixtures';
import { keypad, sheet } from './helpers';

/** Los botones de la pieza de una cosa: la de lo que se llama justo así o, en ancho, la de lo marcado. */
const actions = (page: Page, name: string) => page.getByRole('group', { name, exact: true }).getByRole('button');
/** El aviso que dice esto. */
const said = (page: Page, text: string | RegExp) => page.locator('.ui-toast').filter({ hasText: text });
/** Escribe el monto donde toque, en el teclado propio del móvil o en el campo, y lo guarda. */
async function put(page: Page, mobile: boolean, form: ReturnType<typeof sheet>, value: string, submit: string) {
  if (mobile) await keypad(page, value);
  else await form.getByRole('textbox', { name: 'Monto' }).fill(value);
  await form.getByRole('button', { name: submit, exact: true }).click();
}
/** Lo que falta de una persona, leído en su ficha. Se vuelve a leer hasta que diga `is`: primero puede salir lo de antes. */
async function owed(page: Page, ws: string, name: string, is?: number): Promise<number> {
  await go(page, `/e/${ws}/personas`);
  await page.getByRole('main').getByRole('link', { name: new RegExp(name) }).first().click();
  const amount = page.locator('.ui-detail .ui-amount--l').first();
  await expect(amount).toContainText('RD$');
  const read = async () => Math.abs(minorOf(await amount.innerText()));
  if (is !== undefined) await expect.poll(read).toBe(is);
  return read();
}
const pesos = (minor: number) => `RD$${(minor / 100).toLocaleString('en-US', { minimumFractionDigits: 2 })}`;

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
  // Más de mil: con el separador de la app, como en la lista.
  await box(page).fill('efectivo');
  const all = option(page, /^Ver los \d{1,3}(,\d{3})+ en Movimientos$/);
  const total = /[\d,]+/.exec(await all.innerText())![0];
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

test('la ficha dibuja lo marcado sin mover la lista, y la hoja mide lo que lleva', async ({ page, colmado: _, mobile }) => {
  test.skip(mobile);
  const sheet = page.locator('.search__in');
  const tall = async () => (await sheet.boundingBox())!.height;
  await button(page).click();
  await box(page).fill('pan');
  await expect(option(page, /^Ver los \d+ en Movimientos$/)).toBeAttached();
  const long = await tall();
  await box(page).fill('doña carmen');
  const row = option(page, /^(DC\s*)?Doña Carmen/).first();
  await expect(row).toBeVisible();
  const before = (await row.boundingBox())!.y;
  // Lo que debe, desde cuándo y hasta hoy.
  const debt = page.getByRole('img', { name: /^Doña Carmen: RD\$[\d,.]+ el .+, RD\$[\d,.]+ hoy$/ });
  await expect(debt).toBeVisible();
  expect((await row.boundingBox())!.y).toBe(before);
  await expect.poll(tall).toBeLessThan(long);

  // Un fijo: las últimas veces, la última en color y con su monto; señalar otra enseña el suyo.
  await box(page).fill('alquiler del local');
  const times = page.getByRole('figure', { name: 'Alquiler del local, las últimas veces' });
  await expect(times.getByRole('listitem').nth(3)).toContainText('RD$35,000.00');
  await expect(times.locator('.ui-monthbars__amount')).toHaveCount(1);
  await times.getByRole('listitem').first().hover();
  await expect(times.getByRole('listitem').first().locator('.ui-monthbars__amount')).toBeVisible();

  // Tocar donde la hoja no llega también es tocar fuera.
  await box(page).fill('iglesia');
  await expect(page.getByRole('group', { name: 'Espacios' })).toBeVisible();
  await expect(page.getByRole('group', { name: 'En la app' })).toHaveCount(0);
  await expect.poll(tall).toBeLessThan(320);
  const at = (await sheet.boundingBox())!;
  await page.mouse.click(at.x + at.width / 2, at.y + at.height + 80);
  await expect(box(page)).toBeHidden();
});

test('lo que se hace con cada cosa: editar un movimiento, anotar con una persona, abrir un fijo', async ({ page, colmado, mobile }) => {
  await button(page).click();
  if (!mobile) {
    await box(page).fill('alquiler del local 35000');
    await expect(page.getByRole('group', { name: 'Movimientos' })).toBeVisible();
    await page.getByRole('group', { name: 'Movimientos' }).getByRole('option').first().hover();
    await expect(page.getByRole('complementary').getByRole('group').getByRole('button')).toHaveText(['Editar', 'Duplicar']);
  }
  if (mobile) {
    await box(page).fill('doña carmen');
    await expect(page.locator('.search__best')).toBeVisible();
    await expect(page.getByRole('option').nth(1)).toBeVisible();
    await expect(page.locator('.search__best .search__draw')).toHaveCount(0);
  }
  // A un proveedor al que casi todo se le paga al contado: primero anotarlo con él ya puesto, y después quedar debiéndole.
  await box(page).fill('panadería el buen trigo');
  const supplier = page.getByRole('group', { name: 'Panadería El Buen Trigo', exact: true }).getByRole('button');
  await expect(supplier).toHaveText(['Anotar', 'Quedar debiéndole']);
  await supplier.first().click();
  await expect(page).toHaveURL(/\/nuevo\?persona=[\w-]+&tipo=salida/);
  await expect(page.getByText('Panadería El Buen Trigo').filter({ visible: true }).first()).toBeVisible();
  await go(page, `/e/${colmado}`);
  await button(page).click();
  await box(page).fill('recogida de basura del local');
  if (mobile) await expect(page.locator('.search__best .search__draw')).toBeVisible();
  const doing = page.getByRole('group', { name: 'Recogida de basura del local' }).getByRole('button');
  // Su monto cambia cada vez: no se da por hecho sin verlo, así que solo se abre.
  await expect(doing).toHaveText(['Abrir']);
  await doing.click();
  await expect(page).toHaveURL(/\/fijos\/[\w-]+$/);
  await expect(page.getByRole('button', { name: 'Pagado: Recogida de basura del local' })).toBeVisible();
  await expect(box(page)).toBeHidden();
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

test('registrar un fijo de un toque, y dos toques no lo registran dos veces', async ({ page, colmado }) => {
  // El fijo se crea aquí con su primera fecha hoy: no depende de qué día sea ni de lo que traiga el ejemplo.
  await go(page, `/e/${colmado}/por-venir/fijos`);
  await page.getByRole('button', { name: 'Nuevo fijo' }).click();
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Fumigación de prueba');
  await page.getByRole('textbox', { name: 'Monto', exact: true }).fill('640');
  await page.getByRole('textbox', { name: 'Monto', exact: true }).press('Enter');
  await expect(page.getByRole('main').getByRole('link', { name: /Fumigación de prueba/ })).toBeVisible();

  await button(page).click();
  await box(page).fill('fumigación de prueba');
  const post = actions(page, 'Fumigación de prueba').filter({ hasText: 'Pagado' });
  await expect(post).toBeVisible();
  const at = page.url();
  await post.dblclick();
  await expect(said(page, 'Fumigación de prueba, pagado: RD$640.00')).toHaveCount(1);
  await expect(box(page)).toBeHidden();
  await expect(said(page, /ya está registrada/)).toHaveCount(0);
  expect(page.url()).toBe(at);

  // En el libro quedó uno, y lo que toca ya no se ofrece.
  await button(page).click();
  await box(page).fill('fumigación de prueba');
  await expect(actions(page, 'Fumigación de prueba')).toHaveText(['Abrir']);
  await expect(page.getByRole('group', { name: 'Movimientos' }).getByRole('option')).toHaveCount(1);
});

test('cobrar y pagar desde la ficha queda en el libro', async ({ page, colmado, mobile }) => {
  const cases = [
    ['Doña Carmen', 'Cobrar', 'Cobraste RD$150.00 de Doña Carmen'],
    ['Distribuidora Sol Naciente', 'Pagar', 'Pagaste RD$150.00 a Distribuidora Sol Naciente'],
  ] as const;
  for (const [name, verb, toast] of cases) {
    const before = await owed(page, colmado, name);
    await go(page, `/e/${colmado}`);
    await button(page).click();
    await box(page).fill(name);
    // Con doble clic: el segundo no cae en la página de detrás, que ya no está tapada.
    await actions(page, name).filter({ hasText: verb }).dblclick();
    const form = sheet(page, mobile, verb);
    await expect(form.getByText(name).first()).toBeVisible();
    await expect(page).toHaveURL(/\/personas\/cobrar\?/);
    await put(page, mobile, form, '150', verb);
    await expect(said(page, `${toast}. Falta ${pesos(before - 15_000)}`)).toBeVisible();
    await owed(page, colmado, name, before - 15_000);
  }
});

test('cobrar una factura desde la ficha', async ({ page, colmado, mobile }) => {
  // En el teléfono solo lleva botones lo que se llama justo así: una factura se abre.
  test.skip(mobile);
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /^Facturas/ }).check();
  await go(page, `/e/${colmado}/facturas/nueva`);
  const task = page.getByRole('dialog');
  await task.getByRole('combobox').first().fill('Doña Carmen');
  await task.getByRole('option', { name: /^Doña Carmen/ }).first().click();
  await task.getByRole('combobox', { name: 'Descripción' }).or(task.getByRole('textbox', { name: 'Descripción' })).first().fill('Encargo de prueba');
  await task.getByRole('textbox', { name: 'Precio' }).first().fill('1200');
  await task.getByRole('button', { name: 'Emitir n.º 1' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Factura n.º 1' })).toBeVisible();
  const paper = page.url().split('#')[1]!;

  await go(page, `/e/${colmado}`);
  await button(page).click();
  await box(page).fill('factura 1');
  await page.getByRole('group', { name: 'Facturas' }).getByRole('option').first().hover();
  await page.locator('.search__side').getByRole('button', { name: 'Cobrar', exact: true }).click();
  const form = sheet(page, mobile, 'Cobrar');
  await expect(form.getByText('Factura n.º 1').first()).toBeVisible();
  await put(page, mobile, form, '500', 'Cobrar');
  await expect(said(page, /^Cobraste RD\$500\.00/)).toBeVisible();
  await go(page, paper);
  await expect(page.locator('.ppl-doc__sum')).toContainText('Cobrada en parte');
  await expect(page.locator('.ppl-doc__sum')).toContainText('700.00');
});

test('apartar desde la ficha', async ({ page, colmado: _ }) => {
  await go(page, '/');
  await page.getByRole('main').getByText('Mis finanzas', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await button(page).click();
  await box(page).fill('fondo para emergencias');
  await actions(page, 'Fondo para emergencias').filter({ hasText: 'Apartar' }).click();
  await expect(page).toHaveURL(/\/apartados\/[\w-]+\?mover=apartar/);
  const saved = page.locator('.ui-detail .ui-amount--l').first();
  const before = minorOf(await saved.innerText());
  const form = page.getByRole('form', { name: 'Apartar' });
  await form.getByRole('textbox').fill('100');
  await form.getByRole('button', { name: 'Apartar' }).click();
  await expect(said(page, 'RD$100.00 para Fondo para emergencias')).toBeVisible();
  await expect.poll(async () => minorOf(await saved.innerText())).toBe(before + 10_000);
});

test('editar desde Buscar con otra edición abierta enseña lo pedido, y pregunta si había algo escrito', async ({ page, colmado, mobile }) => {
  // En el teléfono la hoja tapa el botón de Buscar.
  test.skip(mobile);
  const note = async (concept: string) => {
    await go(page, `/e/${colmado}/nuevo?tipo=salida`);
    const form = page.getByRole('region', { name: 'Nuevo movimiento' });
    await form.getByRole('textbox', { name: 'Monto' }).fill('120');
    await form.getByRole('textbox', { name: 'Concepto' }).fill(concept);
    await form.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(form).toBeHidden();
  };
  await note('Escoba de prueba');
  await note('Cubeta de prueba');
  await go(page, `/e/${colmado}`);
  const concept = page.getByRole('textbox', { name: 'Concepto' });
  const edit = async (name: string) => {
    await button(page).click();
    await box(page).fill(name);
    await page.getByRole('group', { name: 'Movimientos' }).getByRole('option').filter({ hasText: name }).first().hover();
    await page.getByRole('complementary', { name }).getByRole('button', { name: 'Editar' }).click();
  };
  for (const name of ['Escoba de prueba', 'Cubeta de prueba', 'Escoba de prueba']) {
    await edit(name);
    await expect(concept).toHaveValue(name);
  }
  await concept.fill('Sin guardar');
  await edit('Cubeta de prueba');
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(concept).toHaveValue('Cubeta de prueba');
});

test('lo que no es de nadie no se toca: un saldo inicial no se edita ni se duplica', async ({ page, colmado: _, mobile }) => {
  test.skip(mobile);
  await button(page).click();
  await box(page).fill('saldo inicial');
  await page.getByRole('group', { name: 'Movimientos' }).getByRole('option').first().hover();
  const card = page.locator('.search__side');
  await expect(card).toContainText('Saldo inicial');
  await expect(card.getByRole('figure')).toBeVisible();
  await expect(card.getByRole('button', { name: /^(Editar|Duplicar)$/ })).toHaveCount(0);
});

test('en ancho: el puntero que cruza filas no cambia lo marcado, las clases caben y un mensaje pegado no se repite entero', async ({ page, colmado: _, mobile }) => {
  test.skip(mobile);
  await button(page).click();
  await box(page).fill('2,150');
  const rows = page.getByRole('group', { name: 'Movimientos' }).getByRole('option');
  await rows.nth(5).hover();
  const card = page.locator('.search__side');
  const edit = card.getByRole('button', { name: 'Editar' });
  await expect(edit).toBeVisible();
  await expect(marked(page)).toHaveAttribute('id', (await rows.nth(5).getAttribute('id'))!);
  const name = await card.getAttribute('aria-label');
  const id = await marked(page).getAttribute('id');
  // En línea recta hasta el botón, pasando por encima de las filas de en medio sin pararse en ninguna.
  const from = (await rows.nth(5).boundingBox())!;
  const to = (await edit.boundingBox())!;
  const [x0, y0, x1, y1] = [from.x + from.width / 2, from.y + from.height / 2, to.x + to.width / 2, to.y + to.height / 2];
  // Sin esperas entre pasos: con la máquina cargada, una espera de 30 ms ya era pararse.
  await page.mouse.move(x0, y0);
  await page.mouse.move(x1, y1, { steps: 20 });
  await expect(marked(page)).toHaveAttribute('id', id!);
  expect(await card.getAttribute('aria-label')).toBe(name);

  await box(page).fill('a');
  const kinds = page.getByRole('group', { name: 'Qué buscar' }).getByRole('button');
  await expect(kinds.nth(3)).toBeVisible();
  for (const chip of await kinds.all()) await expect(chip).toBeInViewport({ ratio: 1 });

  await box(page).fill('Hola, le paso el recibo de lo que me pidió ayer por la tarde, avíseme cuando pueda. '.repeat(8));
  const nothing = page.locator('.search__nothing');
  await expect(nothing).toBeVisible();
  expect((await nothing.innerText()).length).toBeLessThan(90);
});

test('en ancho: lo relacionado ocupa el ancho de la ficha', async ({ page, mobile }) => {
  test.skip(mobile);
  await page.goto('/');
  await page.getByRole('button', { name: 'Ver un ejemplo' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 90_000 });
  // Con el inicio ya pintado: antes, el ejemplo aún podía llevar la página de vuelta.
  await expect(page.getByRole('heading', { level: 1, name: /^Inicio de/ })).toBeAttached();
  await go(page, '/');
  await page.getByRole('main').getByText('Estudio Creativo Brisa').first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await button(page).click();
  await box(page).fill('factura 7');
  await page.getByRole('group', { name: 'Facturas' }).getByRole('option').first().hover();
  const related = page.locator('.search__related');
  await expect(related).toBeVisible();
  const [whole, mine] = [(await page.locator('.search__card').boundingBox())!.width, (await related.boundingBox())!.width];
  expect(mine).toBeGreaterThan(whole * 0.8);
});

test('con una hoja ya abierta, «Anotar» y «Transferir» desde Buscar hacen lo que dicen', async ({ page, colmado, mobile }) => {
  // En el teléfono la hoja tapa el botón de Buscar.
  test.skip(mobile);
  const open = async (text: string) => {
    await button(page).click();
    await box(page).fill(text);
  };
  await go(page, `/e/${colmado}/nuevo`);
  const concept = page.getByRole('textbox', { name: 'Concepto' });
  await expect(concept).toHaveValue('');
  await open('420 de funda');
  await option(page, 'Anotar «420 de funda»').click();
  await expect(concept).toHaveValue(/funda/i);
  await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue('420');

  await go(page, `/e/${colmado}`);
  await go(page, `/e/${colmado}/transferencia`);
  await expect(page.getByRole('region', { name: /[Tt]ransfer/ })).toBeVisible();
  await open('tarjeta de crédito');
  await page.getByRole('group', { name: 'Tarjeta de crédito', exact: true }).getByRole('button', { name: 'Pagar' }).click();
  await expect(page).toHaveURL(/\/transferencia\?hacia=/);
  await expect(page.getByRole('region', { name: /[Tt]ransfer/ })).toContainText('Tarjeta de crédito');
});
