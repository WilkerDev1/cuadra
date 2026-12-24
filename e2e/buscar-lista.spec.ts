// El buscador de Movimientos entiende montos y fechas dichos: cada uno se ve en su ficha y se quita solo.
import { expect, go, test } from './fixtures';
import { searchList } from './helpers';

test('«luz mes pasado» encuentra la luz, lo dice en fichas y al quitar la fecha vuelve el mes', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos`);
  const main = page.getByRole('main');
  await searchList(page, mobile, 'luz mes pasado');
  const said = main.getByRole('group', { name: 'Filtros', exact: true });
  await expect(said.getByRole('button', { name: /con «luz»/ }).first()).toBeVisible();
  // La fecha dicha abre todas las fechas, a la vista; y la factura de luz sale, aunque allí la categoría ya es otra.
  await expect(main.getByRole('button', { name: 'Periodo: Todo' })).toBeVisible();
  await expect(main.getByText('Factura de electricidad').first()).toBeVisible();
  await said.getByRole('button', { name: /^Quitar.*en /i }).click();
  await expect(main.getByRole('button', { name: 'Periodo: Este mes' })).toBeVisible();
  await expect(said.getByRole('button', { name: /con «luz»/ }).first()).toBeVisible();
  await expect(said.getByRole('button')).toHaveCount(2);
});
