// «Anotar varios» con un papel que no cuadra: se anota igual y el lote queda señalado.
import { expect, go, test } from './fixtures';
import { balanceOf, chooseItem, expectBalance, keypad } from './helpers';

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

test('lo que el libro no admite se queda con su motivo y, ya arreglado, se suma al mismo lote', async ({ page, colmado, mobile }) => {
  const cash = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/cierres`);
  await page.getByRole('main').getByRole('button', { name: /^Cerrar (con \d+ pendientes?|\w+)$/ }).click();
  await page.getByRole('dialog', { name: /^¿Cerrar / }).getByRole('button', { name: 'Cerrar el mes' }).click();
  await expect(page.getByRole('dialog', { name: /^¿Cerrar / })).toBeHidden();

  await go(page, `/e/${colmado}/captura`);
  const main = page.getByRole('dialog', { name: 'Anotar varios' });
  await page.getByRole('button', { name: 'Más', exact: true }).click();
  await chooseItem(page, 'Ponerle nombre');
  const naming = page.getByRole('dialog', { name: 'Ponerle nombre' });
  await naming.getByRole('textbox', { name: 'Ponerle nombre' }).fill('Lote E2E a medias');
  await naming.getByRole('button', { name: 'Listo' }).click();
  await page.locator('[data-paper-total]').fill('900');
  for (const line of ['Hielo E2E 400', '5/1/2020 Fundas E2E 500']) {
    await page.locator('[data-write]').fill(line);
    await page.keyboard.press('Enter');
  }
  // La segunda cae en un periodo cerrado: lo dice su fila antes de guardar, y no suma.
  const why = main.getByText('Esa fecha está en un periodo cerrado.');
  await expect(why).toBeVisible();
  const gap = main.getByRole('region', { name: 'Contra el papel' });
  await expect(gap).toContainText('Faltan');
  await expect(gap).toContainText('500.00');
  await expect(page.locator('[data-save]')).toHaveText('Anotar 1 de 2');
  await page.locator('[data-save]').click();
  await expect(page.getByText('Guardado 1 movimiento')).toBeVisible();

  // Cerrar la app a medias: lo guardado ya no está en el borrador y lo que queda sigue contando contra el mismo papel.
  await page.reload();
  await expect(main.getByText('Quedó 1 línea sin guardar.')).toBeVisible();
  await expect(main.getByText('Hielo E2E')).toHaveCount(0);
  await expect(why).toBeVisible();
  await expect(gap).toContainText('Faltan');
  await expect(gap).toContainText('500.00');
  if (mobile) {
    await main.locator('.bt-line__open').click();
    await main.getByRole('group', { name: 'Fila 1' }).getByRole('button', { name: /^Fecha: / }).click();
    await page.getByRole('dialog', { name: 'Fecha' }).getByRole('button', { name: /^Hoy/ }).click();
    await main.getByRole('button', { name: 'Listo' }).click();
  } else {
    await main.getByRole('textbox', { name: 'Fecha, fila 1' }).fill('hoy');
    await page.keyboard.press('Tab');
  }
  await expect(why).toHaveCount(0);
  await expect(gap).toContainText('Cuadra');
  await page.locator('[data-save]').click();
  await expect(main.getByRole('region', { name: 'Anotado' })).toContainText('1 anotado');
  await expect(main.getByRole('region', { name: 'Anotado' })).toContainText('900.00');
  await expectBalance(page, colmado, 'Caja', cash - 90_000);

  // Un solo lote con las dos, y sin aviso de descuadre.
  await go(page, `/e/${colmado}/lotes`);
  const batch = page.getByRole('main').getByRole('listitem').filter({ hasText: 'Lote E2E a medias' });
  await expect(batch).toHaveCount(1);
  await expect(batch).toContainText('2 mov.');
  await expect(batch).toContainText('Cuadra');
});
