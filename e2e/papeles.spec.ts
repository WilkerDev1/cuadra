// Papeles sin IA: una factura electrónica desde la foto de su QR y el estado de cuenta del banco en PDF. Todo en el
// aparato: ninguna prueba deja salir una petición a otro sitio.
import type { Page } from '@playwright/test';
import { broken, longPaper, makePdf, PAPERS, type Paper } from '../scripts/gen-estados';
import { invoicePhoto, type Invoice } from './factura';
import { expect, go, test } from './fixtures';
import { fillDate, sheet } from './helpers';

const DAY = 86_400_000;
const LOCAL = new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', day: '2-digit', month: '2-digit', year: 'numeric' });
/** Hace `n` días, `23-12-2026`. */
const ago = (n: number): string => LOCAL.format(new Date(Date.now() - n * DAY)).replaceAll('/', '-');

const READERS = /lector-pdf|pdf\.worker|qr\.worker|zxing_reader/;

/** Lo que la página pide desde aquí. Al terminar, nada puede haber ido a otro servidor. */
function watchRequests(page: Page): string[] {
  const seen: string[] = [];
  page.context().on('request', (r) => seen.push(r.url()));
  return seen;
}
const outside = (urls: readonly string[]) => urls.filter((u) => /^https?:/.test(u) && !u.startsWith('http://127.0.0.1:'));

/** Los movimientos con ese texto, como lo guarda la dirección. */
const textFilter = (text: string): string => Buffer.from(JSON.stringify({ text })).toString('base64url');

async function openNew(page: Page, ws: string) {
  await go(page, `/e/${ws}/nuevo?tipo=salida`);
  await expect(page.locator('[data-receipt]').first()).toBeAttached();
}
async function addPhoto(page: Page, invoice: Invoice, name = 'factura.png') {
  await page.locator('[data-receipt]').first().setInputFiles({ name, mimeType: 'image/png', buffer: await invoicePhoto(page.context(), invoice) });
}
const save = (page: Page, mobile: boolean) => page.getByRole('button', { name: mobile ? 'Anotar salida' : 'Guardar', exact: true });

async function openStatement(page: Page, ws: string, name: string, bytes: Uint8Array, mimeType = 'application/pdf') {
  // De la misma pantalla a sí misma no se navega: se sale antes.
  await go(page, `/e/${ws}`);
  await go(page, `/e/${ws}/importar`);
  const task = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), task.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles({ name, mimeType, buffer: Buffer.from(bytes) });
  return task;
}
const linesOf = (p: Paper): number => p.truth[0]!.lines.length;

test('sin conexión, una factura se anota desde su foto y queda con su comprobante y su foto', async ({ page, context, colmado, mobile }) => {
  const seen = watchRequests(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 20_000 }).toBe(true);
  // Abrir Nuevo una vez con conexión basta para que el lector quede en el aparato.
  await openNew(page, colmado);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('cuadra-lectores')).keys()).length), { timeout: 30_000 }).toBe(2);

  await context.setOffline(true);
  try {
    await page.goto('about:blank');
    await openNew(page, colmado);
    await addPhoto(page, { voucher: 'E310000000451', total: '11,800.00', date: ago(3) });
    await expect(page.getByText('Factura E310000000451', { exact: true })).toBeVisible();
    if (mobile) {
      await expect(page.locator('.ui-keypad__display')).toContainText('11,800');
      // Lo que falta se toca y lleva a su campo.
      await page.getByRole('button', { name: 'concepto', exact: true }).click();
      await expect(page.getByRole('textbox', { name: 'Concepto' })).toBeFocused();
      // La miniatura se amplía.
      await page.getByRole('button', { name: 'Ampliar la foto' }).click();
      await expect(page.getByRole('dialog', { name: 'factura.png' }).getByRole('img', { name: 'factura.png' })).toBeVisible();
      await page.getByRole('dialog', { name: 'factura.png' }).getByRole('button', { name: 'Cerrar' }).click();
    } else {
      await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue('11,800');
      await expect(page.getByText('Del QR', { exact: true })).toHaveCount(3);
      // Al lado: la foto y los campos se ven a la vez.
      const [photo, form] = [await page.locator('.cap-photo__face').boundingBox(), await page.locator('.cap-beside__form').boundingBox()];
      expect(photo!.x + photo!.width).toBeLessThanOrEqual(form!.x);
    }
    await page.getByRole('textbox', { name: 'Concepto' }).fill('Mercancía de prueba con foto');
    await expect(page.getByRole('button', { name: 'concepto', exact: true })).toHaveCount(0);
    await save(page, mobile).click();
    await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);

    await go(page, `/e/${colmado}/movimientos?periodo=all&f=${textFilter('Mercancía de prueba con foto')}`);
    await page.getByRole('main').locator('a[href*="/movimientos/"]', { hasText: 'Mercancía de prueba con foto' }).first().click();
    const detail = page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
    await expect(detail.getByText('E310000000451')).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Ver factura.webp' }).locator('img')).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  expect(outside(seen)).toEqual([]);
});

test('lo que el QR no trae se pide, y la misma factura no entra dos veces', async ({ page, colmado, mobile }) => {
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E320000000009', total: '1,180.00' });
  await expect(page.getByText('Factura E320000000009', { exact: true })).toBeVisible();
  // Una de consumo no dice la fecha: no se pone la de hoy como si lo dijera.
  if (mobile) await expect(page.getByText('Falta la fecha')).toBeVisible();
  await save(page, mobile).click();
  await expect(page.getByText('Pon la fecha del papel: el QR no la trae.').first()).toBeVisible();
  await fillDate(page.getByRole('textbox', { name: 'Fecha', exact: true }), 'ayer');
  await page.getByRole('textbox', { name: 'Concepto' }).fill('Compra de consumo');
  await save(page, mobile).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);

  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E320000000009', total: '1,180.00' }, 'otra-foto.png');
  await expect(page.getByText('Esta factura ya está anotada.')).toBeVisible();
  // Nada de ella entra en el formulario, y lleva a la que ya hay.
  if (mobile) await expect(page.locator('.ui-keypad__display')).not.toContainText('1,180');
  else await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue('');
  await page.getByRole('button', { name: 'Quitar la foto' }).click();
  await expect(page.getByText('Esta factura ya está anotada.')).toHaveCount(0);
});

test('una foto puesta a lo ya anotado le pone su comprobante, y se deshace', async ({ page, colmado, mobile }) => {
  await openNew(page, colmado);
  if (mobile) for (const key of ['cinco', 'nueve', 'cero', 'cero']) await page.getByRole('button', { name: key, exact: true }).click();
  else await page.getByRole('textbox', { name: 'Monto' }).fill('5900');
  await page.getByRole('textbox', { name: 'Concepto' }).fill('Compra que ya estaba');
  await save(page, mobile).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await go(page, `/e/${colmado}/movimientos?periodo=all&f=${textFilter('Compra que ya estaba')}`);
  await page.getByRole('main').locator('a[href*="/movimientos/"]', { hasText: 'Compra que ya estaba' }).first().click();
  const detail = page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
  await detail.locator('[data-receipt="file"]').setInputFiles({ name: 'factura.png', mimeType: 'image/png', buffer: await invoicePhoto(page.context(), { voucher: 'E310000000777', total: '5,900.00', date: ago(0) }) });
  await expect(page.getByText('Factura E310000000777 puesta de comprobante')).toBeVisible();
  await expect(detail.getByText('E310000000777', { exact: true })).toBeVisible();
  await page.locator('.ui-toast', { hasText: 'puesta de comprobante' }).getByRole('button', { name: 'Deshacer' }).first().click();
  await expect(detail.getByText('E310000000777', { exact: true })).toHaveCount(0);
  await expect(detail.getByRole('button', { name: 'Ver factura.webp' })).toBeVisible();
});

test('el PDF del banco: su contraseña, sus líneas y dónde deja de cuadrar', async ({ page, colmado }) => {
  const seen = watchRequests(page);
  const paper = PAPERS[0]!;
  let task = await openStatement(page, colmado, 'estado.pdf', makePdf(paper.pages, { password: 'clave-de-ejemplo' }));
  const password = task.getByLabel('Contraseña del PDF');
  await expect(password).toBeFocused();
  await password.fill('no-es-esta');
  await password.press('Enter');
  await expect(task.getByText('No es esa contraseña.')).toBeVisible();
  await password.fill('clave-de-ejemplo');
  await password.press('Enter');
  await expect(task.getByText('Cuadra con los saldos del papel')).toBeVisible();
  await task.getByRole('button', { name: `Traer ${linesOf(paper)} movimientos` }).click();
  await expect(task.getByRole('heading', { name: `Entraron ${linesOf(paper)} movimientos` })).toBeVisible({ timeout: 30_000 });
  // La contraseña no queda en ninguna parte.
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('clave-de-ejemplo');

  const at = Math.floor(linesOf(paper) * 0.7);
  task = await openStatement(page, colmado, 'cambiado.pdf', makePdf(broken(paper, at, 1_500_00).pages));
  await expect(task.getByText('El papel no cuadra por RD$1,500.00')).toBeVisible();
  await expect(task.getByText(`Empieza en la página ${paper.truth[0]!.lines[at]!.page}`)).toBeVisible();
  await expect(task.getByText('Cuadra con los saldos del papel')).toHaveCount(0);
  expect(outside(seen)).toEqual([]);
});

test('un PDF roto, una foto disfrazada y un papel escaneado dicen lo que pasa', async ({ page, colmado, mobile }) => {
  let task = await openStatement(page, colmado, 'roto.pdf', Buffer.from('%PDF-1.7\nesto no sigue'));
  await expect(task.getByText('El archivo está incompleto. Descárgalo otra vez.')).toBeVisible();

  const photo = await invoicePhoto(page.context(), { voucher: 'E310000000888', total: '2,360.00', date: ago(1) });
  task = await openStatement(page, colmado, 'estado.pdf', photo);
  await expect(task.getByText('Se llama PDF, pero por dentro es una foto.')).toBeVisible();

  task = await openStatement(page, colmado, 'escaneado.pdf', makePdf([[], []], { scanned: true }));
  await expect(task.getByText('Ese PDF es la foto de un papel: no trae texto que leer.')).toBeVisible();
  // La salida: anotarlo a mano con el papel ya puesto.
  await task.getByRole('button', { name: 'Anotar con la foto' }).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toBeVisible();
  if (mobile) await expect(page.getByRole('button', { name: '1 foto. Añadir otra' })).toBeVisible();
  else await expect(page.getByRole('list', { name: 'Recibo' }).getByText('escaneado.pdf', { exact: true })).toBeVisible();
});

test('sesenta páginas no paran la pantalla', async ({ page, colmado }) => {
  const paper = longPaper(60);
  const bytes = makePdf(paper.pages);
  await go(page, `/e/${colmado}/importar`);
  await expect(page.getByRole('button', { name: 'Elegir archivo' })).toBeVisible();
  // El mayor hueco entre dos cuadros es lo que alguien nota como «se quedó pegada».
  await page.evaluate(() => {
    const w = window as unknown as { gaps: number[] };
    w.gaps = [];
    let last = performance.now();
    const tick = (now: number) => {
      w.gaps.push(now - last);
      last = now;
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  });
  const from = Date.now();
  const task = await openStatement(page, colmado, 'largo.pdf', bytes);
  await expect(task.getByText('Cuadra con los saldos del papel')).toBeVisible({ timeout: 60_000 });
  const took = Date.now() - from;
  await expect(task.getByRole('button', { name: 'Traer 2,400 movimientos' })).toBeVisible();
  const worst = Math.round(await page.evaluate(() => Math.max(...(window as unknown as { gaps: number[] }).gaps)));
  test.info().annotations.push({ type: 'medida', description: `60 páginas, 2,400 líneas: ${took} ms; el mayor parón, ${worst} ms` });
  console.log(`60 páginas: ${took} ms, el mayor parón ${worst} ms`);
  expect(worst).toBeLessThan(1_000);
});

test('sin fotos ni PDF no se descarga ningún lector', async ({ page, colmado }) => {
  const seen = watchRequests(page);
  await page.reload();
  await expect(page.getByRole('heading', { level: 1, name: /Colmado La Esquina/ })).toBeVisible();
  await go(page, `/e/${colmado}/movimientos`);
  await expect(page.getByRole('heading', { level: 1, name: 'Movimientos' })).toBeVisible();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  expect(seen.length).toBeGreaterThan(0);
  expect(seen.filter((u) => READERS.test(u))).toEqual([]);
  expect(outside(seen)).toEqual([]);
  // Ni a escondidas, en lo que la app instalada guarda de entrada.
  expect((await page.evaluate(async () => (await Promise.all((await caches.keys()).map(async (k) => (await (await caches.open(k)).keys()).map((r) => r.url)))).flat())).filter((u) => READERS.test(u))).toEqual([]);
});

test('compartir con Cuadra: una foto abre Nuevo y un PDF abre Traer', async ({ page, colmado: _, mobile }) => {
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 20_000 }).toBe(true);
  // Lo mismo que hace el teléfono: un formulario por POST que atiende el service worker.
  const share = async (name: string, type: string, bytes: Uint8Array) => {
    await page.evaluate(
      async ({ name, type, base64 }) => {
        const form = new FormData();
        form.append('archivos', new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], name, { type }));
        const answer = await fetch('./compartir', { method: 'POST', body: form });
        // La respuesta redirige a la app; el teléfono la abriría, y aquí se abre a mano.
        location.href = answer.url;
      },
      { name, type, base64: Buffer.from(bytes).toString('base64') },
    );
  };
  await share('factura.png', 'image/png', await invoicePhoto(page.context(), { voucher: 'E310000000999', total: '4,720.00', date: ago(2) }));
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toBeVisible();
  await expect(page.getByText('Factura E310000000999', { exact: true })).toBeVisible();

  page.on('dialog', (d) => void d.accept());
  await share('estado.pdf', 'application/pdf', makePdf(PAPERS[1]!.pages));
  const task = page.getByRole('dialog', { name: 'Traer datos' });
  await expect(task.getByRole('button', { name: `Traer ${linesOf(PAPERS[1]!)} movimientos` })).toBeVisible();
});
