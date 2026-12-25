// Papeles sin IA: una factura electrónica desde la foto de su QR o desde el PDF del proveedor, y el estado de cuenta del
// banco en PDF. Todo en el aparato: ninguna prueba deja salir una petición a otro sitio.
import type { Page } from '@playwright/test';
import { broken, longPaper, makePdf, PAPERS, type Paper } from '../scripts/gen-estados';
import { facturePdf, faxedPdf, mixed, photoPdf, quotePdf, sample, sidewaysPdf, type Facture } from '../scripts/gen-facturas';
import { invoicePhoto, type Invoice } from './factura';
import { expect, go, test } from './fixtures';
import { concept, fillDate, keypad, sheet } from './helpers';

const DAY = 86_400_000;
const LOCAL = new Intl.DateTimeFormat('es-DO', { timeZone: 'America/Santo_Domingo', day: '2-digit', month: '2-digit', year: 'numeric' });
/** Hace `n` días, `23-12-2026`. */
const ago = (n: number): string => LOCAL.format(new Date(Date.now() - n * DAY)).replaceAll('/', '-');

const READERS = /lector-pdf|pdf\.worker|pdf\.renderer|jbig2|openjpeg|qr\.worker|zxing_reader/;
/** Lo que Nuevo deja guardado para leer sin conexión: los dos hilos del PDF, su biblioteca, sus dos decodificadores y los dos del QR. */
const KEPT = 7;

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
/** Cierra la hoja sin guardar. Mientras se va, sigue ahí: abrir la siguiente antes cerraría la nueva. */
async function discard(page: Page) {
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await form.getByRole('button', { name: 'Cerrar', exact: true }).click();
  await form.getByRole('alertdialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Descartar' }).click();
  await expect(form).toBeHidden();
}
async function addPhoto(page: Page, invoice: Invoice, name = 'factura.png') {
  await page.locator('[data-receipt]').first().setInputFiles({ name, mimeType: 'image/png', buffer: await invoicePhoto(page.context(), invoice) });
}
const save = (page: Page) => page.getByRole('button', { name: 'Anotar salida', exact: true });
const conceptOf = (page: Page) => concept(page.locator('body'));
/** La pieza de «Leído de tu factura» con ese comprobante. */
const readFrom = (page: Page, voucher: string) => page.getByRole('region', { name: /^(Foto del recibo|Recibo)$/ }).filter({ hasText: 'Leído de tu factura' }).getByText(voucher);
/** La pieza del papel adjunto, sea foto o PDF. */
const paperOf = (page: Page) => page.getByRole('region', { name: /^(Foto del recibo|Recibo)$/ });
const addPdf = (page: Page, bytes: Uint8Array, name = 'factura.pdf') => page.locator('[data-receipt]').first().setInputFiles({ name, mimeType: 'application/pdf', buffer: Buffer.from(bytes) });
/** El importe de la hoja, como lo ve quien anota. */
async function expectAmount(page: Page, mobile: boolean, amount: string) {
  if (mobile) await expect(page.locator('.ui-keypad__display')).toContainText(amount);
  else await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue(amount);
}
/** El libro de ejemplo no trae impuestos: se encienden como lo haría quien los lleva. */
async function withTaxes(page: Page, ws: string) {
  await go(page, `/e/${ws}/ajustes/modulos`);
  await page.getByRole('switch', { name: /Impuestos/ }).click();
  await go(page, `/e/${ws}/impuestos`);
  await page.getByRole('main').getByRole('link', { name: 'Una empresa' }).click();
  const task = page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
  await task.getByRole('textbox', { name: /RNC de la empresa/ }).fill('130555011');
  await task.getByRole('button', { name: 'Ver lo que me toca' }).click();
  await expect(page.getByRole('main').getByRole('heading', { name: 'Lo que te toca' })).toBeVisible();
}
/** Abre la ficha del movimiento con ese concepto. */
async function detailOf(page: Page, ws: string, text: string) {
  await go(page, `/e/${ws}/movimientos?periodo=all&f=${textFilter(text)}`);
  await page.getByRole('main').locator('a[href*="/movimientos/"]', { hasText: text }).first().click();
  return page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
}
/** Cuánto tardó cada parte de mirar un PDF, en milisegundos. */
const measured = (page: Page) => page.evaluate(() => performance.getEntriesByType('measure').filter((m) => m.name.startsWith('cuadra:pdf:')).map((m) => [m.name.slice(11), Math.round(m.duration)] as const));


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
/** Los lectores de ese nombre tardan, como en un teléfono lento: lo que se les manda espera su turno. */
async function slowWorker(page: Page, name: string, ms: number) {
  await page.addInitScript(
    ({ name, ms }) => {
      window.Worker = new Proxy(window.Worker, {
        construct(Real, args: [string | URL, WorkerOptions?]) {
          const worker = new Real(...args);
          if (String(args[0]).includes(name)) {
            const post = worker.postMessage.bind(worker) as (message: unknown, transfer: Transferable[]) => void;
            const gate = new Promise<void>((done) => setTimeout(done, ms));
            worker.postMessage = ((message: unknown, transfer: Transferable[] = []) => void gate.then(() => post(message, transfer))) as Worker['postMessage'];
          }
          return worker;
        },
      });
    },
    { name, ms },
  );
  await page.reload();
}
/** Anota una salida de 5,900 a mano y abre su ficha. */
async function noted(page: Page, ws: string, mobile: boolean, text: string, reference?: string) {
  await openNew(page, ws);
  if (mobile) await keypad(page, '5900');
  else await page.getByRole('textbox', { name: 'Monto' }).fill('5900');
  await conceptOf(page).fill(text);
  if (reference !== undefined) {
    if (mobile) await page.getByRole('button', { name: /^Más datos/ }).click();
    await page.getByRole('textbox', { name: /^Comprobante/ }).fill(reference);
  }
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await go(page, `/e/${ws}/movimientos?periodo=all&f=${textFilter(text)}`);
  await page.getByRole('main').locator('a[href*="/movimientos/"]', { hasText: text }).first().click();
  return page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
}
/** El último día del mes pasado: el mes que «Cerrar» cierra. */
const endOfLastMonth = (): string => LOCAL.format(new Date(Date.now() - Number(LOCAL.format(new Date()).slice(0, 2)) * DAY)).replaceAll('/', '-');

test('sin conexión, una factura se anota desde su foto y queda con su comprobante y su foto', async ({ page, context, colmado, mobile }) => {
  const seen = watchRequests(page);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 20_000 }).toBe(true);
  // Abrir Nuevo una vez con conexión basta para que el lector quede en el aparato.
  await openNew(page, colmado);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('cuadra-lectores')).keys()).length), { timeout: 30_000 }).toBe(KEPT);

  await context.setOffline(true);
  try {
    await page.goto('about:blank');
    await openNew(page, colmado);
    await addPhoto(page, { voucher: 'E310000000451', total: '11,800.00', date: ago(3) });
    await expect(readFrom(page, 'E310000000451')).toBeVisible();
    if (mobile) {
      await expect(page.locator('.ui-keypad__display')).toContainText('11,800');
      // Lo que vino del QR lo dice junto al monto y en su fecha.
      await expect(page.locator('.ui-keypad__display')).toContainText('Del QR');
      await expect(page.getByRole('button', { name: /^Fecha: .*Del QR$/ })).toBeVisible();
      // Lo que falta a la vista lo dice su campo; lo que no está a la vista se toca y lleva a él.
      await expect(conceptOf(page)).toHaveAccessibleDescription('No viene en el QR');
      await page.getByRole('group', { name: 'No viene en el QR' }).getByRole('button', { name: 'Cliente o proveedor', exact: true }).click();
      const supplier = page.getByRole('combobox', { name: 'Cliente o proveedor' });
      await expect(supplier).toBeFocused();
      await expect(supplier).toHaveAccessibleDescription(/No viene en el QR/);
      // Ahí los campos ya están con su marca: los botones de arriba sobran.
      await expect(page.getByRole('group', { name: 'No viene en el QR' })).toHaveCount(0);
      await page.getByRole('button', { name: 'Teclas' }).click();
      // La miniatura se amplía.
      await page.getByRole('button', { name: 'Ampliar la foto' }).click();
      await expect(page.getByRole('dialog', { name: 'factura.png' }).getByRole('img', { name: 'factura.png' })).toBeVisible();
      await page.getByRole('dialog', { name: 'factura.png' }).getByRole('button', { name: 'Cerrar' }).click();
    } else {
      await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue('11,800');
      await expect(page.getByText('Del QR', { exact: true })).toHaveCount(3);
      // Al lado: la foto y los campos se ven a la vez.
      const [photo, form] = [await page.locator('.cap-photo__large').boundingBox(), await page.locator('.cap-cols__form').boundingBox()];
      expect(photo!.x + photo!.width).toBeLessThanOrEqual(form!.x);
    }
    await conceptOf(page).fill('Mercancía de prueba con foto');
    await expect(conceptOf(page)).not.toHaveAccessibleDescription(/No viene en el QR/);
    await save(page).click();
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
  await expect(readFrom(page, 'E320000000009')).toBeVisible();
  // Una de consumo no dice la fecha: no se pone la de hoy como si lo dijera.
  if (mobile) await expect(page.getByText('Falta la fecha')).toBeVisible();
  await save(page).click();
  await expect(page.getByText('Pon la fecha del papel: el QR no la trae.').first()).toBeVisible();
  // En el teléfono, guardar deja puestos los días a mano.
  if (mobile) await page.getByRole('button', { name: /^Ayer, / }).click();
  else await fillDate(page.getByRole('textbox', { name: 'Fecha', exact: true }), 'ayer');
  await conceptOf(page).fill('Compra de consumo');
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);

  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E320000000009', total: '1,180.00' }, 'otra-foto.png');
  await expect(page.getByText('Esta factura ya está anotada.')).toBeVisible();
  // Nada de ella entra en el formulario, y lleva a la que ya hay.
  if (mobile) await expect(page.locator('.ui-keypad__display')).not.toContainText('1,180');
  else await expect(page.getByRole('textbox', { name: 'Monto' })).toHaveValue('');
  // Ni anotando a mano entra sin decirlo.
  if (mobile) await page.getByRole('button', { name: 'cinco', exact: true }).click();
  else await page.getByRole('textbox', { name: 'Monto' }).fill('5');
  await save(page).click();
  // En el teléfono lo dice su pieza, a la vista; en el panel, además, junto al botón que se acaba de tocar.
  await expect(page.getByText('Esta factura ya está anotada.')).toHaveCount(mobile ? 1 : 2);
  await expect(page.getByRole('button', { name: 'Verla' })).toBeFocused();
  // Quien la quiere anotar otra vez lo dice, y entonces entra lo del papel menos su número.
  await page.getByRole('button', { name: 'Anotar otra vez' }).click();
  await expect(page.getByText('Esta factura ya está anotada.')).toHaveCount(0);
  await expect(page.getByText(/^El papel dice /)).toBeVisible();
  await expect(page.getByText(/^El papel dice .*E320000000009/)).toHaveCount(0);
  await page.getByRole('button', { name: 'Quitar la foto' }).click();
  await expect(page.getByText(/^El papel dice /)).toHaveCount(0);

  // Sin nada escrito no queda ninguna discrepancia: el botón «Poner eso» no tendría qué poner.
  // Se sale antes: ir a la misma dirección dejaría la hoja de antes, con lo tecleado.
  await go(page, `/e/${colmado}`);
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E320000000009', total: '1,180.00' }, 'una-mas.png');
  await page.getByRole('button', { name: 'Anotar otra vez' }).click();
  await expectAmount(page, mobile, '1,180');
  await expect(page.getByText(/^El papel dice /)).toHaveCount(0);
});

test('de un mes cerrado se dice antes de llenar nada: la fecha no se toca y lo demás entra', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/cierres`);
  await page.getByRole('main').getByRole('button', { name: /^Cerrar (con \d+ pendientes?|\w+)$/ }).click();
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(page.getByRole('main').getByText(/^Cerrado: /)).toBeVisible();

  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E310000000555', total: '3,540.00', date: endOfLastMonth() });
  await expect(page.getByText(/un mes cerrado\. Se anota con la fecha de hoy\./)).toBeVisible();
  await expect(page.getByRole('button', { name: 'Ver el cierre' })).toBeVisible();
  if (mobile) await expect(page.getByRole('button', { name: /^Fecha: / })).toContainText('Hoy');
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
});

test('anotado antes de que se lea el QR, la factura se le pone al acabar', async ({ page, colmado, mobile }) => {
  await slowWorker(page, 'qr.worker', 3_000);
  await openNew(page, colmado);
  if (mobile) await keypad(page, '5900');
  else await page.getByRole('textbox', { name: 'Monto' }).fill('5900');
  await addPhoto(page, { voucher: 'E310000000666', total: '5,900.00', date: ago(0) });
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await expect(page.getByText('Factura E310000000666 puesta de comprobante')).toBeVisible({ timeout: 30_000 });
});

test('el tipo que se toca mientras se lee el QR manda, y la factura se dice de qué es', async ({ page, colmado, mobile }) => {
  await withTaxes(page, colmado);
  await slowWorker(page, 'qr.worker', 3_000);
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E310000000468', total: '11,800.00', date: ago(2) });
  await kindRadio(page, 'Entrada').click();
  await expect(readFrom(page, 'E310000000468')).toBeVisible({ timeout: 30_000 });
  await expect(kindRadio(page, 'Entrada')).toBeChecked();
  await expect(page.getByText('El papel es una compra.')).toBeVisible();
  await expectAmount(page, mobile, '11,800');
  if (!mobile) await expect(page.getByRole('textbox', { name: /^Comprobante/ })).toHaveValue('');
  // Y de un toque queda como la compra que es, con su número.
  await page.getByRole('button', { name: 'Poner Salida', exact: true }).click();
  await expect(kindRadio(page, 'Salida')).toBeChecked();
  if (!mobile) await expect(page.getByRole('textbox', { name: /^Comprobante/ })).toHaveValue('E310000000468');
});

test('una foto se pega o se suelta sobre Nuevo, y al quitarla el foco no se pierde', async ({ page, colmado }) => {
  await openNew(page, colmado);
  const base64 = (await invoicePhoto(page.context(), { voucher: 'E310000000123', total: '590.00', date: ago(1) })).toString('base64');
  /** Sobre el título de la hoja. Devuelve si la página se quedó con el archivo en vez de abrirlo el navegador. */
  const give = (kind: 'paste' | 'drop') =>
    page.evaluate(
      ({ kind, base64 }) => {
        const data = new DataTransfer();
        data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'factura.png', { type: 'image/png' }));
        const at = document.querySelector('.ui-sheet__title, .inspector__title') ?? document.body;
        if (kind === 'paste') return !at.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
        const over = !at.dispatchEvent(new DragEvent('dragover', { dataTransfer: data, bubbles: true, cancelable: true }));
        at.dispatchEvent(new DragEvent('drop', { dataTransfer: data, bubbles: true, cancelable: true }));
        return over;
      },
      { kind, base64 },
    );
  const title = readFrom(page, 'E310000000123');
  expect(await give('paste')).toBe(true);
  await expect(title).toBeVisible();
  await page.getByRole('button', { name: 'Quitar la foto' }).click();
  await expect(title).toHaveCount(0);
  await expect.poll(() => page.evaluate(() => document.activeElement?.tagName)).toBe('INPUT');
  expect(await give('drop')).toBe(true);
  await expect(title).toBeVisible();
  // Con el foco en el monto, pegar una foto la pone y no borra lo escrito.
  await page.getByRole('button', { name: 'Quitar la foto' }).click();
  await page.keyboard.type('75');
  await page.evaluate((base64) => {
    const data = new DataTransfer();
    data.items.add(new File([Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))], 'factura.png', { type: 'image/png' }));
    document.activeElement!.dispatchEvent(new ClipboardEvent('paste', { clipboardData: data, bubbles: true, cancelable: true }));
  }, base64);
  await expect(title).toBeVisible();
  await expect(page.getByText('El papel dice RD$590.00.')).toBeVisible();
});

test('con poca altura o poco ancho, la foto no tapa lo que falta ni se recorta', async ({ page, colmado, mobile }) => {
  await page.setViewportSize(mobile ? { width: 360, height: 720 } : { width: 1024, height: 768 });
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E320000000321', total: '1,180.00' });
  await expect(readFrom(page, 'E320000000321')).toBeVisible();
  if (mobile) {
    // «Falta la fecha» y las categorías se ven enteras: nada queda debajo de las teclas.
    const uncovered = (el: Element) => {
      const r = el.getBoundingClientRect();
      return el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 3));
    };
    const categories = page.getByRole('group', { name: 'Categoría' });
    await expect.poll(() => page.getByRole('button', { name: /^Fecha: / }).evaluate(uncovered)).toBe(true);
    await expect.poll(() => categories.getByRole('button', { name: 'Todas' }).evaluate(uncovered)).toBe(true);
    // Una que no está entre las primeras se ve igual cuando es la elegida.
    await categories.getByRole('button', { name: 'Todas' }).click();
    await page.getByRole('option', { name: 'Publicidad' }).or(page.getByRole('button', { name: 'Publicidad' })).first().click();
    const chosen = categories.getByRole('button', { name: 'Publicidad' });
    await expect(chosen).toHaveAttribute('aria-pressed', 'true');
    await expect.poll(() => chosen.evaluate(uncovered)).toBe(true);
    await expect.poll(() => categories.getByRole('button', { name: 'Todas' }).evaluate(uncovered)).toBe(true);
  } else {
    // Sin sitio para dos columnas es una miniatura, no un trozo de la foto a lo ancho.
    expect((await page.locator('.cap-photo__face').boundingBox())!.height).toBeLessThan(100);
  }
});

test('una foto puesta a lo ya anotado le pone su comprobante, y se deshace', async ({ page, colmado, mobile }) => {
  const detail = await noted(page, colmado, mobile, 'Compra que ya estaba');
  await detail.locator('[data-receipt="file"]').setInputFiles({ name: 'factura.png', mimeType: 'image/png', buffer: await invoicePhoto(page.context(), { voucher: 'E310000000777', total: '5,900.00', date: ago(0) }) });
  await expect(page.getByText('Factura E310000000777 puesta de comprobante')).toBeVisible();
  await expect(detail.getByText('E310000000777', { exact: true })).toBeVisible();
  await page.locator('.ui-toast', { hasText: 'puesta de comprobante' }).getByRole('button', { name: 'Deshacer' }).first().click();
  await expect(detail.getByText('E310000000777', { exact: true })).toHaveCount(0);
  await expect(detail.getByRole('button', { name: 'Ver factura.webp' })).toBeVisible();
});

test('una foto no pisa lo que ya dice el comprobante sin preguntar', async ({ page, colmado, mobile }) => {
  const detail = await noted(page, colmado, mobile, 'Compra con cheque', 'Cheque 4411');
  await detail.locator('[data-receipt="file"]').setInputFiles({ name: 'factura.png', mimeType: 'image/png', buffer: await invoicePhoto(page.context(), { voucher: 'E310000000778', total: '5,900.00', date: ago(0) }) });
  await expect(page.getByText('La factura E310000000778 no se puso: el movimiento dice «Cheque 4411».')).toBeVisible();
  await expect(detail.getByText('Cheque 4411', { exact: true })).toBeVisible();
  await page.locator('.ui-toast').getByRole('button', { name: 'Ponerla igual' }).first().click();
  await expect(detail.getByText('E310000000778', { exact: true })).toBeVisible();
  await page.locator('.ui-toast', { hasText: 'puesta de comprobante' }).getByRole('button', { name: 'Deshacer' }).first().click();
  await expect(detail.getByText('Cheque 4411', { exact: true })).toBeVisible();
});

test('el PDF de una tarjeta va a su cuenta, y a otra no se trae', async ({ page, colmado }) => {
  const paper = PAPERS.find((p) => p.card === true)!;
  const task = await openStatement(page, colmado, 'tarjeta.pdf', makePdf(paper.pages));
  const account = task.getByRole('combobox', { name: 'Cuenta' });
  await expect(account).toHaveValue('Tarjeta de crédito');
  await expect(task.getByRole('button', { name: /^Traer \d+ movimientos$/ })).toBeVisible();
  await account.click();
  await page.getByRole('option', { name: /^Banco/ }).click();
  await expect(task.getByText('Es de una tarjeta: elige su cuenta.')).toBeVisible();
  await expect(task.getByRole('button', { name: /^Traer \d+ movimientos$/ })).toHaveCount(0);
});

test('una fecha que no ha llegado se dice, y cerrar Traer mientras se abre no vuelve a abrirlo', async ({ page, colmado }) => {
  const cell = (text: string, x: number, y: number) => ({ text, x, y, size: 8 });
  const ahead = [[cell('Fecha', 40, 40), cell('Descripción', 120, 40), cell('Monto', 400, 40), cell('01/12/2026', 40, 56), cell('UNO', 120, 56), cell('-10.00', 400, 56), cell('02/12/2031', 40, 72), cell('DOS', 120, 72), cell('-20.00', 400, 72)]];
  let task = await openStatement(page, colmado, 'adelantado.pdf', makePdf(ahead));
  await task.getByRole('button', { name: '1 con una fecha que no ha llegado' }).click();
  await expect(task.getByText('Con fecha futura')).toBeVisible();

  await go(page, `/e/${colmado}`);
  await slowWorker(page, 'pdf.worker', 2_000);
  task = await openStatement(page, colmado, 'largo.pdf', makePdf(PAPERS[0]!.pages));
  await page.keyboard.press('Escape');
  await expect(task).toHaveCount(0);
  const before = page.url();
  // Lo que tarda en leerse, y de sobra.
  await page.waitForTimeout(5_000);
  expect(page.url()).toBe(before);
  await expect(page.getByRole('dialog')).toHaveCount(0);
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
  // La que no era queda marcada: se escribe encima. Y se puede ver lo que se escribe.
  await expect(password).toBeFocused();
  await page.keyboard.type('clave-de-ejemplo');
  await expect(password).toHaveValue('clave-de-ejemplo');
  await expect(password).toHaveAttribute('type', 'password');
  await task.getByRole('button', { name: 'Mostrar contraseña' }).click();
  await expect(password).toHaveAttribute('type', 'text');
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
  await task.getByRole('button', { name: `Ver la página ${paper.truth[0]!.lines[at]!.page}` }).click();
  // La lista solo pinta lo que se ve: se baja hasta la línea marcada.
  const frame = (await task.boundingBox())!;
  await page.mouse.move(frame.x + frame.width / 3, frame.y + frame.height / 2);
  await expect
    .poll(async () => {
      await page.mouse.wheel(0, 500);
      return task.getByText(/Aquí deja de cuadrar/).count();
    })
    .toBe(1);
  expect(outside(seen)).toEqual([]);
});

test('un PDF roto, una foto disfrazada y un papel escaneado dicen lo que pasa', async ({ page, colmado, mobile }) => {
  let task = await openStatement(page, colmado, 'roto.pdf', Buffer.from('%PDF-1.7\nesto no sigue'));
  await expect(task.getByText('El archivo está incompleto. Descárgalo otra vez.')).toBeVisible();
  await expect(task.getByRole('button', { name: 'Elegir archivo' })).toBeFocused();

  const photo = await invoicePhoto(page.context(), { voucher: 'E310000000888', total: '2,360.00', date: ago(1) });
  task = await openStatement(page, colmado, 'estado.pdf', photo);
  await expect(task.getByText('Se llama PDF, pero por dentro es una foto.')).toBeVisible();
  // Pasa a Nuevo como la foto que es, y su QR se lee.
  await task.getByRole('button', { name: 'Anotar con la foto' }).click();
  await expect(readFrom(page, 'E310000000888')).toBeVisible();
  await page.getByRole('button', { name: 'Quitar la foto' }).click();

  task = await openStatement(page, colmado, 'escaneado.pdf', makePdf([[], []], { scanned: true }));
  await expect(task.getByText('Ese PDF es la foto de un papel: no trae texto que leer.')).toBeVisible();
  await expect(task.getByRole('button', { name: 'Anotar con la foto' })).toBeFocused();
  // La salida: anotarlo a mano con el papel ya puesto.
  await task.getByRole('button', { name: 'Anotar con la foto' }).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toBeVisible();
  // El papel se ve arriba, con su nombre y cómo quitarlo.
  await expect(page.getByRole('region', { name: 'Recibo' }).getByText('escaneado.pdf', { exact: true })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Quitar escaneado.pdf' })).toBeVisible();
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
  // Saber que no es una factura no cuesta: ni se dibuja.
  const spent = await measured(page);
  test.info().annotations.push({ type: 'medida', description: `60 páginas, 2,400 líneas: ${took} ms; el mayor parón, ${worst} ms; decidir ${JSON.stringify(spent)}` });
  console.log(`60 páginas: ${took} ms, el mayor parón ${worst} ms, ${JSON.stringify(spent)}`);
  expect(worst).toBeLessThan(1_000);
  expect(spent.map(([step]) => step)).toEqual(['decide']);
  expect(spent[0]![1]).toBeLessThan(50);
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

test('compartir con Cuadra: una foto o una factura abren Nuevo, y un estado en PDF abre Traer', async ({ page, colmado: _, mobile }) => {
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
  await expect(readFrom(page, 'E310000000999')).toBeVisible();

  page.on('dialog', (d) => void d.accept());
  const f = sample(ago(1), 'E310000000462');
  await share('factura.pdf', 'application/pdf', await facturePdf(f));
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toBeVisible({ timeout: 20_000 });
  await expect(readFrom(page, f.voucher)).toBeVisible();

  await share('estado.pdf', 'application/pdf', makePdf(PAPERS[1]!.pages));
  const task = page.getByRole('dialog', { name: 'Traer datos' });
  await expect(task.getByRole('button', { name: `Traer ${linesOf(PAPERS[1]!)} movimientos` })).toBeVisible();
});

// ── La factura que el proveedor manda en PDF ──

test('sin conexión, la factura en PDF se anota con su nombre, su ITBIS y su papel', async ({ page, context, colmado, mobile }) => {
  const seen = watchRequests(page);
  await withTaxes(page, colmado);
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null), { timeout: 20_000 }).toBe(true);
  await openNew(page, colmado);
  await expect.poll(() => page.evaluate(async () => (await (await caches.open('cuadra-lectores')).keys()).length), { timeout: 30_000 }).toBe(KEPT);

  await context.setOffline(true);
  try {
    await page.goto('about:blank');
    await openNew(page, colmado);
    const f = sample(ago(3));
    await addPdf(page, await facturePdf(f));
    await expect(readFrom(page, f.voucher)).toContainText('Almacén Ficticio SRL', { timeout: 20_000 });
    await expectAmount(page, mobile, '11,800');
    test.info().annotations.push({ type: 'medida', description: JSON.stringify(await measured(page)) });
    console.log('factura de una hoja', JSON.stringify(await measured(page)));
    // La hoja se ve como se ve una foto, y se amplía.
    await page.getByRole('button', { name: 'Ampliar el PDF' }).click();
    await expect(page.getByRole('dialog', { name: 'factura.pdf' }).getByRole('img', { name: 'factura.pdf' })).toBeVisible();
    await page.getByRole('dialog', { name: 'factura.pdf' }).getByRole('button', { name: 'Cerrar' }).click();
    // El nombre no crea ninguna ficha solo: se crea de un toque.
    const create = page.getByRole('button', { name: 'Crear «Almacén Ficticio SRL»' });
    await create.click();
    await expect(create).toHaveCount(0);
    if (mobile) await page.getByRole('button', { name: /^Más datos/ }).click();
    await expect(page.getByRole('combobox', { name: 'Cliente o proveedor' })).toHaveValue('Almacén Ficticio SRL');
    await expect(page.getByRole('button', { name: 'ITBIS 18 %' })).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByText(/^ITBIS 18 %: (RD\$)?1,800\.00$/)).toBeVisible();
    // El de la persona y el ITBIS salieron del texto del PDF; el monto, del QR.
    await expect(page.locator('.cap-mark', { hasText: /^Del PDF$/ })).toHaveCount(2);
    if (mobile) await page.getByRole('button', { name: 'Teclas' }).click();
    await conceptOf(page).fill('Mercancía con su PDF');
    await save(page).click();
    await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);

    const detail = await detailOf(page, colmado, 'Mercancía con su PDF');
    await expect(detail.getByText(f.voucher)).toBeVisible();
    await expect(detail.getByRole('button', { name: 'Ver factura.pdf' }).locator('img')).toBeVisible({ timeout: 20_000 });
    // Entero: el monto, 11,800.00, también acaba así.
    await expect(detail.getByText(/^RD\$1,800\.00$/).filter({ visible: true }).first()).toBeVisible();
    await detail.getByRole('button', { name: 'Ver factura.pdf' }).click();
    await expect(page.getByRole('dialog', { name: 'factura.pdf' }).getByRole('img', { name: 'factura.pdf' })).toBeVisible();
  } finally {
    await context.setOffline(false);
  }
  expect(outside(seen)).toEqual([]);
});

test('por partes entra lo que dice el papel, y la misma factura no entra dos veces', async ({ page, colmado, mobile }) => {
  const f = mixed(ago(2));
  await withTaxes(page, colmado);
  await openNew(page, colmado);
  await addPdf(page, await facturePdf(f));
  await expect(readFrom(page, f.voucher)).toBeVisible({ timeout: 20_000 });
  await expectAmount(page, mobile, '3,520');
  await conceptOf(page).fill('Cena por partes');
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  const detail = await detailOf(page, colmado, 'Cena por partes');
  // Las dos tasas con sus montos, no el 18 % del total.
  await expect(detail.getByText(/360\.00/).first()).toBeVisible();
  await expect(detail.getByText(/(?<![\d,])80\.00/).first()).toBeVisible();

  await openNew(page, colmado);
  await addPdf(page, await facturePdf(f), 'otra-vez.pdf');
  await expect(page.getByText('Esta factura ya está anotada.')).toBeVisible({ timeout: 20_000 });
  await expectAmount(page, mobile, mobile ? '0' : '');
  await page.getByRole('button', { name: 'Quitar otra-vez.pdf' }).click();
  // Y la foto de la misma, igual.
  await addPhoto(page, { voucher: f.voucher, total: '3,520.00', date: ago(2) });
  await expect(page.getByText('Esta factura ya está anotada.')).toBeVisible();
});

test('con contraseña se pide en la propia hoja; una de consumo toma la fecha del PDF', async ({ page, colmado, mobile }) => {
  const f: Facture = { ...sample(ago(4), 'E320000000123'), consumo: true };
  await openNew(page, colmado);
  await addPdf(page, await facturePdf(f, { password: 'clave-de-ejemplo' }), 'cerrada.pdf');
  await expect(paperOf(page)).toContainText('PDF con contraseña', { timeout: 20_000 });
  const password = page.getByLabel('Contraseña del PDF');
  await expect(password).toBeFocused();
  await password.fill('no-es-esta');
  await password.press('Enter');
  await expect(page.getByText('No es esa contraseña.')).toBeVisible();
  await page.keyboard.type('clave-de-ejemplo');
  await password.press('Enter');
  await expect(readFrom(page, f.voucher)).toBeVisible({ timeout: 20_000 });
  await expectAmount(page, mobile, '11,800');
  if (mobile) await expect(page.getByRole('button', { name: /^Fecha: .*Del PDF$/ })).toBeVisible();
  else await expect(page.locator('.cap-mark', { hasText: /^Del PDF$/ }).first()).toBeVisible();
  expect(await page.evaluate(() => JSON.stringify([{ ...localStorage }, { ...sessionStorage }]))).not.toContain('clave-de-ejemplo');
});

test('escaneada, girada o de lado, el QR sale de la hoja dibujada', async ({ page, context, colmado, mobile }) => {
  await openNew(page, colmado);
  const f = sample(ago(1));
  const jpeg = await invoicePhoto(context, { voucher: f.voucher, total: '11,800.00', date: ago(1) }, { type: 'jpeg' });
  const papers: Array<[string, Uint8Array]> = [
    // En blanco y negro, comprimida como un fax: sin el decodificador de la app saldría en blanco.
    ['fax.pdf', await faxedPdf(f)],
    ['foto-en-pdf.pdf', photoPdf(jpeg, 1200, 1600)],
    ['girada.pdf', await facturePdf(f, { rotated: true })],
    ['de-lado.pdf', await sidewaysPdf(f)],
  ];
  for (const [name, bytes] of papers) {
    await addPdf(page, bytes, name);
    await expect(readFrom(page, f.voucher), name).toBeVisible({ timeout: 20_000 });
    await expectAmount(page, mobile, '11,800');
    await page.getByRole('button', { name: `Quitar ${name}` }).click();
    await expect(paperOf(page)).toHaveCount(0);
  }
});

test('dos facturas en un archivo se dicen, y un PDF que no es nada queda adjunto sin ruido', async ({ page, colmado, mobile }) => {
  await openNew(page, colmado);
  await addPdf(page, await facturePdf([sample(ago(1)), mixed(ago(1))]), 'dos.pdf');
  await expect(page.getByText('En el PDF hay dos facturas. Anótalas una por una.')).toBeVisible({ timeout: 20_000 });
  await expectAmount(page, mobile, mobile ? '0' : '');
  await page.getByRole('button', { name: 'Quitar dos.pdf' }).click();

  await addPdf(page, quotePdf(), 'cotizacion.pdf');
  await expect(paperOf(page)).toContainText('cotizacion.pdf');
  await expect(page.getByRole('button', { name: 'Ampliar el PDF' })).toBeVisible({ timeout: 20_000 });
  await expect(paperOf(page)).not.toContainText(/QR|factura/);
});

test('en Traer, una factura en PDF va derecho a Nuevo, con contraseña pedida una sola vez', async ({ page, colmado, mobile }) => {
  const f = sample(ago(2), 'E310000000460');
  await go(page, `/e/${colmado}/importar`);
  const task = page.getByRole('dialog', { name: 'Traer datos' });
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), task.getByRole('button', { name: 'Elegir archivo' }).click()]);
  await chooser.setFiles({ name: 'factura.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await facturePdf(f, { password: 'clave-de-ejemplo' })) });
  const password = task.getByLabel('Contraseña del PDF');
  await password.fill('clave-de-ejemplo');
  await password.press('Enter');
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toBeVisible({ timeout: 20_000 });
  await expect(readFrom(page, f.voucher)).toBeVisible();
  await expect(page.getByLabel('Contraseña del PDF')).toHaveCount(0);
  await expectAmount(page, mobile, '11,800');
});

test('una factura en PDF puesta a lo ya anotado le pone su comprobante', async ({ page, colmado, mobile }) => {
  const detail = await noted(page, colmado, mobile, 'Compra que esperaba su PDF');
  const f: Facture = { voucher: 'E310000000461', date: ago(0), items: [{ what: 'Mercancía', minor: 5_000_00, rateBp: 1800 }] };
  await detail.locator('[data-receipt="file"]').setInputFiles({ name: 'factura.pdf', mimeType: 'application/pdf', buffer: Buffer.from(await facturePdf(f)) });
  await expect(page.getByText('Factura E310000000461 puesta de comprobante')).toBeVisible({ timeout: 30_000 });
  await expect(detail.getByRole('button', { name: 'Ver factura.pdf' }).locator('img')).toBeVisible({ timeout: 20_000 });
});

// ── El tipo, el deshacer y lo que no debe perderse ──

const kindRadio = (page: Page, name: string) => page.getByRole('radiogroup', { name: 'Tipo' }).getByRole('radio', { name, exact: true });
const saveEntry = (page: Page) => page.getByRole('button', { name: 'Anotar entrada', exact: true });

test('sin el RNC propio, la factura de un proveedor no se anota como entrada aunque se anoten más entradas', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/ajustes/anotar`);
  await page.getByRole('main').getByRole('radiogroup', { name: 'Tipo' }).getByRole('radio', { name: 'Entrada' }).click();

  // Desde «Traer datos».
  const task = await openStatement(page, colmado, 'factura.pdf', await facturePdf(sample(ago(2), 'E310000000463')));
  await expect(task).toHaveCount(0, { timeout: 20_000 });
  await expect(readFrom(page, 'E310000000463')).toBeVisible({ timeout: 20_000 });
  await expect(save(page)).toBeVisible();

  // Con el botón «Anotar», que abre en el tipo de siempre, y la foto puesta después, también.
  await go(page, `/e/${colmado}`);
  await page.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(saveEntry(page)).toBeVisible();
  await addPhoto(page, { voucher: 'E310000000464', total: '2,360.00', date: ago(2) });
  await expect(readFrom(page, 'E310000000464')).toBeVisible();
  await expect(save(page)).toBeVisible();
  // Y si la persona dice que es una entrada, lo es: sin su RNC, el papel no lo sabe.
  await kindRadio(page, 'Entrada').click();
  await expect(saveEntry(page)).toBeVisible();
  await expect(page.getByText(/^El papel (dice|es) /)).toHaveCount(0);
  if (!mobile) await expect(page.getByRole('textbox', { name: /^Comprobante/ })).toHaveValue('E310000000464');
});

test('con la compra puesta, pasar a entrada no le da el número del proveedor, y volver se dice', async ({ page, colmado, mobile }) => {
  await withTaxes(page, colmado);
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E310000000466', total: '11,800.00', date: ago(2) });
  await expect(readFrom(page, 'E310000000466')).toBeVisible();
  await kindRadio(page, 'Entrada').click();
  await expect(page.getByText('El papel es una compra.')).toBeVisible();
  await expect(page.getByText(/^El papel dice /)).toHaveCount(0);
  // El botón dice lo que hace, y lo hace.
  await page.getByRole('button', { name: 'Poner Salida', exact: true }).click();
  await expect(kindRadio(page, 'Salida')).toBeChecked();
  await expect(page.getByText('El papel es una compra.')).toHaveCount(0);

  await kindRadio(page, 'Entrada').click();
  await conceptOf(page).fill('Entrada con el papel de otro');
  await saveEntry(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  const detail = await detailOf(page, colmado, 'Entrada con el papel de otro');
  await expect(detail.getByRole('button', { name: 'Ver factura.webp' })).toBeVisible();
  await expect(detail.getByText('E310000000466')).toHaveCount(0);

  // Ida y vuelta por el selector: el número vuelve con la salida, sin tocar nada más.
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E310000000467', total: '1,180.00', date: ago(2) });
  await expect(readFrom(page, 'E310000000467')).toBeVisible();
  await kindRadio(page, 'Entrada').click();
  await kindRadio(page, 'Salida').click();
  await expect(page.getByText(/^El papel (dice|es) /)).toHaveCount(0);
  await conceptOf(page).fill('Compra que fue y volvió');
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await expect((await detailOf(page, colmado, 'Compra que fue y volvió')).getByText('E310000000467', { exact: true }).first()).toBeVisible();
});

test('tras deshacer, la misma factura se vuelve a anotar con su comprobante', async ({ page, colmado, mobile }) => {
  const invoice = { voucher: 'E310000000468', total: '11,800.00', date: ago(2) };
  await openNew(page, colmado);
  await addPhoto(page, invoice);
  await expect(readFrom(page, invoice.voucher)).toBeVisible();
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await page.locator('.ui-toast', { hasText: 'Anotado' }).getByRole('button', { name: 'Deshacer' }).first().click();
  await expect(page.locator('.ui-toast', { hasText: 'Anotado' })).toHaveCount(0);

  await openNew(page, colmado);
  await addPhoto(page, invoice);
  await expect(readFrom(page, invoice.voucher)).toBeVisible();
  await expect(page.getByText('Esta factura ya está anotada.')).toHaveCount(0);
  await expectAmount(page, mobile, '11,800');
  await conceptOf(page).fill('Anotada tras deshacer');
  await save(page).click();
  await expect(sheet(page, mobile, 'Nuevo movimiento')).toHaveCount(0);
  await expect((await detailOf(page, colmado, 'Anotada tras deshacer')).getByText(invoice.voucher, { exact: true }).first()).toBeVisible();

  // Ahora sí está: y «Verla» lleva a la que vale, sin preguntar por lo que nadie escribió.
  await openNew(page, colmado);
  await addPhoto(page, invoice);
  await expect(page.getByText('Esta factura ya está anotada.')).toBeVisible();
  await page.getByRole('button', { name: 'Verla' }).click();
  await expect(page).toHaveURL(/\/movimientos\//);
  await expect(page.getByRole('dialog', { name: '¿Descartar los cambios?' })).toHaveCount(0);
  await expect(page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' })).getByText('Anotada tras deshacer').first()).toBeVisible();
});

test('pasar a transferencia con el papel puesto pregunta antes de soltarlo', async ({ page, colmado }) => {
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E310000000469', total: '1,800.00', date: ago(3) });
  await expect(readFrom(page, 'E310000000469')).toBeVisible();
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await kindRadio(page, 'Transferencia').click();
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(readFrom(page, 'E310000000469')).toBeVisible();
  await expect(kindRadio(page, 'Salida')).toBeChecked();
  await kindRadio(page, 'Transferencia').click();
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(page).toHaveURL(/\/transferencia/);
});

for (const size of [undefined, { width: 390, height: 667 }, { width: 360, height: 720 }])
test(`con un aviso bajo la factura, las categorías no quedan debajo de las teclas${size === undefined ? '' : ` a ${size.width}×${size.height}`}`, async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'Las teclas propias son del teléfono');
  if (size !== undefined) await page.setViewportSize(size);
  await go(page, `/e/${colmado}/cierres`);
  await page.getByRole('main').getByRole('button', { name: /^Cerrar (con \d+ pendientes?|\w+)$/ }).click();
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(page.getByRole('main').getByText(/^Cerrado: /)).toBeVisible();

  const categories = page.getByRole('group', { name: 'Categoría' });
  /** Los botones de categoría a la vista que otra cosa tapa por abajo. */
  const covered = () =>
    categories.getByRole('button').evaluateAll((all) =>
      all.flatMap((el) => {
        const r = el.getBoundingClientRect();
        return r.height === 0 || el.contains(document.elementFromPoint(r.x + r.width / 2, r.bottom - 3)) ? [] : [el.textContent];
      }),
    );
  const settled = async () => {
    await expect(categories.getByRole('button', { name: 'Todas' })).toBeVisible();
    await expect.poll(covered).toEqual([]);
    // Sin deslizar: la hoja está arriba del todo y «Anotar» a la vista.
    expect(await page.locator('.ui-sheet__body:has(.cap-entry--keypad)').evaluate((el) => el.scrollTop)).toBe(0);
    await expect(save(page)).toBeInViewport({ ratio: 1 });
  };

  // De un mes cerrado.
  await openNew(page, colmado);
  await addPhoto(page, { voucher: 'E310000000470', total: '3,540.00', date: endOfLastMonth() });
  await expect(page.getByText(/un mes cerrado/)).toBeVisible();
  await settled();
  // Con otra cosa ya escrita.
  if (size !== undefined) {
    // En un teléfono bajo caben un aviso y lo demás: este se prueba con la hoja limpia, sin el borrador del primero.
    await discard(page);
  }
  await openNew(page, colmado);
  await keypad(page, '75');
  await addPhoto(page, { voucher: 'E310000000471', total: '590.00', date: ago(0) });
  await expect(page.getByText(/^El papel dice /)).toBeVisible();
  await settled();
  if (size !== undefined) {
    // Sin ningún aviso, que es lo de cada día: tampoco.
    await discard(page);
    await openNew(page, colmado);
    await addPhoto(page, { voucher: 'E310000000473', total: '1,250.00', date: ago(0) });
    await expect(readFrom(page, 'E310000000473')).toBeVisible();
    await settled();
    return;
  }
  // Y con las dos a la vez.
  await openNew(page, colmado);
  await keypad(page, '75');
  await addPhoto(page, { voucher: 'E310000000472', total: '590.00', date: endOfLastMonth() });
  await expect(page.getByText(/un mes cerrado/)).toBeVisible();
  await expect(page.getByText(/^El papel dice /)).toBeVisible();
  await settled();
});

test('la marca del papel no se confunde con la cuenta de la tanda', async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'En el escritorio la tanda va en su cinta');
  await openNew(page, colmado);
  await keypad(page, '1250');
  await page.getByRole('button', { name: 'Anotar y otro' }).click();
  const display = page.locator('.ui-keypad__display');
  await expect(display).toContainText('1 anotado');
  await addPhoto(page, { voucher: 'E310000000473', total: '1,250,000.00', date: ago(1) });
  await expect(display).toContainText('Del QR');
  await expect(display).not.toContainText('1 anotado');
  await page.getByRole('button', { name: 'Quitar la foto' }).click();
  await expect(display).toContainText('1 anotado');
});
