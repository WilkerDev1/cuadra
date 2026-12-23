// Las piezas comunes de los formularios que solo fallan con el foco y el ratón de verdad.
import { expect, go, test } from './fixtures';
import { sheet } from './helpers';

test('la fecha elegida en el calendario se queda al salir del campo', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/deudas/nueva`);
  const form = sheet(page, mobile, /deuda/i);
  const date = form.getByRole('textbox', { name: 'Fecha', exact: true });
  await date.click();
  const calendar = page.getByRole('dialog', { name: 'Fecha', exact: true });
  await calendar.getByRole('button', { name: 'Mes anterior' }).click();
  const day = calendar.getByRole('gridcell', { name: / 10 / });
  await day.click();
  await expect(calendar).toBeHidden();
  await expect(date).toHaveValue(/10/);
  // Salir del campo lee lo escrito: no puede ser lo que había antes de elegir.
  await date.blur();
  await expect(date).toHaveValue(/^10 /);
});

test('un campo nuevo descartado no vuelve a salir', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/campos`);
  const open = () => page.getByRole('button', { name: 'Nuevo campo' }).first().click();
  await open();
  const form = page.getByRole('dialog', { name: 'Nuevo campo' });
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Placa');
  await form.getByRole('button', { name: 'Cerrar' }).click();
  await form.getByRole('button', { name: 'Descartar' }).click();
  await expect(form).toBeHidden();
  await open();
  await expect(form.getByRole('textbox', { name: 'Nombre' })).toHaveValue('');
});
