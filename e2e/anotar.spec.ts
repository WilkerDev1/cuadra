// Anotar con el teclado propio (móvil) o con el campo de monto (escritorio) y transferir entre cuentas.
import { expect, go, test } from './fixtures';
import { balanceOf, concept, expectBalance, keypad, searchList } from './helpers';

test('anotar una salida con aritmética y ver bajar el saldo', async ({ page, colmado, mobile }) => {
  const before = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/nuevo?tipo=salida&cuenta=`);
  const form = mobile ? page.getByRole('dialog', { name: 'Nuevo movimiento' }) : page.getByRole('region', { name: 'Nuevo movimiento' });
  await expect(form.getByRole('radio', { name: 'Salida' })).toBeChecked();
  if (mobile) await keypad(page, '1500+250*2');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('1500+250*2');
  await expect(form.getByRole('status').first()).toContainText('2,000.00');
  await concept(form).fill('Prueba E2E: compra de fundas');
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
  await expectBalance(page, colmado, 'Caja', before - 200_000);
  await go(page, `/e/${colmado}/movimientos`);
  await expect(page.getByRole('main').getByText('Prueba E2E: compra de fundas').first()).toBeVisible();
});

test('cerrar con cambios pregunta, y la pregunta queda por encima de los botones de guardar', async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'en escritorio es una pantalla, no una hoja');
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await keypad(page, '1500');
  await form.getByRole('button', { name: 'Cerrar' }).click();
  const ask = form.getByRole('alertdialog', { name: '¿Descartar los cambios?' });
  // `click` falla si otro elemento está encima: pasaba con la barra fija de «Anotar salida».
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(ask).toBeHidden();
  await expect(form.getByRole('status').first()).toContainText('1,500.00');
  await form.getByRole('button', { name: 'Cerrar' }).click();
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(form).toBeHidden();
});

test('transferencia entre cuentas mueve el saldo de las dos', async ({ page, colmado, mobile }) => {
  const caja = await balanceOf(page, colmado, 'Caja');
  const banco = await balanceOf(page, colmado, 'Banco');
  await go(page, `/e/${colmado}/transferencia`);
  const form = mobile ? page.getByRole('dialog', { name: /Transferencia/ }) : page.getByRole('region', { name: /Transferencia/ });
  await expect(form).toBeVisible();
  if (mobile) await keypad(page, '5000');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('5000');
  const note = concept(form);
  if (await note.isVisible()) await note.fill('Depósito E2E');
  await form.getByRole('button', { name: 'Transferir', exact: true }).click();
  await expect(form).toBeHidden();
  await expectBalance(page, colmado, 'Caja', caja - 500_000);
  await expectBalance(page, colmado, 'Banco', banco + 500_000);
});

test('dos toques seguidos en «Anotar salida» anotan un solo movimiento', async ({ page, colmado, mobile }) => {
  const before = await balanceOf(page, colmado, 'Caja');
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = mobile ? page.getByRole('dialog', { name: 'Nuevo movimiento' }) : page.getByRole('region', { name: 'Nuevo movimiento' });
  if (mobile) await keypad(page, '300');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('300');
  await concept(form).fill('Doble toque E2E');
  // Los dos clics en la misma tarea del navegador: es lo que pasa cuando la pantalla va lenta y se encolan.
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).evaluate((b: HTMLElement) => {
    b.click();
    b.click();
  });
  await expect(form).toBeHidden();
  // Cerrar una vez, no dos: seguimos dentro del espacio.
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}`));
  await expectBalance(page, colmado, 'Caja', before - 30_000);
  await go(page, `/e/${colmado}/movimientos`);
  await searchList(page, mobile, 'Doble toque E2E');
  const totals = page.getByRole('region', { name: 'Lo que entró y salió' });
  // La cifra va sin signo: que es una salida lo dice su rótulo.
  await expect(totals.getByRole('button', { name: /^Salió/ })).toContainText(/Salió\s*RD\$300\.00/);
  // El texto entero de la cuenta: pegado detrás van los días del dibujo.
  await expect(totals.getByText('1 movimiento', { exact: true })).toBeVisible();
});

test('en el teléfono, Esc en el buscador de categoría no cierra la hoja', async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'en escritorio Nuevo es una pantalla, no una hoja');
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await keypad(page, '350');
  await form.getByRole('group', { name: 'Categoría' }).getByRole('button', { name: 'Todas' }).click();
  const search = form.getByRole('combobox', { name: 'Categoría' });
  await search.fill('nómi');
  await search.press('Escape');
  await expect(search).toHaveValue('');
  await expect(form).toBeVisible();
  await expect(form.getByRole('alertdialog')).toHaveCount(0);
  await expect(form.getByRole('status').first()).toContainText('350.00');
});

test('cambiar el ancho de la ventana a mitad de un formulario no borra lo escrito', async ({ page, colmado, mobile }) => {
  test.skip(mobile);
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = page.getByRole('region', { name: 'Nuevo movimiento' }).or(page.getByRole('dialog', { name: 'Nuevo movimiento' }));
  await form.getByRole('textbox', { name: 'Monto' }).fill('450');
  await concept(form).fill('Bombillos');
  // El panel fijo pasa a hoja, la hoja al teléfono, y vuelta.
  for (const width of [1100, 390, 1440]) {
    await page.setViewportSize({ width, height: 900 });
    await expect(page.getByRole(width === 1440 ? 'region' : 'dialog', { name: 'Nuevo movimiento' })).toBeVisible();
    await expect(concept(form)).toHaveValue('Bombillos');
  }
  await expect(form.getByRole('textbox', { name: 'Monto' })).toHaveValue('450');
  // Esc desde un campo sigue preguntando antes de cerrar. Si las sugerencias están abiertas, el primero las cierra a ellas.
  await expect(async () => {
    await concept(form).press('Escape');
    await expect(page.getByRole('dialog', { name: '¿Descartar los cambios?' })).toBeVisible({ timeout: 1_000 });
  }).toPass();
});

for (const height of [undefined, 667])
  test(`tras «Anotar y otro», el aviso no tapa el monto de la hoja siguiente${height === undefined ? '' : ` a 390×${height}`}`, async ({ page, colmado, mobile }) => {
    test.skip(!mobile, 'En escritorio el aviso sale fuera del formulario');
    if (height !== undefined) await page.setViewportSize({ width: 390, height });
    await go(page, `/e/${colmado}/nuevo?tipo=salida`);
    const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
    await keypad(page, '75');
    await form.getByRole('button', { name: 'Anotar y otro', exact: true }).click();
    const notice = page.locator('.ui-toast', { hasText: 'Anotado' });
    await expect(notice).toBeVisible();
    // Antes de teclear el siguiente (ahí el aviso ya se quita solo): el visor entero, con su cero y lo que va anotado,
    // queda por encima.
    const display = form.locator('.ui-keypad__display');
    await expect(display).toContainText('1 anotado');
    await expect
      .poll(async () => {
        const [d, n] = [await display.boundingBox(), await notice.boundingBox()];
        return Math.round(n!.y - (d!.y + d!.height));
      })
      .toBeGreaterThanOrEqual(0);
    await notice.getByRole('button', { name: 'Deshacer' }).click();
    await expect(notice).toBeHidden();
  });
