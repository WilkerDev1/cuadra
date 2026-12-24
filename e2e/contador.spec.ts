// Lo que hace un contador y lo que ve su cliente: cambiar en bloque, revisar una copia del libro, devolverla y cerrar el mes.
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { BrowserContext, Page, PlaywrightWorkerArgs } from '@playwright/test';
import { expect, findChromium, go, test, wsFromUrl } from './fixtures';
import { enablePassword, PASSWORD } from './helpers';

/** El parámetro `f` de Movimientos: el filtro en JSON y base64url. */
const f = (filter: object) => Buffer.from(JSON.stringify(filter)).toString('base64url');

async function choose(page: Page, field: RegExp, option: string): Promise<void> {
  const box = page.getByRole('combobox', { name: field });
  await box.fill(option);
  await page.getByRole('option', { name: option }).first().click();
}

async function openFile(page: Page, file: string): Promise<void> {
  await go(page, '/abrir');
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles(file);
}

async function download(page: Page, button: string): Promise<string> {
  const [file] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), page.getByRole('button', { name: button, exact: true }).click()]);
  const path = join(test.info().outputDir, file.suggestedFilename());
  await file.saveAs(path);
  return path;
}

/** Otro equipo, con su propia base: la oficina del contador. */
async function openOffice(playwright: PlaywrightWorkerArgs['playwright'], baseURL: string | undefined): Promise<{ office: BrowserContext; close: () => Promise<void> }> {
  const dir = mkdtempSync(join(tmpdir(), 'cuadra-e2e-'));
  const executablePath = findChromium();
  const office = await playwright.chromium.launchPersistentContext(dir, {
    ...(executablePath !== undefined ? { executablePath } : {}),
    headless: true,
    viewport: { width: 1440, height: 900 },
    locale: 'es-DO',
    timezoneId: 'America/Santo_Domingo',
    acceptDownloads: true,
    ...(baseURL ? { baseURL } : {}),
  });
  await office.addInitScript(() => Object.defineProperty(window, 'showSaveFilePicker', { value: undefined, configurable: true }));
  return {
    office,
    close: async () => {
      await office.close();
      rmSync(dir, { recursive: true, force: true });
    },
  };
}

test('marcar lo que se ve, cambiarlo de una vez y deshacerlo', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/movimientos?periodo=this_year&f=${f({ text: 'hielo' })}`);
  // Las filas de Movimientos: Inicio, que sigue a la vista un instante, también tiene las suyas.
  await expect(page.locator('.lg [data-row]').first()).toBeVisible();
  // Con el teclado vale en cualquier ancho: baja a la primera fila y marca todo.
  await page.keyboard.press('j');
  await page.keyboard.press('Control+a');
  await expect(page.getByRole('status').filter({ hasText: /marcados/ })).toBeVisible();
  await page.getByRole('toolbar', { name: 'Acciones sobre lo marcado' }).getByRole('button', { name: 'Categoría', exact: true }).click();
  // Hoja en el teléfono, panel al lado en escritorio.
  const sheet = page.getByRole('dialog', { name: 'Cambiar categoría' }).or(page.getByRole('region', { name: 'Cambiar categoría' }));
  await choose(page, /Pasar a/, 'Otros ingresos');
  await sheet.getByRole('button', { name: /^Cambiar \d/ }).click();
  await expect(sheet).toBeHidden();
  const toast = page.getByText(/movimientos cambiados a Otros ingresos/).first();
  await expect(toast).toBeVisible();
  await page.getByRole('button', { name: 'Deshacer' }).first().click();
  await go(page, `/e/${colmado}/historial`);
  await expect(page.getByText(/Se cambi(ó|aron) .* a «.*Otros.*»/).first()).toBeVisible();
  await expect(page.getByText(/Se deshizo un cambio en/).first()).toBeVisible();
});

test('el libro va al contador, vuelve con cambios y una pregunta, y el cliente los acepta', async ({ page, colmado, mobile, playwright, viewport, baseURL }) => {
  test.setTimeout(300_000);
  await go(page, '/respaldo');
  const book = await download(page, 'Descargar respaldo');
  expect(book).toMatch(/\.zip$/);

  const { office, close } = await openOffice(playwright, baseURL);
  let review: string;
  try {
    // La oficina abre el libro: es el mismo espacio, marcado como copia.
    const desk = office.pages()[0] ?? (await office.newPage());
    await openFile(desk, book);
    await desk.getByRole('button', { name: /Colmado La Esquina/ }).click();
    await desk.getByRole('button', { name: 'Abrir como copia' }).click();
    await desk.waitForURL(/#\/e\/[^/]+$/, { timeout: 90_000 });
    expect(wsFromUrl(desk)).toBe(colmado);
    await expect(desk.getByText('Copia para revisar')).toBeVisible();

    // Con el teclado, desde la tabla: pregunta por uno y cambia otro.
    await go(desk, `/e/${colmado}/movimientos?periodo=this_year&f=${f({ kinds: ['expense'] })}`);
    await desk.getByRole('button', { name: 'Ver en tabla' }).click();
    const rows = desk.locator('a.lg-t__link');
    await rows.nth(1).focus();
    await desk.keyboard.press('q');
    await desk.getByRole('button', { name: '¿Tienes el comprobante?' }).click();
    await desk.getByRole('button', { name: 'Dejar pregunta' }).click();
    // En ancho la pregunta es un panel, no un diálogo: se espera a que se vaya antes de tocar otra fila.
    await expect(desk.getByRole('button', { name: 'Dejar pregunta' })).toBeHidden();
    // Una compra: lo que haya en la tercera fila depende del día, y puede llevar ya la categoría nueva.
    await rows.filter({ hasText: /^Compra de mercancía/ }).first().focus();
    await desk.keyboard.press('c');
    // Quien va con el teclado escribe la categoría sin buscar el campo; con el dedo no se saca el teclado encima.
    if (!mobile) await expect(desk.getByRole('combobox', { name: /Pasar a/ })).toBeFocused();
    await choose(desk, /Pasar a/, 'Transporte y combustible');
    await desk.keyboard.press('Control+Enter');
    // «Hay cambios sin devolver» ya lo decía la pregunta: el que avisa de que el cambio entró es este.
    await expect(desk.getByText('1 movimiento cambiado a Transporte y combustible')).toBeVisible();
    await expect(desk.getByText('Hay cambios sin devolver')).toBeVisible();

    await go(desk, `/e/${colmado}/devolver`);
    await desk.getByRole('textbox', { name: 'Tu nombre' }).fill('Oficina Ejemplo');
    await desk.getByRole('textbox', { name: 'Contraseña del archivo' }).fill('clave de prueba');
    review = await download(desk, 'Guardar archivo');
  } finally {
    await close();
  }

  // El cliente lo abre, ve el cambio y lo acepta.
  await page.setViewportSize(viewport ?? { width: 390, height: 844 });
  await openFile(page, review);
  await page.getByLabel('Contraseña del archivo').fill('clave de prueba');
  await page.getByRole('button', { name: 'Abrir', exact: true }).click();
  await expect(page.getByRole('heading', { name: /1 cambio de Oficina Ejemplo/ })).toBeVisible();
  await page.getByRole('button', { name: 'Aplicar 1 cambio' }).click();
  await expect(page.getByRole('heading', { name: '1 cambio aplicado' })).toBeVisible();

  // Y contesta de un toque.
  await page.getByRole('button', { name: 'Contestar 1 pregunta' }).click();
  const card = page.getByRole('article', { name: '¿Tienes el comprobante?' });
  await card.getByRole('textbox', { name: 'Respuesta' }).fill('Está en la caja de facturas');
  await card.getByRole('button', { name: 'Contestar', exact: true }).click();
  // La tarjeta se queda con la respuesta puesta, lista para cerrarla.
  await expect(card.getByText('Está en la caja de facturas')).toBeVisible();
  await expect(card.getByRole('button', { name: /^Cerrar: / })).toBeVisible();
});

test('un libro con contraseña también se abre como copia', async ({ page, colmado, playwright, baseURL }) => {
  test.setTimeout(180_000);
  await enablePassword(page);
  await go(page, '/respaldo');
  const book = await download(page, 'Descargar respaldo');
  expect(book).toMatch(/\.cuadra$/);
  const { office, close } = await openOffice(playwright, baseURL);
  try {
    const desk = office.pages()[0] ?? (await office.newPage());
    await openFile(desk, book);
    const password = desk.getByLabel('Contraseña del archivo');
    await password.fill('no es esta');
    await desk.getByRole('button', { name: 'Abrir', exact: true }).click();
    await expect(desk.getByText('Contraseña incorrecta.')).toBeVisible();
    await password.fill(PASSWORD);
    await desk.getByRole('button', { name: 'Abrir', exact: true }).click();
    await desk.getByRole('button', { name: /Colmado La Esquina/ }).click();
    await desk.getByRole('button', { name: 'Abrir como copia' }).click();
    await desk.waitForURL(/#\/e\/[^/]+$/, { timeout: 90_000 });
    expect(wsFromUrl(desk)).toBe(colmado);
    await expect(desk.getByText('Copia para revisar')).toBeVisible();
  } finally {
    await close();
  }
});

test('cerrar el mes con pendientes y reabrirlo', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/cierres`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: /^Cerrar (con \d+ pendientes?|\w+)$/ }).click();
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(main.getByText(/^Cerrado: /)).toBeVisible();
  await main.getByRole('button', { name: 'Ver el cierre' }).click();
  await page.getByRole('button', { name: 'Reabrir', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: /^Reabrir / });
  await dialog.getByRole('textbox', { name: 'Motivo' }).fill('Llegó una factura');
  await dialog.getByRole('button', { name: 'Reabrir', exact: true }).click();
  await expect(page.getByText(/^Reabierto el .*Llegó una factura/)).toBeVisible();
});
