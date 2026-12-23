// Ajustes por dentro: lo que se cambia se guarda al momento, se ve y se puede deshacer.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';

const main = (page: Page) => page.getByRole('main');
const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last().click();

test('un campo: añadir, renombrar, ordenar, apartar y eliminar opciones', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/campos`);
  await main(page).getByRole('link', { name: /Método de pago/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Método de pago' })).toBeVisible();
  const options = main(page).getByRole('list', { name: 'Opciones' });
  const row = (name: string) => options.getByRole('button', { name: new RegExp(`^${name}`) });
  const names = async () => (await options.locator('.ajrow__title').allTextContents()).slice(0, 2);

  // La misma casilla busca y añade: lo que ya existe no se repite.
  const box = main(page).getByRole('textbox', { name: 'Buscar o añadir' });
  await box.fill('EFECTIVO');
  await expect(options.locator('.ajfold')).toHaveCount(1);
  await expect(main(page).getByRole('button', { name: 'Añadir' })).toBeDisabled();
  await box.fill('Vale de regalo');
  await main(page).getByRole('button', { name: 'Añadir' }).click();
  await expect(row('Vale de regalo')).toBeVisible();
  await expect(options.locator('.ajfold')).toHaveCount(8);

  // Renombrar se guarda con Intro, y un nombre repetido se dice sin guardarlo.
  await row('Vale de regalo').click();
  const name = options.getByRole('textbox', { name: 'Nombre' });
  await name.fill('cheque');
  await name.press('Enter');
  await expect(options.getByText('Ya hay una opción con ese nombre')).toBeVisible();
  await name.fill('Vale');
  await name.press('Enter');
  await expect(row('Vale')).toBeVisible();

  // Nunca se usó: se elimina sin preguntar y vuelve con Deshacer.
  await options.getByRole('button', { name: 'Eliminar' }).click();
  await expect(options.locator('.ajfold')).toHaveCount(7);
  await undo(page);
  await expect(row('Vale')).toBeVisible();

  // Ordenar con el teclado, desde el asa.
  expect(await names()).toEqual(['Efectivo', 'Transferencia']);
  await options.getByRole('button', { name: 'Mover Efectivo' }).press('ArrowDown');
  await expect.poll(names).toEqual(['Transferencia', 'Efectivo']);

  // La usada no se elimina: se deja de ofrecer.
  await row('Cheque').click();
  await expect(options.getByRole('button', { name: 'Eliminar' })).toHaveCount(0);
  await options.getByRole('button', { name: 'Dejar de ofrecer' }).click();
  await expect(main(page).getByRole('list', { name: 'Ya no se ofrecen' }).getByText('Cheque')).toBeVisible();

  // Todo sigue ahí al volver a abrir.
  await page.reload();
  await expect.poll(names).toEqual(['Transferencia', 'Efectivo']);
  await expect(row('Vale')).toBeVisible();
});

test('las vistas guardadas se renombran, se eliminan y vuelven', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes/vistas`);
  const list = main(page).getByRole('region', { name: 'Movimientos' });
  const fold = (name: string) => list.getByRole('button', { name: new RegExp(`^${name}`) });
  await fold('Anulados').click();
  const name = list.getByRole('textbox', { name: 'Nombre' });
  await name.fill('Los anulados');
  await name.press('Enter');
  await expect(fold('Los anulados')).toBeVisible();
  await list.getByRole('button', { name: 'Eliminar' }).click();
  await expect(fold('Los anulados')).toHaveCount(0);
  // Vuelve como estaba: en su sitio y abierta.
  await undo(page);
  await expect(fold('Los anulados')).toHaveAttribute('aria-expanded', 'true');
  await list.getByRole('button', { name: 'Abrir' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}/movimientos\\?`));
  await expect(page.getByRole('heading', { level: 1, name: 'Movimientos' })).toBeAttached();
});
