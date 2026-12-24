// Editar, anular y restaurar un movimiento: cada paso queda en su historial y en el historial general.
import type { Locator, Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { chooseItem, searchList } from './helpers';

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
  // Una venta: según el día, lo primero del ejemplo es una transferencia, que no lleva concepto.
  await page.getByRole('main').locator('a[href*="/movimientos/"]').filter({ hasText: /Ventas? de/ }).first().click();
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

  // El historial general recoge los tres pasos, y cada uno lleva al movimiento.
  await go(page, `/e/${colmado}/historial`);
  const main = page.getByRole('main');
  const about = (did: RegExp) => main.getByRole('link').filter({ hasText: 'Concepto editado por E2E' }).filter({ hasText: did });
  await expect(about(/Se editó el n\.º/)).toBeVisible();
  await expect(about(/Se restauró el n\.º/)).toBeVisible();
  // El motivo se escribió después, pero es de la anulación: una sola entrada.
  await expect(about(/Se anuló el n\.º/)).toContainText('Prueba E2E');
  await about(/Se anuló el n\.º/).click();
  await expect(page).toHaveURL(new RegExp(txPath));
  await expect(detail(page, mobile)).toContainText('Concepto editado por E2E');
});

test('lo hecho de una vez se despliega, y los atajos filtran sin dejar criterios escondidos', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/historial`);
  const main = page.getByRole('main');
  const list = main.getByRole('list', { name: 'Cambios por día' });
  const bundle = list.getByRole('button', { name: /^Se crearon 6 fijos/ });
  await expect(bundle).toHaveAttribute('aria-expanded', 'false');
  await expect(list.getByRole('link', { name: /^Alquiler del local/ })).toHaveCount(0);
  await bundle.click();
  await expect(bundle).toHaveAttribute('aria-expanded', 'true');
  await expect(list.getByRole('link', { name: /^Alquiler del local/ })).toBeVisible();

  // De un toque: lo anulado este mes. Otro toque lo quita.
  const voided = main.getByRole('button', { name: 'Anulado este mes' });
  await voided.click();
  await expect(voided).toHaveAttribute('aria-pressed', 'true');
  await expect(page).toHaveURL(/periodo=this_month&accion=void/);
  await expect(bundle).toHaveCount(0);
  await voided.click();
  await expect(bundle).toBeVisible();

  // La hoja de filtros: un criterio, dicho en su chip, que se quita ahí mismo.
  await main.getByRole('button', { name: 'Filtros', exact: true }).click();
  const filters = page.getByRole('dialog', { name: 'Filtros' });
  // Sin Libros ni Impuestos, sus cosas no se ofrecen.
  await expect(filters.getByRole('button', { name: 'Fijos', exact: true })).toBeVisible();
  await expect(filters.getByRole('button', { name: 'Catálogo y asientos' })).toHaveCount(0);
  await filters.getByRole('button', { name: 'Fijos', exact: true }).click();
  await filters.getByRole('button', { name: 'Ver cambios' }).click();
  await expect(list.getByRole('listitem').filter({ hasText: /deuda/ })).toHaveCount(0);
  await expect(bundle).toBeVisible();
  await main.getByRole('button', { name: /^Quitar.*Fijos/ }).click();
  await expect(page).toHaveURL(/\/historial$/);
});

test('un cambio a varios a la vez se deshace desde el historial', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/movimientos?periodo=all`);
  await searchList(page, mobile, 'ventas de la');
  const main = page.getByRole('main');
  if (mobile) {
    await page.getByRole('button', { name: 'Más de Movimientos' }).click();
    await chooseItem(page, 'Elegir varios');
  } else await main.getByRole('button', { name: 'Elegir', exact: true }).click();
  const boxes = main.getByRole('checkbox', { name: /Ventas de la/ });
  await boxes.nth(0).click();
  await boxes.nth(1).click();
  const bar = page.getByRole('toolbar', { name: 'Acciones sobre lo marcado' });
  await bar.getByRole('button', { name: 'Más acciones' }).click();
  await chooseItem(page, 'Anular');
  await page.getByRole('button', { name: 'Anular 2', exact: true }).click();
  await expect(page).not.toHaveURL(/\/cambiar/);

  await go(page, `/e/${colmado}/historial`);
  const list = main.getByRole('list', { name: 'Cambios por día' });
  const entry = list.getByRole('listitem').filter({ hasText: 'Se anularon 2 movimientos a la vez' });
  await entry.getByRole('button', { name: 'Deshacer' }).click();
  await expect(list).toContainText('Se deshizo un cambio en 2 movimientos');
  await expect(entry).toContainText('Deshecho');
  await expect(entry.getByRole('button', { name: 'Deshacer' })).toHaveCount(0);
  // Los dos vuelven a contar, y la entrada lleva a ellos.
  await entry.getByRole('link').click();
  await expect(page).toHaveURL(/\/movimientos\?/);
  await expect(main.getByText('Ventas de la').first()).toBeVisible();
  await expect(main.getByText('Anulado', { exact: true })).toHaveCount(0);
});
