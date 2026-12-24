// Impuestos: poner los datos fiscales, arreglar lo que falta y sacar el 606 para marcarlo.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { facturePdf, sample } from '../scripts/gen-facturas';
import { expect, go, minorOf, test, wsFromUrl } from './fixtures';
import { choose, concept, sheet as entrySheet } from './helpers';

const main = (page: Page) => page.getByRole('main');
/** La misma tarea es hoja en el teléfono y panel de detalle en escritorio. */
const sheet = (page: Page) => page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last();
/** De los espacios de ejemplo, el que declara: una empresa de servicios con sus datos fiscales puestos. */
async function studio(page: Page): Promise<string> {
  await go(page, '/');
  await main(page).getByText('Estudio Creativo Brisa, SRL', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: /Estudio Creativo Brisa/ })).toBeAttached();
  return wsFromUrl(page);
}
/** Un mes contado hacia atrás desde hoy, como lo pide la dirección. */
function monthBack(back: number) {
  const now = new Date();
  const first = new Date(now.getFullYear(), now.getMonth() - back, 1);
  const key = `${first.getFullYear()}-${String(first.getMonth() + 1).padStart(2, '0')}`;
  const end = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
  return { key, query: `periodo=${key}-01..${key}-${end}` };
}
/** Anota un movimiento de hoy con su persona, su comprobante y sus impuestos. */
async function record(page: Page, ws: string, mobile: boolean, m: { kind: 'entrada' | 'salida'; amount: string; concept: string; category?: string; contact?: string; isNew?: boolean; ncf?: string; chips?: string[] }): Promise<void> {
  await go(page, `/e/${ws}/nuevo?tipo=${m.kind}&monto=${m.amount}`);
  const form = entrySheet(page, mobile, 'Nuevo movimiento');
  await concept(form).fill(m.concept);
  if (m.category !== undefined) {
    // En el teléfono la categoría va en el estante, que vuelve al salir del concepto.
    if (mobile) await concept(form).press('Enter');
    // Las de siempre son botones; las demás salen de «Todas».
    await form.getByRole('group', { name: 'Categoría' }).getByRole('button', { name: 'Todas' }).click();
    await choose(form.getByRole('combobox', { name: 'Categoría' }), m.category);
  }
  // En el teléfono «Más datos» ocupa el sitio de las categorías: se abre con la categoría ya puesta.
  if (mobile) await form.getByRole('button', { name: 'Más datos' }).click();
  if (m.contact !== undefined) {
    const person = form.getByRole('combobox', { name: 'Cliente o proveedor' });
    await person.fill(m.contact);
    await person.press('Enter');
    // Crearla tarda un poco: hasta el aviso no está en el movimiento.
    if (m.isNew === true) await expect(page.getByText(`Se añadió «${m.contact}»`)).toBeVisible();
  }
  if (m.ncf !== undefined) await form.getByRole('textbox', { name: 'NCF' }).fill(m.ncf);
  for (const chip of m.chips ?? []) await form.getByRole('button', { name: chip, exact: true }).click();
  await form.getByRole('button', { name: `Anotar ${m.kind}`, exact: true }).click();
  await expect(form).toBeHidden();
}
/** Abre «Por arreglar» de este mes y pasa hasta ese paso de ese papel. */
async function fixStep(page: Page, ws: string, title: string | RegExp, what: string): Promise<void> {
  await go(page, `/e/${ws}/impuestos/arreglar?${monthBack(0).query}`);
  // Por su papel y no solo por la clase: mientras la hoja entra, el título está pintado pero aún no se puede preguntar
  // por él, y se pasaba de largo el paso que se buscaba.
  const heading = sheet(page).locator('.tx-fix').getByRole('heading', { level: 3 });
  const wanted = sheet(page).getByRole('heading', { name: title, exact: true });
  const paper = sheet(page).locator('.tx-fix').getByText(what).first();
  for (let i = 0; i < 20; i += 1) {
    await expect(heading).toBeVisible();
    if ((await wanted.isVisible()) && (await paper.isVisible())) return;
    await sheet(page).getByRole('button', { name: 'Luego' }).click();
  }
  await expect(wanted).toBeVisible();
}
const box = (page: Page, n: string) => main(page).locator('li.tx-box').filter({ has: page.locator('.tx-box__n', { hasText: new RegExp(`^${n}$`) }) });
const clipboard = (page: Page) => page.evaluate(() => navigator.clipboard.readText());

/** El mes pasado, que es el que se está presentando. */
async function month(page: Page, ws: string): Promise<void> {
  await go(page, `/e/${ws}/impuestos`);
  await expect(main(page).getByText('ITBIS a pagar', { exact: true })).toBeVisible();
}

test('datos fiscales: con una pieza y dos respuestas ya se sabe qué toca', async ({ page, colmado, mobile }) => {
  // Sin el módulo no hay nada de esto.
  await expect(page.getByRole('link', { name: 'Impuestos', exact: true })).toHaveCount(0);
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /Impuestos/ }).click();
  await go(page, `/e/${colmado}/impuestos`);
  await main(page).getByRole('link', { name: 'Una empresa' }).click();
  await expect(sheet(page).getByText('Compras · 606')).toBeVisible();
  await expect(sheet(page).getByText('Seguridad social · TSS')).toBeVisible();
  // Lo que toca cambia mientras se contesta.
  await sheet(page).getByRole('radio', { name: 'No', exact: true }).first().click();
  await expect(sheet(page).getByText('Seguridad social · TSS')).toHaveCount(0);
  await sheet(page).getByRole('textbox', { name: /RNC de la empresa/ }).fill('130555011');
  await sheet(page).getByRole('button', { name: 'Ver lo que me toca' }).click();
  await expect(main(page).getByRole('heading', { name: 'Lo que te toca' })).toBeVisible();
  await expect(main(page).getByRole('link', { name: /Compras · 606/ })).toBeVisible();
  // Antes del primer mes que se declara no hay nada vencido ni en cero.
  await go(page, `/e/${colmado}/impuestos?periodo=2020-01-01..2020-01-31`);
  await expect(main(page).getByText(/^Declaras desde /)).toBeVisible();
  // Una dirección escrita a mano no enseña texto de dentro.
  await go(page, `/e/${colmado}/impuestos/presentado/zzz`);
  await expect(sheet(page).getByText('Ese formulario no está en Cuadra')).toBeVisible();
  await expect(page.getByText('⟦')).toHaveCount(0);
  await go(page, `/e/${colmado}/impuestos`);
  await expect(page.getByText('Ese formulario no está en Cuadra')).toHaveCount(0);
  await expect(main(page).getByRole('heading', { name: 'Lo que te toca' })).toBeVisible();
  // Y al anotar ya se puede marcar el ITBIS: sin eso el mes saldría siempre en cero.
  await page.keyboard.press('s');
  if (mobile) await page.getByRole('button', { name: 'Más datos' }).click();
  await expect(page.getByRole('button', { name: 'ITBIS 18 %' })).toBeVisible();
});

test('por arreglar: uno tras otro sin volver a la lista, y se deshace', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await month(page, ws);
  const count = main(page).getByRole('heading', { name: /por arreglar$/ });
  const before = Number.parseInt((await count.textContent())!, 10);
  await main(page).getByRole('button', { name: 'Arreglar' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  // Se escribe de una vez: el foco está en el número y no en el título, donde la E abriría otra cosa.
  await expect(sheet(page).getByRole('textbox', { name: /Número, enlace del QR o XML/ })).toBeFocused();
  // Uno mal escrito no se guarda; el número bueno pasa solo al siguiente.
  await sheet(page).getByRole('textbox', { name: /Número, enlace del QR o XML/ }).fill('B01');
  await sheet(page).getByRole('button', { name: 'Guardar y seguir' }).click();
  await expect(sheet(page).getByText(/Un comprobante es B o E/)).toBeVisible();
  await sheet(page).getByRole('button', { name: 'No me dieron' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el RNC o la cédula', exact: true })).toBeVisible();
  await undo(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Cerrar' }).first().click();
  await expect(count).toHaveText(new RegExp(`^${before} `));
  await expect(main(page).getByRole('button', { name: 'Arreglar' })).toBeFocused();
});

test('por arreglar: el comprobante sale del PDF del proveedor, aunque pida contraseña', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await month(page, ws);
  await main(page).getByRole('button', { name: 'Arreglar' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  const now = new Date();
  const today = `${String(now.getDate()).padStart(2, '0')}-${String(now.getMonth() + 1).padStart(2, '0')}-${now.getFullYear()}`;
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), sheet(page).getByRole('button', { name: 'Elegir el XML, el PDF o la foto del QR' }).click()]);
  await chooser.setFiles({ name: 'factura.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await facturePdf(sample(today, 'E310000000481'), { password: 'clave-de-ejemplo' })) });
  const password = sheet(page).getByLabel('Contraseña del PDF');
  await password.fill('clave-de-ejemplo');
  // Enter abre el PDF y no da el paso por contestado.
  await password.press('Enter');
  await expect(sheet(page).getByRole('status').filter({ hasText: 'E310000000481' })).toBeVisible({ timeout: 30_000 });
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Guardar y seguir' }).click();
  await expect(page.getByText('Comprobante puesto')).toBeVisible();
});

test('606: arreglado, se baja con su nombre, se marca presentado y se deshace', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await month(page, ws);
  await main(page).getByRole('button', { name: 'Arreglar' }).click();
  const title = sheet(page).getByRole('heading', { level: 3 });
  // Lo que falta depende del día en que se cargó el ejemplo: se contesta lo que vaya saliendo.
  for (let step = 0; step < 6; step += 1) {
    const asked = (await title.textContent()) ?? '';
    if (asked.startsWith('Nada por arreglar')) break;
    if (asked === 'Falta el comprobante') await sheet(page).getByRole('button', { name: 'No me dieron' }).click();
    // La tarjeta viene propuesta: se guarda lo que propone.
    else if (asked === 'Falta lo que te retuvo la tarjeta') await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
    else {
      await sheet(page).getByRole('textbox').first().fill(asked === '¿Qué comprobante corrige?' ? 'B0100000777' : '130555011');
      await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
    }
    await expect(title).not.toHaveText(asked);
  }
  await expect(title).toHaveText(/^Nada por arreglar en /);
  await sheet(page).getByRole('button', { name: 'Ver Compras · 606' }).click();

  const [file] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('button', { name: 'Bajar el archivo' }).click()]);
  expect(file.suggestedFilename()).toMatch(/606.*\.txt$/i);
  const lines = readFileSync((await file.path())!, 'utf8').split('\r\n').filter(Boolean);
  expect(lines[0]).toMatch(/^606\|130555011\|\d{6}\|\d+$/);
  expect(lines).toHaveLength(Number(lines[0]!.split('|')[3]) + 1);

  await main(page).getByRole('button', { name: 'Marcar presentado' }).click();
  await sheet(page).getByRole('textbox', { name: /Número de recepción/ }).fill('E2E-606');
  await sheet(page).getByRole('button', { name: 'Marcar presentado' }).click();
  await expect(main(page).getByText(/^Presentado el /)).toBeVisible();
  await expect(main(page).getByText('n.º E2E-606')).toBeVisible();
  await undo(page).click();
  await expect(main(page).getByRole('button', { name: 'Marcar presentado' })).toBeVisible();
});

test('nada se sale de la pantalla del teléfono', async ({ page, colmado: _, mobile }) => {
  test.skip(!mobile);
  const ws = await studio(page);
  for (const path of ['', '/it1', '/606', '/607', '/608', '/ir17', '/arreglar']) {
    await go(page, `/e/${ws}/impuestos${path}`);
    await expect(main(page).getByRole('heading').first()).toBeAttached();
    await expect.poll(() => page.locator('.shell-main').evaluate((e) => e.scrollWidth - e.clientWidth), { message: path }).toBeLessThanOrEqual(1);
  }
});

test('presentado que cambia se marca otra vez desde el formulario, y un mes que no ha llegado no se ofrece', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await month(page, ws);
  await go(page, `/e/${ws}/impuestos/it1`);
  await main(page).getByRole('button', { name: 'Marcar presentado' }).click();
  // El libro da a pagar, pero lo declarado puede haber dejado saldo a favor: se anota, y es lo que arrastra el mes siguiente.
  await sheet(page).getByRole('textbox', { name: 'Saldo a favor que declaraste' }).fill('250');
  await sheet(page).getByRole('button', { name: 'Marcar presentado' }).click();
  await expect(main(page).getByText(/^Presentado el /)).toBeVisible();
  const today = new Date();
  const from = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
  await go(page, `/e/${ws}/impuestos/detras/saldo?periodo=${from}-01..${from}-${new Date(today.getFullYear(), today.getMonth() + 1, 0).getDate()}`);
  await expect(sheet(page).getByText('250.00')).toBeVisible();
  await sheet(page).getByRole('button', { name: /^Ver lo que anotaste/ }).click();
  await expect(sheet(page).getByText('Saldo a favor que declaraste')).toBeVisible();
  // Anotar lo que retuvo la tarjeta cambia la cifra presentada.
  await go(page, `/e/${ws}/impuestos/tarjeta`);
  await sheet(page).getByRole('textbox', { name: /te retuvo la tarjeta/ }).fill('100');
  await sheet(page).getByRole('button', { name: 'Guardar' }).click();
  // La hoja vuelve atrás al guardar: navegar antes de que se cierre deshacía el salto al formulario.
  await expect(page.getByRole('textbox', { name: /te retuvo la tarjeta/ })).toHaveCount(0);
  await go(page, `/e/${ws}/impuestos/it1`);
  await main(page).getByRole('button', { name: 'Marcar otra vez' }).click();
  await expect(sheet(page).getByRole('textbox', { name: /Número de recepción/ })).toBeVisible();

  await go(page, `/e/${ws}/impuestos?periodo=2030-01-01..2030-01-31`);
  await expect(main(page).getByRole('heading', { name: 'Lo que te toca' })).toBeVisible();
  await expect(main(page).getByText(/2030/)).toHaveCount(0);
});

test('una compra pagada en dos movimientos: se dice que es la misma factura, se separa y se corrige', async ({ page, colmado: _, mobile }) => {
  const ws = await studio(page);
  const rentals = async () => {
    await go(page, `/e/${ws}/impuestos/606`);
    // Tabla en escritorio, lista en el teléfono.
    const rows = main(page).locator('.tx-row, tbody tr').filter({ hasText: 'Alquiler de Equipos' });
    await expect(rows.first()).toBeVisible();
    return rows;
  };
  // Del ejemplo salen dos compras al mismo suplidor: a la segunda se le escribe el número de la primera.
  const rows = await rentals();
  const [first, second] = (await rows.allTextContents()).map((text) => /B01\d{8}/.exec(text)![0]);
  const before = await rows.count();
  await rows.nth(1).getByText(second!).click();
  await sheet(page).getByRole('button', { name: 'Editar', exact: true }).click();
  const ncf = page.getByRole('textbox', { name: /NCF/ });
  const more = page.getByRole('button', { name: 'Más datos' });
  await expect(ncf.or(more)).toBeVisible();
  if (!(await ncf.isVisible())) await more.click();
  await ncf.fill(first!);
  await page.getByRole('button', { name: /^Guardar/ }).first().click();
  await expect(ncf).toHaveCount(0);

  const repeated = sheet(page).getByRole('heading', { name: 'El comprobante está repetido' });
  const fix = async () => {
    await go(page, `/e/${ws}/impuestos/arreglar`);
    await expect(page.locator('.tx-fix h3')).toBeVisible();
    for (let i = 0; i < 8 && !(await repeated.isVisible()); i += 1) await sheet(page).getByRole('button', { name: 'Luego' }).click();
    await expect(repeated).toBeVisible();
  };
  await fix();
  await expect(sheet(page).locator('.ui-row')).toHaveCount(2);
  if (mobile) await expect.poll(() => sheet(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
  await sheet(page).getByRole('button', { name: 'Son la misma factura' }).click();
  await expect(repeated).toHaveCount(0);
  await undo(page).click();
  await expect(repeated).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Son la misma factura' }).click();
  await expect(repeated).toHaveCount(0);

  // En el 606 es un solo renglón, y la ficha dice con cuál va.
  const united = await rentals();
  await expect(united).toHaveCount(before - 1);
  await united.filter({ hasText: first! }).getByText(first!).click();
  const same = sheet(page).getByRole('list', { name: 'Misma factura' });
  await same.getByRole('button', { name: /^Separar/ }).click();
  await expect(same).toHaveCount(0);
  await undo(page).click();
  await expect(same).toBeVisible();
  await same.getByRole('button', { name: /^Separar/ }).click();
  await expect(same).toHaveCount(0);

  await fix();
  await sheet(page).getByRole('button', { name: 'Corregir un número' }).click();
  await sheet(page).getByRole('radio').last().check();
  await sheet(page).getByRole('textbox', { name: /Número correcto/ }).fill(second!);
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  await expect(repeated).toHaveCount(0);
  await expect((await rentals()).filter({ hasText: second! })).toHaveCount(1);
});

test('con los datos del comprobante abiertos, un Deshacer no se pisa al guardar', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await go(page, `/e/${ws}/impuestos/606`);
  await main(page).locator('.tx-row, tbody tr').filter({ hasText: 'Alquiler de Equipos' }).first().getByText(/B01\d{8}/).click();
  const open = sheet(page).getByRole('link', { name: /ITBIS, propina y más/ });
  const tip = page.getByRole('textbox', { name: 'Propina legal' });
  const save = page.getByRole('button', { name: 'Guardar', exact: true });
  const none = /^(0(\.00)?)?$/;
  await open.click();
  await tip.fill('10');
  await save.click();
  await expect(tip).toHaveCount(0);
  await open.click();
  await expect(tip).toHaveValue(/^10(\.00)?$/);
  // Se deshace con la hoja otra vez abierta: enseña lo de ahora, y guardar otra cosa no devuelve la propina.
  await undo(page).click();
  await expect(tip).toHaveValue(none);
  await page.getByRole('textbox', { name: 'Selectivo al consumo' }).fill('5');
  await save.click();
  await expect(tip).toHaveCount(0);
  await open.click();
  await expect(tip).toHaveValue(none);
});

test('el 609 sin pagos al exterior se da por hecho con decirlo, y se deshace', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await go(page, `/e/${ws}/ajustes/impuestos`);
  await main(page).getByRole('radiogroup', { name: '¿Pagas servicios a alguien de fuera del país?' }).getByRole('radio', { name: 'Sí', exact: true }).click();
  await expect(page.getByText(/^Datos fiscales guardados/).first()).toBeVisible();
  await month(page, ws);
  await go(page, `/e/${ws}/impuestos/609`);
  await expect(main(page).getByText('Este mes no hace falta presentarlo')).toBeVisible();
  await main(page).getByRole('button', { name: 'No me toca este mes' }).click();
  await expect(main(page).getByText('No tocaba este mes')).toBeVisible();
  await undo(page).click();
  await expect(main(page).getByRole('button', { name: 'No me toca este mes' })).toBeVisible();
});

test('607 con solo facturas de consumo: no va en cero, se escriben los totales y se marca', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /Impuestos/ }).click();
  await go(page, `/e/${colmado}/impuestos`);
  await main(page).getByRole('link', { name: 'Una empresa' }).click();
  await sheet(page).getByRole('textbox', { name: /RNC de la empresa/ }).fill('130555011');
  await sheet(page).getByRole('button', { name: 'Ver lo que me toca' }).click();
  await expect(main(page).getByRole('heading', { name: 'Lo que te toca' })).toBeVisible();
  await go(page, `/e/${colmado}/impuestos/607`);
  await expect(main(page).getByText('Declara en cero en tu Oficina Virtual')).toBeVisible();

  // Se declara desde este mes: la venta de hoy ya entra.
  await go(page, `/e/${colmado}/nuevo?tipo=entrada&monto=1180`);
  const form = entrySheet(page, mobile, 'Nuevo movimiento');
  await concept(form).fill('Venta del día');
  if (mobile) await form.getByRole('button', { name: 'Más datos' }).click();
  await form.getByRole('button', { name: 'ITBIS 18 %' }).click();
  await form.getByRole('textbox', { name: /^Comprobante/ }).fill('B0200000001');
  await form.getByRole('button', { name: 'Anotar entrada', exact: true }).click();
  await expect(form).toBeHidden();

  await go(page, `/e/${colmado}/impuestos/607`);
  await expect(main(page).getByText('Escribe las facturas de consumo en tu Oficina Virtual')).toBeVisible();
  await expect(main(page).getByText('Declara en cero en tu Oficina Virtual')).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: 'Bajar el archivo' })).toHaveCount(0);
  await main(page).getByRole('button', { name: 'Marcar presentado', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Marcar presentado', exact: true }).click();
  await expect(main(page).getByText(/^Presentado el /)).toBeVisible();
});

test('cada casilla enseña lo que se escribe en ella, y solo esas se copian', async ({ page, context, colmado: _ }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const ws = await studio(page);
  const last = monthBack(1);
  await go(page, `/e/${ws}/impuestos/ir17?${last.query}`);
  // En un concepto del IR-17 va el monto imponible; el impuesto se ve al lado y lo calcula el formulario.
  const fees = box(page, '2');
  const base = minorOf(await fees.locator('.ui-amount').innerText());
  const tax = minorOf((await fees.locator('.tx-box__meta').innerText()).replace(/^.*sale /s, ''));
  expect(Math.abs(Math.round(base * 0.15) - tax)).toBeLessThanOrEqual(6);
  await fees.getByRole('button', { name: /^Copiar Honorarios/ }).click();
  expect(await clipboard(page)).toBe((base / 100).toFixed(2));
  const total = box(page, '37');
  await expect(total.locator('.ui-amount')).toBeVisible();
  await expect(total.getByRole('button')).toHaveCount(0);

  // Del IT-1, el ITBIS pagado se escribe en el Anexo A, columna por columna; las casillas 22 a 24 se llenan solas.
  await go(page, `/e/${ws}/impuestos/it1?${last.query}`);
  const paid = box(page, 'A51');
  await expect(paid.getByRole('button', { name: /, Servicios$/ })).toBeVisible();
  const vat = minorOf(await paid.locator('.ui-amount').innerText());
  await paid.getByRole('button', { name: /, Servicios$/ }).click();
  expect(await clipboard(page)).toBe((vat / 100).toFixed(2));
  await expect(box(page, '23').locator('.ui-amount')).toBeVisible();
  await expect(box(page, '23').getByRole('button')).toHaveCount(0);
  await expect(box(page, 'A56').getByRole('button')).toHaveCount(0);
});

test('lo declarado se ve cuando hoy saldría otra cifra, y volver a marcar empieza por ello', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  const last = monthBack(1);
  const before = monthBack(2);
  const mark = () => sheet(page).getByRole('button', { name: 'Marcar presentado' }).click();
  await go(page, `/e/${ws}/impuestos/presentado/it1?${last.query}&de=${last.key}`);
  await mark();
  await expect(sheet(page).getByRole('button', { name: 'Marcar presentado' })).toHaveCount(0);
  // El mes anterior se rectifica con saldo a favor: el siguiente, ya presentado, daría otra cifra.
  await go(page, `/e/${ws}/impuestos/presentado/it1?${before.query}&de=${before.key}&otra=1`);
  const reference = sheet(page).getByRole('textbox', { name: /Número de recepción/ });
  await expect(reference).not.toHaveValue('');
  const receipt = await reference.inputValue();
  await sheet(page).getByRole('textbox', { name: 'Saldo a favor que declaraste' }).fill('5000');
  await mark();
  await expect(sheet(page).getByRole('button', { name: 'Marcar presentado' })).toHaveCount(0);

  await go(page, `/e/${ws}/impuestos?${last.query}`);
  await expect(main(page).getByRole('link', { name: /^Declaraste un total de RD\$/ })).toBeVisible();
  await go(page, `/e/${ws}/impuestos/it1?${last.query}`);
  await expect(main(page).getByText(/^Declaraste un total a pagar de .*; hoy da /)).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Lo presenté otra vez' })).toBeVisible();

  // Volver a marcar el anterior empieza por lo declarado, y lo que da hoy el libro se pone con un toque.
  await go(page, `/e/${ws}/impuestos/presentado/it1?${before.query}&de=${before.key}&otra=1`);
  const credit = sheet(page).getByRole('textbox', { name: 'Saldo a favor que declaraste' });
  await expect(credit).toHaveValue(/^5,?000(\.00)?$/);
  await expect(reference).toHaveValue(receipt);
  const todays = minorOf(await sheet(page).getByText(/^Tu libro da hoy /).innerText());
  await sheet(page).getByRole('button', { name: 'Usar esa cifra' }).click();
  await expect.poll(async () => Number((await credit.inputValue()).replace(/,/g, '')) * 100).toBe(todays);
  await credit.fill('5000');
  await reference.fill(`${receipt}-R`);
  await mark();
  await expect(sheet(page).getByRole('button', { name: 'Marcar presentado' })).toHaveCount(0);
  await go(page, `/e/${ws}/impuestos/presentado/it1?${before.query}&de=${before.key}`);
  await expect(sheet(page).getByText(`${receipt}-R`)).toBeVisible();
  await expect(sheet(page).getByText('5,000.00')).toBeVisible();

  // Deshecho con la hoja cerrada: al volver a abrirla no arranca con lo que ya no está declarado.
  await go(page, `/e/${ws}/impuestos/it1?${before.query}`);
  await undo(page).click();
  await expect(main(page).getByText(`n.º ${receipt}`, { exact: true })).toBeVisible();
  await go(page, `/e/${ws}/impuestos/presentado/it1?${before.query}&de=${before.key}&otra=1`);
  await expect(reference).toHaveValue(receipt);
});

test('pago al exterior: se pregunta el concepto, y el documento que había vuelve al deshacer', async ({ page, colmado: _, mobile }) => {
  // Anota a mano y recorre varias pantallas: con la máquina cargada no le cabe el plazo de siempre.
  test.slow();
  const ws = await studio(page);
  await record(page, ws, mobile, { kind: 'salida', amount: '10000', concept: 'Anuncios en internet', contact: 'Publicidad de Fuera', isNew: true, ncf: 'B1700000001', chips: ['Retención de ISR 15 %'] });
  // Primero el tipo de gasto del 606, con el propuesto; detrás salen los datos de fuera.
  await fixStep(page, ws, /^¿Qué tipo de gasto/, 'Anuncios en internet');
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  // Con lo anterior ya guardado: si no, se vuelve a ver el paso viejo.
  await expect(page.getByText(/ya tiene su tipo/)).toBeVisible();
  await fixStep(page, ws, 'Faltan los datos del pago al exterior', 'Anuncios en internet');
  const concept = sheet(page).getByRole('combobox', { name: 'Para el IR-17, fue' });
  await expect(concept).toBeVisible();
  await choose(sheet(page).getByRole('combobox', { name: 'País de a quien le pagaste' }), 'Estados Unidos');
  await choose(sheet(page).getByRole('combobox', { name: 'Qué le pagaste' }), 'Publicidad');
  await sheet(page).getByRole('textbox', { name: /Número fiscal de Publicidad de Fuera/ }).fill('XK1234567');
  // No se da por contestado: sin concepto no se guarda, que caería en la casilla del 27 %.
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  await expect(sheet(page).getByText('Elige a qué corresponde lo retenido.')).toBeVisible();
  await choose(concept, 'Programas, publicidad');
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  await expect(page.getByText('Datos del pago al exterior guardados')).toBeVisible();
  await go(page, `/e/${ws}/impuestos/ir17?${monthBack(0).query}`);
  await expect(box(page, '23').locator('.ui-amount')).toContainText('11,764.70');

  // Una compra en el país a quien tiene un pasaporte pide su RNC; deshacerlo le devuelve el pasaporte.
  await record(page, ws, mobile, { kind: 'salida', amount: '1180', concept: 'Compra con crédito fiscal', contact: 'Publicidad de Fuera', ncf: 'B0100000991' });
  await fixStep(page, ws, 'Falta el RNC o la cédula', 'Compra con crédito fiscal');
  const taxId = sheet(page).getByRole('textbox', { name: /^RNC o cédula de / });
  await taxId.fill('101000007');
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  await expect(page.getByText('Documento guardado')).toBeVisible();
  await undo(page).click();
  await go(page, `/e/${ws}/personas`);
  await main(page).getByText('Publicidad de Fuera').first().click();
  await expect(sheet(page).or(main(page)).getByText('XK1234567').first()).toBeVisible();
});

/** En Cierres, elige hasta qué día y pulsa cerrar. La fecha es una ficha: al tocarla se abre el calendario, con su casilla. */
async function closeUntil(page: Page, day: Date): Promise<void> {
  await main(page).getByRole('button', { name: /^Cerrar hasta el día/ }).click();
  const typed = page.getByRole('dialog', { name: 'Cerrar hasta el día' }).getByRole('textbox', { name: 'Escribir la fecha' });
  await typed.fill(`${day.getDate()}/${day.getMonth() + 1}/${day.getFullYear()}`);
  await typed.press('Enter');
  await main(page).getByRole('button', { name: /^Cerrar (?!hasta )/ }).click();
}

test('deshacer un comprobante electrónico quita también el ITBIS que puso', async ({ page, colmado: _, mobile }) => {
  // Anota a mano y recorre varias pantallas: con la máquina cargada no le cabe el plazo de siempre.
  test.slow();
  const ws = await studio(page);
  // Con tipo de gasto en la categoría, la compra sin ITBIS anotado ya pide su comprobante: ahí se pega el XML.
  await go(page, `/e/${ws}/ajustes/impuestos/tipos`);
  await choose(main(page).getByRole('combobox', { name: 'Tipo de Materiales de oficina' }), 'Trabajos');
  await record(page, ws, mobile, { kind: 'salida', amount: '11800', concept: 'Compra con factura electrónica', category: 'Materiales de oficina' });
  const thisMonth = () => go(page, `/e/${ws}/impuestos?${monthBack(0).query}`);
  await thisMonth();
  const advanced = page.locator('.tx-sum li', { hasText: 'Pagaste en compras' });
  const figure = async () => ((await advanced.count()) === 0 ? 0 : Math.abs(minorOf((await advanced.textContent())!)));
  await expect(page.locator('.tx-sum')).toBeAttached();
  const before = await figure();
  await fixStep(page, ws, 'Falta el comprobante', 'Compra con factura electrónica');
  const today = new Date();
  const date = `${String(today.getDate()).padStart(2, '0')}-${String(today.getMonth() + 1).padStart(2, '0')}-${today.getFullYear()}`;
  const ecf = `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>31</TipoeCF><eNCF>E310000000001</eNCF><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago></IdDoc><Emisor><RNCEmisor>101000007</RNCEmisor><RazonSocialEmisor>Almacén Ficticio SRL</RazonSocialEmisor><FechaEmision>${date}</FechaEmision></Emisor><Comprador><RNCComprador>130555011</RNCComprador></Comprador><Totales><MontoGravadoTotal>10000.00</MontoGravadoTotal><MontoGravadoI1>10000.00</MontoGravadoI1><ITBIS1>18</ITBIS1><TotalITBIS>1800.00</TotalITBIS><TotalITBIS1>1800.00</TotalITBIS1><MontoTotal>11800.00</MontoTotal></Totales></Encabezado><DetallesItems><Item><NumeroLinea>1</NumeroLinea><IndicadorFacturacion>1</IndicadorFacturacion><NombreItem>Artículo de ejemplo</NombreItem><IndicadorBienoServicio>1</IndicadorBienoServicio><CantidadItem>1</CantidadItem><PrecioUnitarioItem>10000.00</PrecioUnitarioItem><MontoItem>10000.00</MontoItem></Item></DetallesItems></ECF>`;
  await sheet(page).getByRole('textbox', { name: /Número, enlace del QR o XML/ }).fill(ecf);
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  await expect(page.getByText('Comprobante puesto')).toBeVisible();
  // Quedan otros pasos y el mes de detrás no es este: se vuelve a él, con el aviso todavía a mano.
  await thisMonth();
  await expect.poll(figure).toBe(before + 180_000);
  await undo(page).click();
  await expect.poll(figure).toBe(before);
});

test('en un periodo cerrado no se ofrece anular números, y el saldo inicial se ve bloqueado', async ({ page, colmado: _, mobile }) => {
  // Anota a mano y recorre varias pantallas: con la máquina cargada no le cabe el plazo de siempre.
  test.slow();
  const ws = await studio(page);
  await record(page, ws, mobile, { kind: 'entrada', amount: '1000', concept: 'Venta especial primera', ncf: 'B1400000001' });
  await record(page, ws, mobile, { kind: 'entrada', amount: '1000', concept: 'Venta especial tercera', ncf: 'B1400000003' });
  await go(page, `/e/${ws}/cierres`);
  await closeUntil(page, new Date());
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(main(page).getByText(/^Cerrado: /)).toBeVisible();

  await fixStep(page, ws, 'Faltan números tuyos en la secuencia', 'B1400000002');
  await expect(sheet(page).getByText('Va al 608 de un periodo cerrado: ya no cambia.')).toBeVisible();
  // Ni se anula ni se abre la venta de al lado, que no es lo que falta.
  await expect(sheet(page).getByRole('button', { name: /^(Anular|Abrir)/ })).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'Ver los cierres' }).click();
  await expect(page).toHaveURL(new RegExp(`#/e/${ws}/cierres`));

  // Con el primer mes declarado ya cerrado, ni él ni el saldo con el que se empezó se tocan.
  await go(page, `/e/${ws}/ajustes/impuestos`);
  await expect(main(page).getByRole('textbox', { name: 'Saldo a favor del ITBIS al empezar' })).not.toBeEditable();
  await expect(main(page).getByText('Va con el primer mes, que ya cerraste.')).toBeVisible();
  await main(page).getByRole('button', { name: 'Ver los cierres' }).click();
  await expect(page).toHaveURL(new RegExp(`#/e/${ws}/cierres`));
});

test('con el mes del comprobante cerrado, su hoja sale bloqueada aunque el movimiento sea de un mes abierto', async ({ page, colmado: _, mobile }) => {
  // Anota a mano y recorre varias pantallas: con la máquina cargada no le cabe el plazo de siempre.
  test.slow();
  const ws = await studio(page);
  await go(page, `/e/${ws}/ajustes/impuestos/tipos`);
  await choose(main(page).getByRole('combobox', { name: 'Tipo de Materiales de oficina' }), 'Trabajos');
  await record(page, ws, mobile, { kind: 'salida', amount: '11800', concept: 'Compra pagada tarde', category: 'Materiales de oficina' });
  // La factura es del mes pasado y se pagó hoy.
  const now = new Date();
  const last = new Date(now.getFullYear(), now.getMonth(), 0);
  const two = (n: number) => String(n).padStart(2, '0');
  const ecf = `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>31</TipoeCF><eNCF>E310000000002</eNCF><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago></IdDoc><Emisor><RNCEmisor>101000007</RNCEmisor><RazonSocialEmisor>Almacén Ficticio SRL</RazonSocialEmisor><FechaEmision>15-${two(last.getMonth() + 1)}-${last.getFullYear()}</FechaEmision></Emisor><Comprador><RNCComprador>130555011</RNCComprador></Comprador><Totales><MontoGravadoTotal>10000.00</MontoGravadoTotal><MontoGravadoI1>10000.00</MontoGravadoI1><ITBIS1>18</ITBIS1><TotalITBIS>1800.00</TotalITBIS><TotalITBIS1>1800.00</TotalITBIS1><MontoTotal>11800.00</MontoTotal></Totales></Encabezado><DetallesItems><Item><NumeroLinea>1</NumeroLinea><IndicadorFacturacion>1</IndicadorFacturacion><NombreItem>Artículo de ejemplo</NombreItem><IndicadorBienoServicio>1</IndicadorBienoServicio><CantidadItem>1</CantidadItem><PrecioUnitarioItem>10000.00</PrecioUnitarioItem><MontoItem>10000.00</MontoItem></Item></DetallesItems></ECF>`;
  await fixStep(page, ws, 'Falta el comprobante', 'Compra pagada tarde');
  await sheet(page).getByRole('textbox', { name: /Número, enlace del QR o XML/ }).fill(ecf);
  await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
  await expect(page.getByText('Comprobante puesto')).toBeVisible();

  await go(page, `/e/${ws}/cierres`);
  await closeUntil(page, last);
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(main(page).getByText(/^Cerrado: /)).toBeVisible();

  await go(page, `/e/${ws}/movimientos`);
  await main(page).getByText('Compra pagada tarde').first().click();
  // La ficha dice por qué el monto ya no cambia, antes de intentarlo.
  await expect(sheet(page).getByText(/Su comprobante se informa en .+, que está cerrado\./)).toBeVisible();
  await sheet(page).getByRole('link', { name: /ITBIS, propina y más/ }).click();
  const tip = page.getByRole('textbox', { name: 'Propina legal' });
  await expect(tip).not.toBeEditable();
  await expect(page.getByRole('textbox', { name: 'ITBIS de la factura' })).not.toBeEditable();
  await expect(page.getByText(/^Se informa en .+, que está cerrado\.$/)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Guardar', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Ver los cierres' }).click();
  await expect(page).toHaveURL(new RegExp(`#/e/${ws}/cierres`));
});

test('con los datos ya puestos, la dirección del alta lleva a sus ajustes y no los pisa', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await go(page, `/e/${ws}/impuestos/datos?como=company`);
  await expect(page).toHaveURL(new RegExp(`#/e/${ws}/ajustes/impuestos`));
  await expect(main(page).getByRole('radiogroup', { name: '¿Tienes empleados?' }).getByRole('radio', { name: 'Sí', exact: true })).toBeChecked();
});
