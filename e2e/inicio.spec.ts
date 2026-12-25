// Bienvenida, datos de ejemplo y espacios nuevos desde plantilla.
import { allBooks, expect, go, loadDemo, minorOf, test, wsFromUrl } from './fixtures';

test('bienvenida → datos de ejemplo → inicio con cifras', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveURL(/#\/bienvenida/);
  await expect(page.getByRole('heading', { level: 1, name: '¿Para qué la quieres?' })).toBeVisible();
  const started = Date.now();
  await loadDemo(page);
  test.info().annotations.push({ type: 'demo-ms', description: String(Date.now() - started) });
  const total = page.getByRole('region', { name: 'Saldo total' });
  await expect(total).toContainText('RD$');
  expect(minorOf(await total.innerText())).not.toBe(0);
  await expect(page.getByRole('region', { name: 'Últimos movimientos' }).getByRole('link').first()).toBeVisible();
  // Los cuatro espacios de ejemplo quedan en el selector.
  await allBooks(page);
  for (const name of ['Colmado La Esquina', 'Estudio Creativo Brisa, SRL', 'Mis finanzas', 'Iglesia Camino de Luz']) {
    await expect(page.getByRole('main').getByText(name, { exact: false }).first()).toBeVisible();
  }
});

test('las preguntas abren un espacio a medida', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Mi dinero' }).click();
  await expect(page.getByRole('heading', { level: 1, name: '¿Cómo te llega el dinero?' })).toBeFocused();
  await page.getByRole('button', { name: 'Sueldo' }).click();
  await expect(page.getByRole('img', { name: /Tu libreta «Personal» lleva:.*Sueldo/ })).toBeVisible();
  await page.getByRole('button', { name: 'Seguir' }).click();
  await page.getByRole('button', { name: 'Deudas o tarjeta' }).click();
  // Atrás del navegador vuelve a la pregunta, con lo contestado.
  await page.goBack();
  await expect(page.getByRole('button', { name: 'Sueldo' })).toHaveAttribute('aria-pressed', 'true');
  await page.goForward();
  await expect(page.getByRole('button', { name: 'Deudas o tarjeta' })).toHaveAttribute('aria-pressed', 'true');
  await page.getByRole('button', { name: 'Abrir mi libreta' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });

  // Lo que falta: poner un monto pasa al siguiente sin cerrar la hoja.
  await expect(page.getByRole('region', { name: '¿Cuánto tienes?' })).toBeVisible();
  await expect(page.getByRole('region', { name: '¿Qué más?' }).getByRole('link', { name: 'Corte de la tarjeta' })).toBeVisible();
  // Las preguntas no quedan detrás: en el teléfono, Atrás desde aquí sale de la app.
  expect(await page.evaluate(() => (history.state as { idx: number }).idx)).toBe(0);
  await page.getByRole('button', { name: '¿Cuánto hay en Efectivo?' }).click();
  const sheet = page.getByRole('dialog', { name: '¿Cuánto hay en Efectivo?' });
  for (const key of ['dos', 'cinco', 'cero', 'cero']) await sheet.getByRole('button', { name: key, exact: true }).click();
  await sheet.getByRole('button', { name: 'Guardar' }).click();
  const next = page.getByRole('dialog', { name: '¿Cuánto hay en Cuenta bancaria?' });
  await expect(next).toBeVisible();
  // Con el primer monto Inicio deja de estar en blanco y se rehace: la pregunta sigue ahí.
  await expect(page.locator('.home--desk, .home--mob')).toBeAttached();
  await expect(next).toBeVisible();
  await page.keyboard.press('Escape');
  // Con una sola cuenta escrita la cifra es la suya, y la otra sigue con su hueco.
  await expect(page.getByRole('button', { name: '¿Cuánto hay en Efectivo?' })).toHaveCount(0);
  const slate = page.getByRole('region', { name: 'Efectivo' });
  await expect(slate).toContainText('2,500.00');
  // Y la cifra abre lo que la suma, como cualquier otra cuenta de Inicio.
  await slate.getByRole('link', { name: 'Efectivo' }).click();
  await expect(page).toHaveURL(/\/movimientos\?cuenta=/);
  await expect(page.getByRole('main').getByText('2,500.00').first()).toBeVisible();
  await page.goBack();
  await slate.getByRole('button', { name: '¿Cuánto hay en Cuenta bancaria?' }).click();
  for (const key of ['uno', 'cero', 'cero']) await next.getByRole('button', { name: key, exact: true }).click();
  await next.getByRole('button', { name: 'Guardar' }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByRole('region', { name: 'Saldo total' })).toContainText('2,600.00');
});

test('saltar las preguntas también abre un espacio', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Saltar' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: '¿Cuánto tienes?' })).toBeVisible();

  // Sin ningún fijo, a las suscripciones se llega igual.
  await go(page, `/e/${wsFromUrl(page)}/por-venir/fijos`);
  await page.getByRole('main').getByRole('link', { name: 'Suscripciones' }).click();
  await expect(page).toHaveURL(/\/por-venir\/suscripciones$/);
});

test('descartar el Excel del principio deja el libro abierto y se puede seguir', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Tengo un Excel' }).click();
  await page.getByRole('radio', { name: 'Mi negocio' }).click();
  const task = page.getByRole('dialog', { name: 'Traer datos' });
  await task.getByLabel('O pega una lista').fill('hielo 300\ngasolina 1,500');
  await task.getByRole('button', { name: 'Leer la lista' }).click();
  await expect(task.getByRole('button', { name: 'Traer 2 movimientos' })).toBeVisible();
  await task.getByRole('button', { name: 'Cerrar' }).click();
  await page.getByRole('alertdialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Descartar' }).click();
  await expect(task).toBeHidden();
  await expect(page).toHaveURL(/#\/e\/[^/]+$/);
  await expect(page).not.toHaveTitle(/Traer datos/);
  // Nada queda frenando la salida, y ni Traer ni las preguntas están detrás.
  expect(await page.evaluate(() => (history.state as { idx: number }).idx)).toBe(0);
  await page.getByRole('link', { name: 'Movimientos' }).first().click();
  await expect(page).toHaveURL(/\/movimientos$/);
});

/** Renglones que ocupa cada palabra del nombre: una palabra partida ocupa dos. */
const wordLines = (name: HTMLElement) => {
  const text = name.firstChild as Text;
  return [...text.data.matchAll(/\S+/g)].map((word) => {
    const range = document.createRange();
    range.setStart(text, word.index);
    range.setEnd(text, word.index + word[0].length);
    return new Set(Array.from(range.getClientRects(), (r) => Math.round(r.top))).size;
  });
};

test('en el teléfono, lo pendiente se lee entero junto a una cifra larga', async ({ page, colmado, mobile }) => {
  test.skip(!mobile, 'En ancho sobra sitio.');
  await allBooks(page);
  await page.getByRole('main').getByRole('link', { name: /^Mis finanzas/ }).click();
  const row = page.getByRole('listitem').filter({ hasText: 'Mantenimiento del edificio' }).first();
  await expect(row).toContainText('aprox.');
  await expect.poll(() => row.locator('.ui-row__title').evaluate(wordLines)).toEqual([1, 1, 1]);
  // La cifra, en una línea y dentro de la fila.
  const figure = row.locator('.ui-amount').first();
  const [amount, box] = [await figure.boundingBox(), await row.boundingBox()];
  expect(amount!.x + amount!.width).toBeLessThanOrEqual(box!.x + box!.width);
  // «+ Cuenta», al final de la fila de cuentas, con su texto dentro del borde.
  const add = page.getByRole('region', { name: 'Cuentas' }).getByRole('link', { name: 'Cuenta' });
  expect(await add.evaluate((el) => el.scrollWidth - el.clientWidth)).toBe(0);
  expect(colmado).toBeTruthy();
});
