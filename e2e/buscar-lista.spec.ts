// El buscador de Movimientos entiende montos y fechas dichos: cada uno se ve en su ficha y se quita solo.
import type { Locator } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { searchList } from './helpers';

test('«luz mes pasado» encuentra la luz, lo dice en fichas y al quitar la fecha vuelve el mes', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const main = page.getByRole('main');
  // El periodo y el campo van arriba, antes de las cifras: también en el teléfono, donde el marco disuelve la cabecera.
  const top = async (of: Locator) => (await of.boundingBox())!.y;
  expect(await top(main.getByRole('searchbox'))).toBeLessThan(await top(main.getByText('Entró').first()));
  await searchList(page, mobile, 'luz mes pasado');
  const said = main.getByRole('group', { name: 'Filtros', exact: true });
  await expect(said.getByRole('button', { name: /con «luz»/ }).first()).toBeVisible();
  // La fecha dicha abre todas las fechas, a la vista; y la factura de luz sale, aunque allí la categoría ya es otra.
  await expect(main.getByRole('button', { name: 'Periodo: Todo' })).toBeVisible();
  await expect(main.getByText('Factura de electricidad').first()).toBeVisible();
  await said.getByRole('button', { name: /^Quitar.*en /i }).click();
  await expect(main.getByRole('button', { name: 'Periodo: Este mes' })).toBeVisible();
  await expect(said.getByRole('button', { name: /con «luz»/ }).first()).toBeVisible();
  // En el mismo renglón va también guardar la vista: se cuentan las fichas, por su botón de quitar.
  await expect(said.getByRole('button', { name: /^Quitar/ })).toHaveCount(1);
});
