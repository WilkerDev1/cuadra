// «Anotar varios» con un papel que no cuadra: se anota igual y el lote queda señalado.
import { expect, go, test } from './fixtures';
import { chooseItem, keypad } from './helpers';

test('anotar varios con el papel descuadrado: el lote queda señalado', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/captura`);
  const main = page.getByRole('dialog', { name: 'Anotar varios' });
  await expect(main.getByRole('heading', { level: 1, name: 'Anotar varios' })).toBeAttached();
  await page.getByRole('button', { name: 'Más', exact: true }).click();
  await chooseItem(page, 'Ponerle nombre');
  const naming = page.getByRole('dialog', { name: 'Ponerle nombre' });
  await naming.getByRole('textbox', { name: 'Ponerle nombre' }).fill('Lote E2E descuadrado');
  await naming.getByRole('button', { name: 'Listo' }).click();
  await expect(naming).toBeHidden();
  await page.locator('[data-paper-total]').fill('1000');
  const lines = [['400', 'Fundas E2E'], ['500', 'Hielo E2E']] as const;
  if (mobile) {
    await main.getByRole('button', { name: 'Usar las teclas de montos' }).click();
    for (const [amount, text] of lines) {
      await page.locator('[data-write]').fill(text);
      await keypad(page, amount);
      await page.getByRole('button', { name: 'Añadir', exact: true }).click();
    }
    // Con las teclas de montos abiertas no hay botón de guardar: se vuelve al teclado.
    await main.getByRole('button', { name: 'Usar el teclado' }).click();
  } else {
    for (const [i, [amount, text]] of lines.entries()) {
      await main.getByRole('textbox', { name: `Concepto, fila ${i + 1}` }).fill(text);
      await main.getByRole('textbox', { name: `Sale, fila ${i + 1}` }).fill(amount);
    }
    await page.keyboard.press('Tab');
  }
  const gap = main.getByRole('region', { name: 'Contra el papel' });
  await expect(gap).toContainText('Faltan');
  await expect(gap).toContainText('100.00');
  await expect(gap).toContainText('900.00');
  // El descuadre se acepta a sabiendas: el botón lo dice.
  await expect(page.locator('[data-save]')).toHaveText('Anotar los 2 sin cuadrar');
  await page.locator('[data-save]').click();
  await expect(main.getByRole('region', { name: 'Anotado' })).toContainText('2 anotados');
  await go(page, `/e/${colmado}/lotes?ver=descuadrados`);
  const row = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Lote E2E descuadrado' }).first();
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
