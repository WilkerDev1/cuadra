// Preguntas: la pestaña sale cuando hay alguna, se contesta en la misma tarjeta y cada paso se deshace.
import { allBooks, expect, go, test, wsFromUrl } from './fixtures';

/** Movimientos con solo salidas: en la primera fila siempre hay algo por lo que preguntar. */
const EXPENSES = Buffer.from(JSON.stringify({ kinds: ['expense'] })).toString('base64url');

test('preguntar por un movimiento, contestar, cerrar y reabrir', async ({ page, colmado }) => {
  const tab = page.getByRole('link', { name: 'Preguntas', exact: true });
  const none = page.getByText('Ninguna pregunta');
  const pick = page.getByRole('button', { name: 'Preguntar por un movimiento' });

  // Sin ninguna no hay pestaña, pero su dirección abre y, en un negocio, dice por dónde se empieza.
  await go(page, `/e/${colmado}/cierres`);
  await expect(page.getByRole('link', { name: 'Señales', exact: true })).toBeVisible();
  await expect(tab).toHaveCount(0);
  await go(page, `/e/${colmado}/preguntas`);
  await expect(none).toBeVisible();
  await expect(pick).toBeVisible();

  // En el libro de la casa no hay a quién preguntar.
  await allBooks(page);
  await page.getByRole('main').getByRole('link', { name: /^Mis finanzas/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Mis finanzas/ })).toBeVisible();
  await go(page, `/e/${wsFromUrl(page)}/preguntas`);
  await expect(none).toBeVisible();
  await expect(pick).toHaveCount(0);

  await allBooks(page);
  await page.getByRole('main').getByRole('link', { name: /^Estudio Creativo Brisa/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: /Estudio Creativo Brisa/ })).toBeVisible();
  const ws = wsFromUrl(page);
  expect(ws).not.toBe(colmado);
  await go(page, `/e/${ws}/preguntas`);
  await expect(none).toBeVisible();
  await pick.click();
  await expect(page).toHaveURL(/\/movimientos$/);
  await go(page, `/e/${ws}/movimientos?periodo=this_year&f=${EXPENSES}`);
  await expect(page.locator('.lg [data-row]').first()).toBeVisible();
  await page.keyboard.press('j');
  await page.keyboard.press('q');
  await page.getByRole('button', { name: '¿De qué fue esto?' }).click();
  await page.getByRole('button', { name: 'Dejar pregunta' }).click();
  await expect(page.getByRole('button', { name: 'Dejar pregunta' })).toBeHidden();

  await go(page, `/e/${ws}/preguntas`);
  await expect(tab).toBeVisible();
  const card = page.getByRole('article', { name: '¿De qué fue esto?' });
  const answer = async () => {
    await card.getByRole('textbox', { name: 'Respuesta' }).fill('El agua del mes');
    await card.getByRole('button', { name: 'Contestar', exact: true }).click();
    await expect(card.getByText('El agua del mes')).toBeVisible();
  };
  await answer();

  // Deshacer la devuelve a «por contestar».
  await page.locator('.ui-toast', { hasText: 'Contestada' }).getByRole('button', { name: 'Deshacer' }).click();
  await card.getByRole('button', { name: /^Contestar: / }).click();
  await answer();

  await card.getByRole('button', { name: /^Cerrar: / }).click();
  await expect(card).toBeHidden();
  await page.getByRole('button', { name: 'Reabrir: ¿De qué fue esto?' }).click();
  await expect(card.getByText('El agua del mes')).toBeVisible();
});
