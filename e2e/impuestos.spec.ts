// Impuestos: poner los datos fiscales, arreglar lo que falta y sacar el 606 para marcarlo.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';
import { sheet as entrySheet } from './helpers';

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
  if (mobile) await page.getByRole('button', { name: 'Más campos' }).click();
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

test('con la letra al doble, nada se sale de la pantalla del teléfono', async ({ page, colmado: _, mobile }) => {
  test.skip(!mobile);
  const ws = await studio(page);
  const size = page.viewportSize()!;
  for (const path of ['', '/it1', '/606', '/607', '/608', '/ir17', '/arreglar']) {
    await go(page, `/e/${ws}/impuestos${path}`);
    await page.reload();
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    // Chromium no vuelve a medir las consultas de contenedor por cambiar la letra a mitad: hay que moverle el ancho.
    await page.setViewportSize({ ...size, width: size.width - 1 });
    await page.setViewportSize(size);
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
  const more = page.getByRole('button', { name: 'Más campos' });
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
  if (mobile) {
    await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
    await expect.poll(() => sheet(page).evaluate((e) => e.scrollWidth - e.clientWidth)).toBeLessThanOrEqual(1);
    await fix();
  }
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
  await form.getByRole('textbox', { name: 'Concepto' }).fill('Venta del día');
  if (mobile) await form.getByRole('button', { name: 'Más campos' }).click();
  await form.getByRole('button', { name: 'ITBIS 18 %' }).click();
  await form.getByRole('textbox', { name: /^Comprobante/ }).fill('B0200000001');
  await form.getByRole('button', { name: mobile ? 'Anotar entrada' : 'Guardar', exact: true }).click();
  await expect(form).toBeHidden();

  await go(page, `/e/${colmado}/impuestos/607`);
  await expect(main(page).getByText('Escribe las facturas de consumo en tu Oficina Virtual')).toBeVisible();
  await expect(main(page).getByText('Declara en cero en tu Oficina Virtual')).toHaveCount(0);
  await expect(main(page).getByRole('button', { name: 'Bajar el archivo' })).toHaveCount(0);
  await main(page).getByRole('button', { name: 'Marcar presentado', exact: true }).click();
  await sheet(page).getByRole('button', { name: 'Marcar presentado', exact: true }).click();
  await expect(main(page).getByText(/^Presentado el /)).toBeVisible();
});
