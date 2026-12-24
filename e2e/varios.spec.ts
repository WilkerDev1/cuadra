// «Anotar varios»: la hoja donde se escribe, se pega o se fotografía y se compara con el papel. Todo inventado.
import type { Locator, Page } from '@playwright/test';
import { facturePdf, sample } from '../scripts/gen-facturas';
import { invoicePhoto } from './factura';
import { expect, go, test } from './fixtures';
import { balanceOf, chooseItem, expectBalance } from './helpers';

/** Un renglón escrito como se habla. */
async function write(page: Page, text: string): Promise<void> {
  await page.locator('[data-write]').fill(text);
  // Por el teclado: en la tabla, el renglón en blanco pasa a ser otro en cuanto se escribe.
  await page.keyboard.press('Enter');
}

/** Las filas escritas: renglones en el teléfono, filas de la tabla en el escritorio. */
const rows = (page: Page, mobile: boolean): Locator => page.locator(mobile ? '.bt .bt-line__open' : '.bt tr[data-row]:not([data-state="blank"])');

/** La celda de una fila de la tabla: «Sale, fila 2». */
const cell = (page: Page, column: string, n: number): Locator => page.getByRole('textbox', { name: `${column}, fila ${n}`, exact: true });

const gap = (page: Page): Locator => page.getByRole('region', { name: 'Contra el papel' });
const save = (page: Page): Locator => page.locator('[data-save]');
const DAY = 86_400_000;
const LOCAL = new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Santo_Domingo', day: '2-digit', month: '2-digit', year: 'numeric' });
/** DD/MM/AAAA de hace `n` días. */
const ago = (n: number): string => LOCAL.format(new Date(Date.now() - n * DAY));

/** El papel de la hoja: un ticket inventado, sin QR. */
async function putPaper(page: Page): Promise<void> {
  const buffer = await invoicePhoto(page.context(), { voucher: 'E320000000001', total: '2,200.00' }, { qr: null });
  await page.locator('input[data-paper="file"]').setInputFiles({ name: 'cierre.png', mimeType: 'image/png', buffer });
  await expect(page.getByRole('region', { name: 'Tu papel' }).locator('img')).toBeVisible();
}

test('cierre de caja: con el papel a la vista se cuadra, se anota y se deshace', async ({ page, colmado, mobile }) => {
  const cash = await balanceOf(page, colmado, 'Caja');
  const bank = await balanceOf(page, colmado, 'Banco');
  await go(page, `/e/${colmado}/captura`);
  await expect(page.getByRole('heading', { level: 1, name: 'Anotar varios' })).toBeAttached();
  await expect(page.getByRole('button', { name: 'Cuenta: Caja. Cambiar' })).toBeVisible();

  for (const line of ['+Ventas de la mañana 8450', '+Ventas de la tarde 11200', '+Cobro de fiados 1300', 'Arroz y habichuelas 6400', 'Hielo para la nevera 350', 'Depósito 12000 a Banco']) {
    await write(page, line);
  }
  await expect(rows(page, mobile)).toHaveCount(6);
  const written = [
    ['Ventas de la mañana', 'Entra', '8,450.00'],
    ['Ventas de la tarde', 'Entra', '11,200.00'],
    ['Cobro de fiados', 'Entra', '1,300.00'],
    ['Arroz y habichuelas', 'Sale', '6,400.00'],
    ['Hielo para la nevera', 'Sale', '350.00'],
    ['Depósito', 'Se pasa', '12,000.00'],
  ] as const;
  for (const [i, [text, column, amount]] of written.entries()) {
    if (mobile) {
      await expect(rows(page, mobile).nth(i).locator('.bt-line__text b')).toHaveText(text);
      await expect(rows(page, mobile).nth(i).locator('.bt-line__amount')).toContainText(amount);
    } else {
      await expect(cell(page, 'Concepto', i + 1)).toHaveValue(text);
      await expect(cell(page, column, i + 1)).toHaveValue(amount);
    }
  }
  if (mobile) await expect(rows(page, mobile).nth(5)).toContainText('De Caja a Banco');
  else await expect(cell(page, 'Sale', 6)).toHaveValue('');

  // El papel se esconde y se enseña sin perder lo que está a medio escribir.
  await putPaper(page);
  await page.locator('[data-write]').fill('Fundas para');
  const typing = page.locator(':focus');
  await page.getByRole('button', { name: 'Esconder el papel' }).click();
  await expect(page.getByRole('region', { name: 'Tu papel' })).toBeHidden();
  await expect(typing).toHaveValue('Fundas para');
  await page.getByRole('button', { name: 'Mostrar el papel' }).click();
  await expect(page.getByRole('region', { name: 'Tu papel' }).locator('img')).toBeVisible();
  await expect(typing).toHaveValue('Fundas para');
  await typing.fill('');
  await expect(rows(page, mobile)).toHaveCount(6);

  // Queda en la caja: 20,950.00 que entraron, menos 6,750.00 gastados y 12,000.00 llevados al banco.
  const total = page.locator('[data-paper-total]');
  await total.fill('2500');
  await total.blur();
  await expect(gap(page)).toContainText('Faltan');
  await expect(gap(page)).toContainText('300.00');
  await expect(gap(page)).toContainText('2,200.00');
  await expect(save(page)).toHaveText('Anotar los 6 sin cuadrar');
  await total.fill('2200');
  await total.blur();
  await expect(gap(page)).toContainText('Cuadra');
  await expect(gap(page)).toContainText('2,200.00');
  await expect(save(page)).toHaveText('Anotar los 6');

  // El depósito no es un gasto: va aparte de lo que salió.
  if (mobile) {
    await page.getByRole('button', { name: 'Más', exact: true }).click();
    await chooseItem(page, 'De qué es');
    const parts = page.getByRole('dialog', { name: 'De qué es' });
    await expect(parts.getByRole('heading', { name: /^Entró/ })).toContainText('20,950.00');
    await expect(parts.getByRole('heading', { name: /^Salió/ })).toContainText('6,750.00');
    await expect(parts.getByRole('heading', { name: /^Cambió de cuenta/ })).toContainText('12,000.00');
    await page.keyboard.press('Escape');
    await expect(parts).toBeHidden();
  } else {
    const sums = page.locator('.bt-ledger__foot');
    await expect(sums.locator('div').filter({ hasText: /^Entra/ })).toContainText('20,950.00');
    await expect(sums.locator('div').filter({ hasText: /^Sale/ })).toContainText('6,750.00');
    await expect(sums.locator('div').filter({ hasText: /^Se pasa/ })).toContainText('12,000.00');
  }

  await save(page).click();
  const done = page.getByRole('region', { name: 'Anotado' });
  await expect(done).toContainText('6 anotados');
  await expect(done).toContainText('2,200.00');
  await expect(page.locator('.is-saved .bt-line__open')).toHaveCount(6);

  await done.getByRole('button', { name: 'Deshacer' }).click();
  await expect(done).toBeHidden();
  await expect(rows(page, mobile)).toHaveCount(6);
  await expect(total).toHaveValue('2,200.00');
  if (mobile) await expect(rows(page, mobile).first()).toContainText('Ventas de la mañana');
  else await expect(cell(page, 'Concepto', 1)).toHaveValue('Ventas de la mañana');

  // Lo deshecho no suma: al anotarlo otra vez, cada cuenta se mueve una sola vez.
  await save(page).click();
  await expect(done).toContainText('6 anotados');
  await expectBalance(page, colmado, 'Caja', cash + 220_000);
  await expectBalance(page, colmado, 'Banco', bank + 1_200_000);
});

test('una tabla de Excel con encabezado entra cada cosa en su columna', async ({ context, page, colmado, mobile }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const cash = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/captura`);
  const table = [
    ['Fecha', 'Concepto', 'Categoría', 'Entrada', 'Salida'],
    [ago(1), 'Mostrador E2E', 'Ventas', '9,800.00', ''],
    [ago(1), 'Sacos de arroz E2E', 'Compra de mercancía', '', '4,250.50'],
    [ago(2), 'Bolsas E2E', 'Suministros y empaques', '', '375.25'],
  ].map((r) => r.join('\t')).join('\n');
  await page.locator('[data-write]').focus();
  await page.evaluate((text) => navigator.clipboard.writeText(text), table);
  await page.keyboard.press('ControlOrMeta+V');

  await expect(rows(page, mobile)).toHaveCount(3);
  const want = [
    { date: ago(1), text: 'Mostrador E2E', category: 'Ventas', kind: 'Entrada', column: 'Entra', other: 'Sale', amount: '9,800.00' },
    { date: ago(1), text: 'Sacos de arroz E2E', category: 'Compra de mercancía', kind: 'Salida', column: 'Sale', other: 'Entra', amount: '4,250.50' },
    { date: ago(2), text: 'Bolsas E2E', category: 'Suministros y empaques', kind: 'Salida', column: 'Sale', other: 'Entra', amount: '375.25' },
  ];
  for (const [i, row] of want.entries()) {
    if (mobile) {
      await rows(page, mobile).nth(i).click();
      const editor = page.getByRole('group', { name: `Fila ${i + 1}` });
      await expect(editor.locator('[data-e="text"]')).toHaveValue(row.text);
      await expect(editor.locator('[data-e="amount"]')).toHaveValue(row.amount);
      await expect(editor.getByRole('radio', { name: row.kind })).toBeChecked();
      await expect(editor.getByRole('button', { name: `Categoría: ${row.category}. Cambiar` })).toBeVisible();
      if (i === 0) await expect(editor.getByRole('button', { name: 'Fecha: Ayer. Cambiar' })).toBeVisible();
      await editor.getByRole('button', { name: 'Listo' }).click();
      await expect(editor).toBeHidden();
    } else {
      await expect(cell(page, 'Fecha', i + 1)).toHaveValue(row.date);
      await expect(cell(page, 'Concepto', i + 1)).toHaveValue(row.text);
      await expect(cell(page, 'Categoría', i + 1)).toHaveValue(row.category);
      await expect(cell(page, row.column, i + 1)).toHaveValue(row.amount);
      await expect(cell(page, row.other, i + 1)).toHaveValue('');
    }
  }
  // 9,800.00 − 4,250.50 − 375.25
  await expect(gap(page)).toContainText('5,174.25');
  await save(page).click();
  await expect(page.getByRole('region', { name: 'Anotado' })).toContainText('3 anotados');
  await expectBalance(page, colmado, 'Caja', cash + 517_425);
});

test('la foto de un recibo con su QR llena el monto y el comprobante', async ({ page, colmado, mobile }) => {
  const cash = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/captura`);
  await expect(page.locator('[data-write]')).toBeVisible();
  const buffer = await invoicePhoto(page.context(), { voucher: 'E310000000555', total: '5,900.00', date: ago(1).replaceAll('/', '-') });
  await page.locator('input[data-paper="rows"]').setInputFiles({ name: 'recibo.png', mimeType: 'image/png', buffer });
  if (mobile) {
    const editor = page.getByRole('group', { name: 'Fila 1' });
    await expect(editor.locator('[data-e="amount"]')).toHaveValue('5,900.00');
    await expect(editor.getByRole('button', { name: /^Comprobante \(NCF o factura\): E310000000555\./ })).toBeVisible();
    await expect(editor.getByRole('button', { name: 'Fecha: Ayer. Cambiar' })).toBeVisible();
    await editor.getByRole('button', { name: 'Listo' }).click();
  } else {
    await expect(cell(page, 'Sale', 1)).toHaveValue('5,900.00');
    await expect(cell(page, 'Comprobante (NCF o factura)', 1)).toHaveValue('E310000000555');
    await expect(cell(page, 'Fecha', 1)).toHaveValue(ago(1));
  }
  await expect(save(page)).toHaveText('Anotar');
  await save(page).click();
  await expect(page.getByRole('region', { name: 'Anotado' })).toContainText('1 anotado');
  await expectBalance(page, colmado, 'Caja', cash - 590_000);
});

test('un PDF con contraseña la pide junto a la hoja y, con la buena, se ve como papel', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/captura`);
  const bytes = await facturePdf(sample('2026-01-15', 'E320000000123'), { password: 'clave-de-ejemplo' });
  await page.locator('input[data-paper="file"]').setInputFiles({ name: 'cerrada.pdf', mimeType: 'application/pdf', buffer: Buffer.from(bytes) });

  const paper = page.getByRole('region', { name: 'Tu papel' });
  const password = paper.getByLabel('Contraseña del PDF');
  await expect(password).toBeFocused();
  await expect(paper.getByText('cerrada.pdf')).toBeVisible();
  await password.fill('otra');
  await password.press('Enter');
  await expect(paper.getByText('No es esa contraseña.')).toBeVisible();
  await password.fill('clave-de-ejemplo');
  await paper.getByRole('button', { name: 'Abrir' }).click();
  await expect(password).toHaveCount(0);
  await expect(paper.getByRole('list', { name: 'Texto pegado' })).toContainText('E320000000123');
});

test('el aviso de lo guardado a medias sale abajo y no tapa dónde se escribe, la suma ni el botón', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  for (const line of ['Arroz y habichuelas 6400', 'Hielo para la nevera 350', 'Falta el monto']) await write(page, line);
  await save(page).click();
  const toast = page.locator('.ui-toast');
  await expect(toast).toContainText('Guardados 2 movimientos');
  const box = async (target: Locator) => (await target.boundingBox())!;
  const clear = async (target: Locator) => {
    const [a, b] = [await box(toast), await box(target)];
    expect(a.x + a.width <= b.x || b.x + b.width <= a.x || a.y + a.height <= b.y || b.y + b.height <= a.y, `el aviso tapa ${target}`).toBe(true);
  };
  await expect.poll(async () => (await box(toast)).y).toBeGreaterThan(page.viewportSize()!.height / 2);
  await clear(page.locator('[data-write]'));
  await clear(save(page));
  await clear(gap(page));
  if (!mobile) await clear(page.locator('.bt-ledger thead'));
});

test('lo que queda a medias se retoma con sus filas, su total y su papel', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  await write(page, 'Hielo E2E 350');
  await write(page, '+Mostrador E2E 1200');
  const total = page.locator('[data-paper-total]');
  await total.fill('2000');
  await total.blur();
  await putPaper(page);

  const resumed = async () => {
    await expect(rows(page, mobile)).toHaveCount(2);
    if (mobile) {
      await expect(rows(page, mobile).nth(0)).toContainText('Hielo E2E');
      await expect(rows(page, mobile).nth(0)).toContainText('350.00');
      await expect(rows(page, mobile).nth(1)).toContainText('Mostrador E2E');
      await expect(rows(page, mobile).nth(1)).toContainText('1,200.00');
    } else {
      await expect(cell(page, 'Concepto', 1)).toHaveValue('Hielo E2E');
      await expect(cell(page, 'Sale', 1)).toHaveValue('350.00');
      await expect(cell(page, 'Concepto', 2)).toHaveValue('Mostrador E2E');
      await expect(cell(page, 'Entra', 2)).toHaveValue('1,200.00');
    }
    await expect(total).toHaveValue('2,000.00');
    await expect(page.getByRole('region', { name: 'Tu papel' }).locator('img')).toBeVisible();
    await expect(page.getByRole('status').filter({ hasText: 'Quedaron 2 líneas sin guardar.' })).toBeAttached();
  };

  // Salir de verdad: la hoja se cierra, y lo que se ve al volver sale del borrador.
  const leave = async () => {
    await go(page, `/e/${colmado}/movimientos`);
    await expect(page.getByRole('dialog', { name: 'Anotar varios' })).toHaveCount(0);
  };
  await leave();
  await go(page, `/e/${colmado}/captura`);
  await resumed();

  // Y aunque se cierre la app.
  await leave();
  await page.reload();
  await go(page, `/e/${colmado}/captura`);
  await resumed();
});

test('guardar dos veces seguidas anota una sola vez', async ({ page, colmado, mobile }) => {
  const cash = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/captura`);
  await write(page, 'Hielo E2E 350');
  await write(page, 'Fundas E2E 150');
  await expect(rows(page, mobile)).toHaveCount(2);
  await save(page).dblclick();
  const done = page.getByRole('region', { name: 'Anotado' });
  await expect(done).toContainText('2 anotados');
  await expectBalance(page, colmado, 'Caja', cash - 50_000);
  if (mobile) return;

  // Con el teclado, sin siquiera dar Enter al renglón.
  await go(page, `/e/${colmado}/captura`);
  await page.locator('[data-write]').fill('Agua E2E 200');
  await page.keyboard.press('Control+Enter');
  await page.keyboard.press('Control+Enter');
  await expect(done).toContainText('1 anotado');
  await expectBalance(page, colmado, 'Caja', cash - 70_000);
});

test('en la tabla, el monto escrito en su celda es el que queda', async ({ page, colmado, mobile }) => {
  test.skip(mobile, 'La tabla es de pantalla ancha.');
  await go(page, `/e/${colmado}/captura`);
  await cell(page, 'Concepto', 1).click();
  await page.keyboard.type('Cuaderno de 100');
  // Al salir del concepto, su número se propone como monto. Lo que se teclea después en «Sale» debe quedar en su
  // lugar, no pegado a él.
  await cell(page, 'Sale', 1).click();
  await page.keyboard.type('350');
  await page.keyboard.press('Tab');
  await expect(cell(page, 'Sale', 1)).toHaveValue('350.00');
  await expect(save(page)).toHaveText('Anotar');
});

test('si solo hay una explicación de que no cuadre, se dice y se arregla a un toque', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/captura`);
  await page.locator('[data-paper-total]').fill('2200');
  for (const line of ['+Ventas de la mañana 8450', 'Arroz y habichuelas 4600', 'Hielo para la nevera 250']) await write(page, line);
  await expect(gap(page)).toContainText('Sobran');
  await expect(gap(page)).not.toContainText('cuadra.');
  await page.locator('[data-paper-total]').fill('1800');
  // Cambiando de sitio dos cifras del arroz cuadra, y de ninguna otra manera.
  await expect(gap(page)).toContainText('Con 6,400.00 en Arroz y habichuelas cuadra. Aquí dice 4,600.00.');
  await gap(page).getByRole('button', { name: 'Cambiarlo' }).click();
  await expect(gap(page)).toContainText('Cuadra');
  await expect(save(page)).toHaveText('Anotar los 3');
});

test('un lote que se repite entra con sus montos por confirmar', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  await page.getByRole('region', { name: 'O empieza con algo hecho' }).getByRole('button', { name: /^Repetir «/ }).first().click();
  await expect(rows(page, mobile).first()).toBeVisible();
  const n = await rows(page, mobile).count();
  // Propuestas: no suman ni se anotan hasta decir que sí.
  await expect(save(page)).toHaveText(n === 1 ? 'Confirmar el monto' : `Confirmar los ${n} montos`);
  await expect(gap(page)).toContainText('por confirmar');
  await save(page).click();
  await expect(save(page)).toHaveText(n === 1 ? 'Anotar' : `Anotar los ${n}`);
});
