// Editar, anular y restaurar un movimiento: cada paso queda en su historial y en el historial general.
import type { Locator, Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { chooseItem } from './helpers';

function detail(page: Page, mobile: boolean) {
  return mobile ? page.getByRole('dialog').last() : page.getByRole('complementary', { name: 'Detalle' });
}

/** El historial va plegado al pie de la ficha. */
async function history(panel: Locator): Promise<Locator> {
  const box = panel.locator('details').filter({ has: panel.page().locator('summary', { hasText: /^Historial/ }) });
  if ((await box.getAttribute('open')) === null) await box.locator('summary').click();
  return box;
}

test('editar, anular y restaurar con historial', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos`);
  await page.getByRole('main').locator('a[href*="/movimientos/"]').first().click();
  await page.waitForURL(/\/movimientos\/[\w-]+$/);
  const txPath = new URL(page.url()).hash.replace(/^#/, '');

  // Editar el concepto.
  await go(page, txPath);
  let panel = detail(page, mobile);
  await panel.getByRole('button', { name: 'Editar', exact: true }).click();
  const form = mobile ? page.getByRole('dialog', { name: 'Editar movimiento' }) : page.getByRole('region', { name: 'Editar movimiento' });
  const concept = form.getByRole('textbox', { name: 'Concepto' });
  await concept.fill('Concepto editado por E2E');
  await form.getByRole('button', { name: /^(Guardar|Guardar cambios)$/ }).first().click();
  await expect(form).toBeHidden();

  await go(page, txPath);
  panel = detail(page, mobile);
  await expect(panel).toContainText('Concepto editado por E2E');
  await expect(await history(panel)).toContainText('Editado');

  // Anular no pregunta si nada lo impide; el motivo se pone después, en la misma ficha.
  await panel.getByRole('button', { name: 'Más acciones' }).click();
  await chooseItem(page, 'Anular');
  await panel.getByRole('button', { name: /Motivo/ }).click();
  await panel.getByRole('textbox', { name: 'Motivo' }).fill('Prueba E2E');
  await panel.getByRole('textbox', { name: 'Motivo' }).press('Enter');
  await expect(panel).toContainText('Prueba E2E');
  await expect(await history(panel)).toContainText('Anulado');

  await panel.getByRole('button', { name: 'Restaurar', exact: true }).click();
  await expect(await history(panel)).toContainText('Restaurado');
  await expect(panel.getByRole('button', { name: 'Editar', exact: true })).toBeVisible();

  // El historial general recoge los tres pasos.
  await go(page, `/e/${colmado}/historial`);
  const main = page.getByRole('main');
  for (const action of ['Editado', 'Anulado', 'Restaurado']) await expect(main.getByText(action, { exact: true }).first()).toBeVisible();
});
