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
