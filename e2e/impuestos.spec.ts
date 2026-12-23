// Impuestos: poner los datos fiscales, arreglar lo que falta y sacar el 606 para marcarlo.
import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';

const main = (page: Page) => page.getByRole('main');
/** La misma tarea es hoja en el teléfono y panel de detalle en escritorio. */
const sheet = (page: Page) => page.getByRole('dialog').or(page.getByRole('complementary', { name: 'Detalle' }));
const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last();
/** De los espacios de ejemplo, el que declara: una empresa de servicios con sus datos fiscales puestos. */
async function studio(page: Page): Promise<string> {
  await go(page, '/');
  await main(page).getByText('Estudio Creativo Brisa, SRL', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: /Estudio Creativo Brisa/ })).toBeAttached();
  return wsFromUrl(page);
}
/** El mes pasado, que es el que se está presentando. */
async function month(page: Page, ws: string): Promise<void> {
  await go(page, `/e/${ws}/impuestos`);
  await expect(main(page).getByText('ITBIS a pagar', { exact: true })).toBeVisible();
}

test('datos fiscales: con una pieza y dos respuestas ya se sabe qué toca', async ({ page, colmado, mobile }) => {
  // Sin el módulo no hay nada de esto.
  await expect(page.getByRole('link', { name: 'Impuestos', exact: true })).toHaveCount(0);
  await go(page, `/e/${colmado}/ajustes/modulos`);
  await page.getByRole('switch', { name: /Impuestos/ }).click();
  await go(page, `/e/${colmado}/impuestos`);
  await main(page).getByRole('link', { name: 'Una empresa' }).click();
  await expect(sheet(page).getByText('Compras · 606')).toBeVisible();
  await expect(sheet(page).getByText('Seguridad social · TSS')).toBeVisible();
  // Lo que toca cambia mientras se contesta.
  await sheet(page).getByRole('radio', { name: 'No', exact: true }).first().click();
  await expect(sheet(page).getByText('Seguridad social · TSS')).toHaveCount(0);
  await sheet(page).getByRole('textbox', { name: /RNC de la empresa/ }).fill('130555011');
  await sheet(page).getByRole('button', { name: 'Ver lo que me toca' }).click();
  await expect(main(page).getByRole('heading', { name: 'Lo que te toca' })).toBeVisible();
  await expect(main(page).getByRole('link', { name: /Compras · 606/ })).toBeVisible();
  // Y al anotar ya se puede marcar el ITBIS: sin eso el mes saldría siempre en cero.
  await page.keyboard.press('s');
  if (mobile) await page.getByRole('button', { name: 'Más campos' }).click();
  await expect(page.getByRole('button', { name: 'ITBIS 18 %' })).toBeVisible();
});

test('por arreglar: uno tras otro sin volver a la lista, y se deshace', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await month(page, ws);
  const count = main(page).getByRole('heading', { name: /por arreglar$/ });
  const before = Number.parseInt((await count.textContent())!, 10);
  await main(page).getByRole('button', { name: 'Arreglar' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  // Uno mal escrito no se guarda; el número bueno pasa solo al siguiente.
  await sheet(page).getByRole('textbox', { name: /Número, enlace del QR o XML/ }).fill('B01');
  await sheet(page).getByRole('button', { name: 'Guardar y seguir' }).click();
  await expect(sheet(page).getByText(/Un comprobante es B o E/)).toBeVisible();
  await sheet(page).getByRole('button', { name: 'No me dieron' }).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el RNC o la cédula', exact: true })).toBeVisible();
  await undo(page).click();
  await expect(sheet(page).getByRole('heading', { name: 'Falta el comprobante', exact: true })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Cerrar' }).first().click();
  await expect(count).toHaveText(new RegExp(`^${before} `));
});

test('606: arreglado, se baja con su nombre, se marca presentado y se deshace', async ({ page, colmado: _ }) => {
  const ws = await studio(page);
  await month(page, ws);
  await main(page).getByRole('button', { name: 'Arreglar' }).click();
  const title = sheet(page).getByRole('heading', { level: 3 });
  // Lo que falta depende del día en que se cargó el ejemplo: se contesta lo que vaya saliendo.
  for (let step = 0; step < 6; step += 1) {
    const asked = (await title.textContent()) ?? '';
    if (asked.startsWith('Nada por arreglar')) break;
    if (asked === 'Falta el comprobante') await sheet(page).getByRole('button', { name: 'No me dieron' }).click();
    else {
      await sheet(page).getByRole('textbox').first().fill(asked === '¿Qué comprobante corrige?' ? 'B0100000777' : '130555011');
      await sheet(page).getByRole('button', { name: /^Guardar/ }).click();
    }
    await expect(title).not.toHaveText(asked);
  }
  await expect(title).toHaveText(/^Nada por arreglar en /);
  await sheet(page).getByRole('button', { name: 'Ver Compras · 606' }).click();

  const [file] = await Promise.all([page.waitForEvent('download'), main(page).getByRole('button', { name: 'Bajar el archivo' }).click()]);
  expect(file.suggestedFilename()).toMatch(/606.*\.txt$/i);
  const lines = readFileSync((await file.path())!, 'utf8').split('\r\n').filter(Boolean);
  expect(lines[0]).toMatch(/^606\|130555011\|\d{6}\|\d+$/);
  expect(lines).toHaveLength(Number(lines[0]!.split('|')[3]) + 1);

  await main(page).getByRole('button', { name: 'Marcar presentado' }).click();
  await sheet(page).getByRole('textbox', { name: /Número de recepción/ }).fill('E2E-606');
  await sheet(page).getByRole('button', { name: 'Marcar presentado' }).click();
  await expect(main(page).getByText(/^Presentado el /)).toBeVisible();
  await expect(main(page).getByText('n.º E2E-606')).toBeVisible();
  await undo(page).click();
  await expect(main(page).getByRole('button', { name: 'Marcar presentado' })).toBeVisible();
});
