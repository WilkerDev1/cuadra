// Anotar con lo mínimo, repartir desde el mismo formulario y retomar un lote que quedó a medias.
import { readFile } from 'node:fs/promises';
import type { Page } from '@playwright/test';
import readXlsxFile from 'read-excel-file/node';
import { expect, go, test } from './fixtures';
import { chooseItem, concept, keypad, searchList, sheet, titleMenu } from './helpers';

const incomplete = Buffer.from(JSON.stringify({ incomplete: true })).toString('base64url');

test('una salida solo con el monto se guarda y queda por completar', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await keypad(page, '87');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('87');
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  // Se llama como su tipo y queda en «Por completar»; su ficha ofrece ponerle la categoría.
  await go(page, `/e/${colmado}/movimientos?f=${incomplete}`);
  await page.getByRole('main').getByRole('listitem').filter({ hasText: '87.00' }).getByRole('link', { name: /^Salida/ }).click();
  await expect(page.getByRole('link', { name: 'Poner categoría' })).toBeVisible();
});

test('lo habitual se propone, se dice y se quita; y la compra se reparte sin salir del formulario', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await keypad(page, '1000');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('1000');
  const field = concept(form);
  await field.fill('Compra de pan para reventa');
  await expect(form.getByText(/^Como otras veces/).first()).toBeVisible();
  if (mobile) {
    await field.press('Enter');
    await form.getByRole('button', { name: 'Quitar', exact: true }).click();
    await expect(form.getByText(/^Como otras veces/)).toHaveCount(0);
    await form.getByRole('group', { name: 'Categoría' }).getByRole('button', { name: 'Todas' }).click();
  }
  await form.getByRole('button', { name: 'Dividir entre categorías' }).click();
  const first = form.getByRole('combobox', { name: 'Categoría de la parte 1' });
  const second = form.getByRole('combobox', { name: 'Categoría de la parte 2' });
  for (const [box, name] of [[first, 'Compra de mercancía'], [second, 'Suministros y empaques']] as const) {
    if ((await box.inputValue()) === name) continue;
    await box.fill(name);
    await page.getByRole('option', { name, exact: true }).click();
  }
  await form.getByRole('textbox', { name: 'Monto de Suministros y empaques' }).fill('250');
  await expect(form).toContainText('750.00');
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  await go(page, `/e/${colmado}/movimientos`);
  // Playwright desplaza la página para llegar a los campos de abajo, y la lista solo pinta lo que se ve.
  await page.evaluate(() => window.scrollTo(0, 0));
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Compra de pan para reventa' }).first();
  await expect(row).toContainText('1,000.00');
});

test('un lote a medias se retoma aunque se cierre la app', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  const main = page.getByRole('main');
  const paper = page.getByRole('dialog', { name: 'Anotar varios' });
  if (mobile) {
    await paper.getByRole('button', { name: 'Usar las teclas de montos' }).click();
    await page.locator('[data-write]').fill('Fundas a medias');
    await keypad(page, '400');
    await page.getByRole('button', { name: 'Añadir', exact: true }).click();
  } else {
    await paper.getByRole('textbox', { name: 'Concepto, fila 1' }).fill('Fundas a medias');
    await paper.getByRole('textbox', { name: 'Sale, fila 1' }).fill('400');
  }
  await go(page, `/e/${colmado}/lotes`);
  await expect(main.getByRole('button', { name: /^Anotar varios, a medias/ })).toContainText('1 fila');
  await page.reload();
  await main.getByRole('button', { name: /^Anotar varios, a medias/ }).click();
  await expect(paper.getByRole('status').filter({ hasText: 'Quedó 1 línea sin guardar.' })).toBeAttached();
  if (mobile) {
    const line = paper.getByRole('button', { name: /Fundas a medias/ });
    await expect(line).toBeVisible();
    await expect(line).toContainText('400.00');
  }
  else {
    await expect(paper.getByRole('textbox', { name: 'Concepto, fila 1' })).toHaveValue('Fundas a medias');
    // Sin haber salido de la celda, el monto vuelve tal como se escribió.
    await expect(paper.getByRole('textbox', { name: 'Sale, fila 1' })).toHaveValue('400');
  }
  await page.locator('[data-save]').click();
  await expect(paper.getByRole('region', { name: 'Anotado' })).toContainText('1 anotado');
  // Guardado, ya no hay nada que retomar.
  await go(page, `/e/${colmado}/lotes`);
  await expect(main.getByRole('listitem').first()).toBeVisible();
  await expect(main.getByText('Anotar varios, a medias')).toHaveCount(0);
});

test('buscar y elegir varios están a un toque, y soltar lo buscado devuelve la lista', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const main = page.getByRole('main');
  await searchList(page, mobile, 'ventas de la');
  const phrase = main.getByRole('button', { name: /«ventas de la»/ }).first();
  await expect(phrase).toBeVisible();
  // Tocar la frase lleva al campo, con lo escrito; Esc lo suelta y lo buscado se queda.
  if (mobile) {
    await expect(main.getByRole('searchbox')).not.toBeFocused();
    await phrase.click();
    await expect(main.getByRole('searchbox')).toBeFocused();
    await expect(main.getByRole('searchbox')).toHaveValue('ventas de la');
    await main.getByRole('searchbox').press('Escape');
    await expect(main.getByRole('searchbox')).not.toBeFocused();
    await expect(main.getByRole('searchbox')).toHaveValue('ventas de la');
    await expect(phrase).toBeVisible();
    await page.getByRole('button', { name: 'Más de Movimientos' }).click();
    await chooseItem(page, 'Elegir varios');
  } else await main.getByRole('button', { name: 'Elegir', exact: true }).click();
  const boxes = main.getByRole('checkbox', { name: /Ventas de la/ });
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  const bar = page.getByRole('toolbar', { name: 'Acciones sobre lo marcado' });
  await expect(bar).toContainText('2 marcados');
  await page.keyboard.press('Escape');
  await expect(bar).toBeHidden();
  await main.getByRole('button', { name: /^Quitar.*«?ventas de la/ }).first().click();
  await expect(phrase).toHaveCount(0);
});

test('lo marcado se exporta a Excel con sus movimientos y el resumen de eso mismo', async ({ page, colmado, mobile }) => {
  // «Todo»: el filtro no recorta ningún periodo.
  await go(page, `/e/${colmado}/movimientos?periodo=all`);
  const main = page.getByRole('main');
  await searchList(page, mobile, 'ventas de la');
  if (mobile) {
    await page.getByRole('button', { name: 'Más de Movimientos' }).click();
    await page.getByRole('menuitem', { name: 'Elegir varios' }).click();
  } else await main.getByRole('button', { name: 'Elegir', exact: true }).click();
  const boxes = main.getByRole('checkbox', { name: /Ventas de la/ });
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  const bar = page.getByRole('toolbar', { name: 'Acciones sobre lo marcado' });
  await expect(bar).toContainText('2 marcados');
  await bar.getByRole('button', { name: 'Más acciones' }).click();
  const [download] = await Promise.all([page.waitForEvent('download'), page.getByRole('menuitem', { name: 'Exportar' }).click()]);
  expect(download.suggestedFilename()).toMatch(/marcados.*\.xlsx$/);
  const sheets = await readXlsxFile(await readFile((await download.path()) ?? ''));
  expect(sheets.map((s) => s.sheet).slice(0, 2)).toEqual(['Movimientos', 'Resumen']);
  const [movements, summary] = sheets;
  const listed = movements!.data.filter((r) => r.some((c) => typeof c === 'string' && c.startsWith('Ventas de la')));
  expect(listed).toHaveLength(2);
  // El resumen suma esas dos entradas y nada más.
  const header = movements!.data.find((r) => r.includes('Entrada'))!;
  const total = listed.reduce((sum, r) => sum + Number(r[header.indexOf('Entrada')]), 0);
  expect(total).toBeGreaterThan(0);
  expect(summary!.data.flat().some((c) => typeof c === 'number' && Math.abs(c - total) < 0.005)).toBe(true);
});

const sums = (page: Page) => page.getByRole('main').getByRole('region', { name: 'Lo que entró y salió' });
const movements = (page: Page) => page.getByRole('main').getByRole('list', { name: 'Movimientos' });

test('un tramo elegido con el teclado en el dibujo estrecha la lista, y se quita', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const dayNumbers = movements(page).locator('.lg-day__name strong');
  await expect(dayNumbers.first()).toBeVisible();
  const latest = await dayNumbers.first().innerText();
  // Los dos primeros días del mes: Inicio va al primero y Mayús + flecha crece.
  await sums(page).getByRole('listbox', { name: 'Cada día' }).focus();
  await page.keyboard.press('Home');
  await expect(page).toHaveURL(/dias=(\d{4}-\d{2})-01\.\.\1-01/);
  await page.keyboard.press('Shift+ArrowRight');
  await expect(page).toHaveURL(/dias=(\d{4}-\d{2})-01\.\.\1-02/);
  await expect(sums(page).getByRole('group', { name: 'Los días elegidos' })).toBeVisible();
  await expect.poll(async () => (await dayNumbers.allInnerTexts()).filter((d) => Number(d) > 2)).toEqual([]);
  await page.keyboard.press('Escape');
  await expect(page).not.toHaveURL(/dias=/);
  await expect(sums(page).getByRole('group', { name: 'Los días elegidos' })).toHaveCount(0);
  await expect(dayNumbers.first()).toHaveText(latest);
});

test('tocar «Salió» deja solo las salidas, y tocarlo otra vez lo quita', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const out = sums(page).getByRole('button', { name: /^Salió/ });
  // Cómo se lee la cifra de cada fila dice de qué tipo es.
  const amounts = (kind: RegExp) => movements(page).getByRole('img', { name: kind });
  await expect(amounts(/^entrada de /).first()).toBeAttached();
  await out.click();
  await expect(out).toHaveAttribute('aria-pressed', 'true');
  await expect(amounts(/^(entrada|transferencia|saldo inicial) de /)).toHaveCount(0);
  await expect(amounts(/^salida de /).first()).toBeAttached();
  await out.click();
  await expect(out).toHaveAttribute('aria-pressed', 'false');
  await expect(amounts(/^entrada de /).first()).toBeAttached();
});

test('una vista guardada se abre desde el título', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const main = page.getByRole('main');
  const title = titleMenu(page, mobile);
  // El ejemplo trae esta: las salidas del mes.
  await title.getByRole('button', { name: 'Movimientos', exact: true }).click();
  await chooseItem(page, 'Gastos de este mes');
  await expect(title.getByRole('button', { name: 'Gastos de este mes', exact: true })).toBeVisible();
  await expect(page).toHaveURL(/[?&]f=/);
  await expect(main.getByRole('button', { name: /solo salidas/ }).first()).toBeVisible();
  await expect(movements(page).getByRole('img', { name: /^entrada de / })).toHaveCount(0);
});

test('con varias fichas puestas, todas y sus dos acciones quedan a la vista', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/movimientos`);
  await searchList(page, false, 'transporte julio');
  const chips = page.getByRole('group', { name: 'Filtros' });
  await expect(chips).toContainText('transporte');
  const wide = page.viewportSize()!.width;
  for (const button of await chips.getByRole('button').all()) {
    const box = (await button.boundingBox())!;
    expect(box.x, await button.innerText()).toBeGreaterThanOrEqual(0);
    expect(box.x + box.width, await button.innerText()).toBeLessThanOrEqual(wide);
  }
  await expect(chips.getByRole('button', { name: 'Quitar filtros' })).toBeVisible();
  await expect(chips.getByRole('button', { name: 'Guardar vista' })).toBeVisible();
});
