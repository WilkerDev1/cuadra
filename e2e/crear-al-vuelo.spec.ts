// Lo que falta se crea escribiendo su nombre, sin salir de Nuevo movimiento ni responder a un diálogo.
import { expect, go, test } from './fixtures';
import { expectBalance, keypad, sheet } from './helpers';

test('cuenta y persona nuevas desde Nuevo movimiento', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/nuevo?tipo=entrada`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await keypad(page, '1200');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('1200');
  await form.getByRole('textbox', { name: 'Concepto' }).fill('Venta E2E al vuelo');

  if (mobile) await form.getByRole('button', { name: /^Cuenta: .*Cambiar/ }).click();
  const account = form.getByRole('combobox', { name: 'Cuenta' });
  await account.fill('banco e2e');
  await expect(form.getByRole('option', { name: 'Crear «banco e2e»' })).toBeVisible();
  await account.press('Enter');
  await expect(page.getByText('Cuenta «banco e2e» creada')).toBeVisible();

  if (mobile) await form.getByRole('button', { name: 'Más campos' }).click();
  const person = form.getByRole('combobox', { name: 'Cliente o proveedor' });
  await person.fill('Panaderia El Buen Trijo');
  // La parecida está a la vista, como una opción más; Enter crea la nueva.
  await expect(form.getByRole('option', { name: 'Panadería El Buen Trigo' })).toBeVisible();
  await person.fill('Doña Prueba');
  await person.press('Enter');
  await expect(page.getByText('Se añadió «Doña Prueba»')).toBeVisible();
  await expect(person).toHaveValue('Doña Prueba');
  await expect(page.getByRole('alertdialog')).toHaveCount(0);

  await form.getByRole('button', { name: mobile ? 'Anotar entrada' : 'Guardar', exact: true }).click();
  await expect(form).toBeHidden();
  await expectBalance(page, colmado, 'banco e2e', 120_000);
});

test('Esc cierra la lista y no la hoja; Tab elige lo que se escribió', async ({ page, colmado, mobile }) => {
  test.skip(mobile, 'teclado físico');
  await go(page, `/e/${colmado}/nuevo?tipo=salida`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  const account = form.getByRole('combobox', { name: 'Cuenta' });
  const before = await account.inputValue();
  await account.fill('ban');
  await expect(form.getByRole('option', { name: /^Banco/ })).toBeVisible();
  await account.press('Escape');
  await expect(form).toBeVisible();
  await expect(account).toHaveValue(before);
  await account.fill('ban');
  await account.press('Tab');
  await expect(account).toHaveValue('Banco');
  await expect(account).not.toBeFocused();
});
