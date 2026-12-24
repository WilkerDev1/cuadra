// Captura en lote con total de control que no cuadra: se acepta el descuadre y el lote queda señalado.
import { expect, go, test } from './fixtures';
import { keypad } from './helpers';

test('captura en lote con descuadre aceptado', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { level: 1, name: 'Captura en lote' })).toBeVisible();
  if (mobile) {
    await main.getByRole('button', { name: 'Control' }).click();
    await main.getByRole('textbox', { name: 'Total de control' }).fill('1000');
    await main.getByRole('button', { name: 'Listo' }).click();
    for (const [amount, text] of [['400', 'Fundas E2E'], ['500', 'Hielo E2E']] as const) {
      await keypad(page, amount);
      await main.getByRole('combobox', { name: 'Concepto' }).fill(text);
      await main.getByRole('button', { name: /^Añadir línea/ }).click();
    }
    await main.getByRole('button', { name: /^Cerrar lote/ }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Cerrar igual' }).click();
  } else {
    await main.getByRole('textbox', { name: 'Lote', exact: true }).fill('Lote E2E descuadrado');
    await main.getByRole('textbox', { name: 'Total de control' }).fill('1000');
    await main.getByRole('textbox', { name: 'Concepto, fila 1' }).fill('Fundas E2E');
    await main.getByRole('textbox', { name: 'Monto, fila 1' }).fill('400');
    await main.getByRole('textbox', { name: 'Concepto, fila 2' }).fill('Hielo E2E');
    await main.getByRole('textbox', { name: 'Monto, fila 2' }).fill('500');
    await expect(main.getByRole('region', { name: 'Cinta' })).toContainText('900.00');
    await main.getByRole('button', { name: 'Guardar lote' }).click();
    await page.getByRole('dialog').getByRole('button', { name: 'Guardar igual' }).click();
  }
  await expect(page.getByRole('dialog')).toBeHidden();
  await go(page, `/e/${colmado}/lotes?ver=descuadrados`);
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: mobile ? /2 mov/ : 'Lote E2E descuadrado' }).first();
  await expect(row).toContainText(/Faltan|Sobran/);
  await expect(row).toContainText('100.00');
});

test('lo que no se puede guardar al cerrar el lote se queda en pantalla, con su motivo', async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'la ráfaga es del teléfono');
  const main = page.getByRole('main');
  await go(page, `/e/${colmado}/captura`);
  await keypad(page, '400');
  await main.getByRole('combobox', { name: 'Concepto' }).fill('Hielo E2E');
  await main.getByRole('button', { name: /^Añadir línea/ }).click();
  await keypad(page, '500');
  const chip = main.locator('[data-category]').first();
  const category = (await chip.innerText()).trim();
  await chip.click();
  await main.getByRole('combobox', { name: 'Concepto' }).fill('Fundas E2E');
  await main.getByRole('button', { name: /^Añadir línea/ }).click();

  // La categoría de la segunda línea deja de ofrecerse antes de cerrar: el núcleo no la va a aceptar.
  await go(page, `/e/${colmado}/ajustes/campos`);
  await main.getByRole('link', { name: /Categoría/ }).click();
  const options = main.getByRole('list', { name: 'Opciones' });
  await options.getByRole('button', { name: new RegExp(`^${category}`) }).click();
  await options.getByRole('button', { name: 'Dejar de ofrecer' }).click();
  await expect(main.getByRole('list', { name: 'Ya no se ofrecen' }).getByText(category)).toBeVisible();

  await go(page, `/e/${colmado}/captura`);
  await expect(main.getByText('Quedaron 2 líneas sin guardar.')).toBeVisible();
  await main.getByRole('button', { name: 'Cerrar lote (2)' }).click();

  // La buena se guarda; la otra sigue ahí, se puede tocar y dice por qué no entró.
  await expect(main.getByRole('button', { name: 'Cerrar lote (1)' })).toBeVisible();
  const tape = main.getByRole('region', { name: 'Últimas anotaciones' });
  await expect(tape).toContainText('Fundas E2E');
  await expect(main.getByRole('list', { name: 'No se guardaron' })).toContainText('Esa opción está desactivada');
  await expect(tape).not.toContainText('Hielo E2E');
});
