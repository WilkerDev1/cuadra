// Anotar con lo mínimo, repartir desde el mismo formulario y retomar un lote que quedó a medias.
import { readFile } from 'node:fs/promises';
import readXlsxFile from 'read-excel-file/node';
import { expect, go, test } from './fixtures';
import { chooseItem, concept, keypad, searchList, sheet } from './helpers';

const incomplete = Buffer.from(JSON.stringify({ incomplete: true })).toString('base64url');

test('una salida solo con el monto se guarda y queda por completar', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await keypad(page, '87');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('87');
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  // Se llama como su tipo y queda en «Por completar», donde se le pone la categoría.
  await go(page, `/e/${colmado}/movimientos?f=${incomplete}`);
  await page.getByRole('main').getByRole(mobile ? 'listitem' : 'row').filter({ hasText: '87.00' }).getByRole('link', { name: /^Salida/ }).click();
  await expect(page.getByRole('link', { name: /Por completar/ })).toBeVisible();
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
  const row = page.getByRole('main').getByRole(mobile ? 'listitem' : 'row').filter({ hasText: 'Compra de pan para reventa' }).first();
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
  // En el teléfono el campo vuelve a ser un icono, y tocar la frase lo abre con lo escrito.
  if (mobile) {
    await expect(main.getByRole('searchbox')).toBeHidden();
    await phrase.click();
    await expect(main.getByRole('searchbox')).toBeFocused();
    await expect(main.getByRole('searchbox')).toHaveValue('ventas de la');
    await main.getByRole('searchbox').press('Escape');
    await expect(main.getByRole('button', { name: 'Buscar en la lista' })).toBeFocused();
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
