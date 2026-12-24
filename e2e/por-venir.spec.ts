// Por venir: pagar lo que toca, llevar los fijos, ver hasta dónde baja el saldo, ponerse topes y apartar.
import type { Page } from '@playwright/test';
import { expect, go, minorOf, test, wsFromUrl } from './fixtures';
import { choose, keypad } from './helpers';

/** De los espacios de ejemplo, el personal: tiene sueldo, fijos, suscripciones y una deuda. */
async function personal(page: Page): Promise<string> {
  await go(page, '/');
  await page.getByRole('main').getByText('Mis finanzas', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: /Mis finanzas/ })).toBeAttached();
  return wsFromUrl(page);
}
const undo = (page: Page) => page.getByRole('button', { name: 'Deshacer' }).last();
const overflow = (page: Page) => page.evaluate(() => Math.max(document.documentElement.scrollWidth - window.innerWidth, ...[...document.querySelectorAll('main, .ui-sheet[open] .ui-sheet__body')].map((el) => el.scrollWidth - el.clientWidth)));

test('agenda: lo atrasado se paga con su monto, y se deshace', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir`);
  const main = page.getByRole('main');
  const late = main.getByRole('link', { name: /Mantenimiento del edificio/ }).first();
  await expect(late).toBeVisible();
  // El monto cambia cada vez: «Pagado» lo pregunta antes de anotarlo.
  await main.getByRole('button', { name: 'Pagado: Mantenimiento del edificio' }).first().click();
  await expect(page).toHaveURL(/\/fijos\/[^/]+\?fecha=/);
  const amount = page.getByRole('textbox', { name: 'Monto', exact: true });
  await expect(amount).toBeFocused();
  await amount.fill('1950');
  await page.getByRole('button', { name: 'Pagado', exact: true }).click();
  await expect(page.getByText('Mantenimiento del edificio, pagado: RD$1,950.00').last()).toBeVisible();
  await expect(page.getByRole('heading', { name: /^Venció/ })).toHaveCount(0);
  await undo(page).click();
  await expect(page.getByRole('heading', { name: /^Venció/ })).toBeVisible();
});

test('fijos: crear uno con el teclado, moverlo de día, pausarlo y volver', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  await page.getByRole('button', { name: 'Nuevo fijo' }).focus();
  await page.keyboard.press('Enter');
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Gas E2E');
  await page.getByRole('textbox', { name: 'Monto', exact: true }).fill('1200');
  await expect(page.getByText(/^Cada día \d+\. La próxima, el /).or(page.getByText(/^El último día del mes\. La próxima, el /))).toBeVisible();
  await page.keyboard.press('Enter');
  const row = main.getByRole('link', { name: /Gas E2E/ });
  await expect(row).toBeVisible();

  await row.click();
  await page.getByRole('button', { name: 'Editar', exact: true }).click();
  await choose(page.getByRole('combobox', { name: 'Qué día' }), 'Día 12');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.getByText(/Cada día 12/).last()).toBeVisible();
  await page.getByRole('button', { name: 'Pausar', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Reanudar', exact: true })).toBeVisible();
  await undo(page).click();
  await expect(page.getByRole('button', { name: 'Pausar', exact: true })).toBeVisible();
});

test('lo que se repite: «Sí» lo pone, y «Deshacer» lo quita del todo', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  const yes = main.getByRole('button', { name: /^Sí, .+ se repite/ }).first();
  const name = /^Sí, (.+) se repite/.exec((await yes.getAttribute('aria-label')) ?? '')![1]!;
  const entries = main.getByRole('link', { name, exact: false });
  await yes.click();
  await expect(page.getByText(`«${name}»`).or(page.getByText(new RegExp(`${name}.*`))).last()).toBeVisible();
  await expect(main.getByRole('button', { name: `Sí, ${name} se repite` })).toHaveCount(0);
  await expect(entries).toHaveCount(1);
  await undo(page).click();
  // Vuelve a proponerse, y no queda entre los terminados.
  await expect(main.getByRole('button', { name: `Sí, ${name} se repite` })).toBeVisible();
  await expect(main.getByText('Terminados')).toHaveCount(0);
});

test('proyección: probar otro monto dice cómo queda y no guarda nada hasta que se pide', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/proyeccion`);
  const main = page.getByRole('main');
  const chart = main.getByRole('slider', { name: /^Saldo hasta el/ });
  await expect(chart).toHaveAttribute('aria-valuetext', /^Lo más bajo/);
  await chart.focus();
  await page.keyboard.press('ArrowRight');
  await expect(chart).not.toHaveAttribute('aria-valuetext', /^Lo más bajo/);

  await main.getByRole('combobox', { name: 'Elige un fijo' }).fill('Alquiler');
  await page.getByRole('option', { name: /Alquiler del apartamento/ }).click();
  await main.getByRole('textbox', { name: 'Monto' }).fill('30000');
  await expect(main.getByText(/^Lo más bajo pasa de/)).toBeVisible();
  await main.getByRole('button', { name: 'Dejarlo como estaba' }).click();
  await expect(main.getByText(/^Lo más bajo pasa de/)).toHaveCount(0);
  await go(page, `/e/${ws}/por-venir/fijos`);
  await expect(main.getByRole('link', { name: /Alquiler del apartamento/ }).first()).toBeVisible();
  await expect(main.getByText('18,000').first()).toBeVisible();
});

test('presupuesto: los topes propuestos se ponen de una vez, y una categoría abre lo que suma su cifra', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  const main = page.getByRole('main');
  // Antes que nada, cuánto va; retocar un tope propuesto aún no guarda nada.
  await expect(main.getByText('Llevas gastado')).toBeVisible();
  const name = /^(Tope de .+?): /.exec((await main.getByRole('button', { name: /^Tope de / }).first().getAttribute('aria-label')) ?? '')![1]!;
  const cap = main.getByRole('button', { name });
  await cap.click();
  // Uno mal escrito no se cambia por el propuesto sin avisar: se queda abierto y no se guarda ninguno.
  await main.getByRole('textbox', { name }).fill('mil');
  await main.getByRole('button', { name: 'Usar estos topes' }).click();
  await expect(main.getByText('Escribe un monto.')).toBeVisible();
  await expect(main.getByRole('textbox', { name })).toBeFocused();
  await expect(main.getByText('Llevas gastado')).toBeVisible();
  await main.getByRole('textbox', { name }).fill('1234');
  await page.keyboard.press('Enter');
  await expect(cap).toContainText('1,234');
  await main.getByRole('button', { name: 'Usar estos topes' }).click();
  await expect(main.getByText('Queda del mes')).toBeVisible();
  await expect(cap).toContainText('1,234');
  await undo(page).click();
  await expect(main.getByRole('button', { name: 'Usar estos topes' })).toBeVisible();
});

test('apartados: crear uno, meter y sacar', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/apartados`);
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'Navidad', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Navidad');
  await page.getByRole('textbox', { name: /^Meta/ }).fill('50000');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await main.getByRole('button', { name: 'Apartar para Navidad' }).click();
  await page.getByRole('textbox', { name: 'Cuánto apartas' }).fill('2000');
  await page.keyboard.press('Enter');
  await expect(page.getByText('RD$2,000.00 para Navidad').last()).toBeVisible();
  await page.getByRole('button', { name: 'Sacar', exact: true }).first().click();
  await page.getByRole('textbox', { name: 'Cuánto sacas' }).fill('500');
  await page.keyboard.press('Enter');
  await expect(page.getByText('Faltan RD$48,500.00').last()).toBeVisible();
});

test('espacio nuevo: cada pantalla trae lo que la llena, y el primer tope se pone en su fila', async ({ page, colmado: _ }) => {
  await go(page, '/bienvenida/plantillas');
  await page.getByRole('main').getByText('Finanzas personales', { exact: true }).click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = wsFromUrl(page);
  const main = page.getByRole('main');
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  await expect(main.getByRole('heading', { name: '¿En qué quieres gastar menos?' })).toBeVisible();
  await main.getByRole('button', { name: 'Tope de Supermercado y colmado' }).click();
  await keypad(page, '12000');
  await page.getByRole('button', { name: 'Poner tope', exact: true }).click();
  // El primer tope queda en grande, en su pieza, y las demás categorías siguen ahí para ponerles el suyo.
  await expect(main.getByRole('article').filter({ hasText: 'Supermercado y colmado' })).toContainText('12,000.00');
  await expect(main.getByRole('region', { name: '¿Qué más limitas?' })).toBeVisible();
  await undo(page).click();
  await expect(main.getByRole('heading', { name: '¿En qué quieres gastar menos?' })).toBeVisible();

  await go(page, `/e/${ws}/por-venir/proyeccion`);
  await main.getByRole('link', { name: 'Alquiler', exact: true }).click();
  await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Alquiler');
});

test('repartir: la cuenta cuadra con lo que se escribe', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/repartir`);
  const left = page.locator('.up-share__left .ui-amount').first();
  await expect(left).toBeVisible();
  const field = page.getByRole('group', { name: 'Cuentas de ahorro' }).getByRole('textbox').first();
  await field.fill('0');
  const before = minorOf(await left.innerText());
  await field.fill('1500');
  await expect.poll(async () => minorOf(await left.innerText())).toBe(before - 150_000);
});

test('letra al 200 %: nada se sale de la pantalla', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addStyleTag({ content: 'html { font-size: 200% !important; }' });
  for (const path of ['', '/fijos', '/fijos/nuevo', '/proyeccion', '/presupuesto', '/apartados', '/apartados/nuevo', '/repartir']) {
    await go(page, `/e/${ws}/por-venir${path}`);
    await page.waitForTimeout(700);
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
});
