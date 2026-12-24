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

test('agenda: tocar un día enseña solo lo suyo, y la tabla dice lo mismo en filas', async ({ page, mobile, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir`);
  const main = page.getByRole('main');
  const days = main.getByRole('listbox', { name: 'Los días que vienen' });
  await expect(main.getByText(/^Sale (antes del|en \d+ días)/)).toBeVisible();
  const late = main.getByRole('heading', { name: 'Atrasado' });
  await expect(late).toBeVisible();
  // Una sola parada del tabulador; dentro, las flechas. Entrar no elige: elige Intro.
  await days.getByRole('option').and(main.locator('[tabindex="0"]')).focus();
  await page.keyboard.press('End');
  await page.keyboard.press('ArrowLeft');
  await expect(days.getByRole('option', { selected: true })).toHaveCount(0);
  const rent = days.getByRole('option', { name: /Alquiler del apartamento/ }).first();
  await rent.focus();
  await page.keyboard.press('Enter');
  await expect(rent).toHaveAttribute('aria-selected', 'true');
  await expect(page).toHaveURL(/[?&]dia=\d{4}-\d\d-01/);
  await expect(main.getByText(/^Sale el .+ 1 /)).toBeVisible();
  await expect(main.getByRole('link', { name: /Alquiler del apartamento/ })).toBeVisible();
  await expect(late).toHaveCount(0);
  await main.getByRole('button', { name: 'Ver todos los días' }).click();
  await expect(late).toBeVisible();
  expect(await overflow(page)).toBeLessThanOrEqual(0);

  await page.getByRole('button', { name: 'Ver como tabla' }).click();
  const table = main.getByRole('table', { name: 'Agenda' });
  await expect(table).toBeVisible();
  await expect(table.getByRole('link', { name: 'Alquiler del apartamento' }).first()).toBeVisible();
  if (!mobile) {
    await table.getByRole('button', { name: /^Sale/ }).click();
    await expect(table.getByRole('columnheader', { name: /^Sale/ })).toHaveAttribute('aria-sort', /ascending|descending/);
  }
  expect(await overflow(page)).toBeLessThanOrEqual(0);
  await page.getByRole('button', { name: 'Ver por días' }).click();
  await expect(days).toBeVisible();
});

test('agenda: el día en que se junta todo lleva a probar a moverlo', async ({ page, mobile, colmado }) => {
  // Con la nómina, el alquiler y un préstamo, un colmado siempre tiene un día que pesa más.
  await go(page, `/e/${colmado}/por-venir`);
  if (mobile) await page.getByRole('main').getByRole('button', { name: /^Lo más cargado, el / }).click();
  await page.getByRole('button', { name: 'Probar otro día' }).first().click();
  await expect(page).toHaveURL(/\/proyeccion\?probar=/);
  await page.getByRole('textbox', { name: 'Monto', exact: true }).fill('1');
  // En qué queda se dice una vez: en la losa si está a la vista; en el teléfono, junto a lo que se escribe.
  const said = page.getByText(/^(Lo más bajo pasa de|Sin tocar nada, RD\$)/);
  await expect(said).toHaveText(mobile ? /^Lo más bajo pasa de/ : /^Sin tocar nada/);
  await page.getByRole('button', { name: 'Elegir otro' }).click();
  await expect(said).toHaveCount(0);
  await expect(page.getByRole('combobox', { name: 'Elige un fijo' })).toBeVisible();
});

test('agenda: el 31 de diciembre, con el cobro hoy y lo de mañana ya en enero', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-12-31T14:00:00Z'));
  await page.goto('/');
  await page.getByRole('radio', { name: 'Mi dinero' }).click();
  await page.getByRole('button', { name: 'Saltar' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });
  const ws = wsFromUrl(page);
  for (const [name, amount, day] of [['Sueldo', '47500', '31'], ['Alquiler', '18000', '1'], ['Internet', '1995', '5']] as const) {
    await go(page, `/e/${ws}/por-venir/fijos/nuevo?tipo=${name === 'Sueldo' ? 'entrada' : 'salida'}&cual=${name}&dia=${day}`);
    await page.getByRole('textbox', { name: 'Monto', exact: true }).fill(amount);
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    // El formulario se va del todo antes de abrir el siguiente: si no, sería el mismo con lo ya escrito.
    await expect(page.getByRole('textbox', { name: 'Nombre' })).toHaveCount(0);
  }
  await go(page, `/e/${ws}/por-venir`);
  const main = page.getByRole('main');
  const days = main.getByRole('listbox', { name: 'Los días que vienen' });
  await expect(days.getByRole('option', { name: /^jueves 31 dic, .*Sueldo/ })).toBeInViewport();
  await expect(days.getByRole('option', { name: /^viernes 1 ene, .*Alquiler/ })).toBeInViewport();
  // Con un solo día de diciembre por delante, los nombres de los dos meses caben sin tocarse.
  const [december, january] = await Promise.all(['diciembre', 'enero'].map(async (m) => (await days.getByText(m, { exact: true }).boundingBox())!));
  expect(december!.x).toBeGreaterThanOrEqual((await main.getByText('Sale antes del 31 ene').boundingBox())!.x - 1);
  expect(january!.x - (december!.x + december!.width)).toBeGreaterThanOrEqual(8);
  // El cobro de hoy no se da por hecho: lo que sale se cuenta hasta el siguiente.
  await expect(main.getByText('Sale antes del 31 ene')).toBeVisible();
  await expect(main.getByText('19,995').first()).toBeVisible();
  await expect(main.getByRole('heading', { name: /^31\s*Hoy/ })).toBeVisible();
  await expect(main.getByRole('heading', { name: /^1\s*viernes.*mañana/ })).toBeVisible();
  await main.getByRole('button', { name: 'Llegó: Sueldo' }).click();
  await expect(main.getByRole('button', { name: 'Llegó: Sueldo' })).toHaveCount(0);
  await expect(days.getByRole('option', { name: /^jueves 31 dic, hecho, Sueldo/ })).toBeVisible();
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

test('fijos: lo que se descubre va de uno en uno; «No» se deshace', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  const ask = main.locator('.up-ask');
  const question = ask.getByRole('heading');
  const first = await question.innerText();
  const left = /\d+/.exec(await ask.getByRole('button', { name: /^Quedan? \d+/ }).innerText())![0];
  // Pasar no contesta: siguen quedando las mismas.
  await ask.getByRole('button', { name: /^Quedan? \d+/ }).click();
  await expect(question).not.toHaveText(first);
  await expect(ask.getByRole('button', { name: `Quedan ${left}` })).toBeVisible();
  const no = ask.getByRole('button', { name: /no se repite$|^No: / });
  while ((await no.count()) === 0) await ask.getByRole('button', { name: /^Quedan? \d+/ }).click();
  const refused = await question.innerText();
  await no.click();
  await expect(question).not.toHaveText(refused);
  await undo(page).click();
  await expect(question).toHaveText(refused);
});

test('fijos: apagar uno dice cuánto se ahorra al año y no cambia nada', async ({ page, mobile, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  const total = main.locator('.up-head__figure .ui-amount').first();
  const before = minorOf(await total.innerText());
  if (mobile) await main.getByRole('button', { name: '¿Qué cortarías?' }).click();
  const series = page.getByRole('switch', { name: /Plataforma de series/ });
  await expect(series).toBeChecked();
  await series.press('Space');
  await expect(series).not.toBeChecked();
  await expect(page.locator('.up-cut__sum')).toContainText('7,800');
  await expect.poll(async () => minorOf(await total.innerText())).toBe(before - 65_000);
  // La casa y la escuela no se ofrecen.
  await expect(page.getByRole('switch', { name: /Alquiler|colegio/ })).toHaveCount(0);
  await page.reload();
  await expect.poll(async () => minorOf(await total.innerText())).toBe(before);

  // La misma pantalla, solo con las suscripciones.
  await main.getByRole('radio', { name: 'Suscripciones' }).click();
  await expect(page).toHaveURL(/\/por-venir\/suscripciones$/);
  await expect(main.getByRole('link', { name: /Plataforma de series/ })).toBeVisible();
  await expect(main.getByRole('link', { name: /Alquiler/ })).toHaveCount(0);
});

test('fijos, presupuesto y apartados se ven también como tabla', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  const main = page.getByRole('main');
  for (const [path, first] of [['fijos', /Alquiler del apartamento/], ['suscripciones', /Plataforma de series/], ['apartados', /Fin de semana en la playa/]] as const) {
    await go(page, `/e/${ws}/por-venir/${path}`);
    await page.getByRole('button', { name: 'Ver como tabla' }).click();
    await expect(page).toHaveURL(/vista=tabla/);
    await expect(main.getByRole('table').getByText(first).first(), path).toBeVisible();
    await expect(page.getByRole('button', { name: /Exportar/ }).first(), path).toBeVisible();
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
});

test('proyección: probar otro monto dice cómo queda y no guarda nada hasta que se pide', async ({ page, mobile, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/proyeccion`);
  const main = page.getByRole('main');
  const chart = main.getByRole('slider', { name: /^Saldo hasta el/ });
  await expect(chart).toHaveAttribute('aria-valuetext', /^Lo más bajo/);
  await chart.focus();
  await page.keyboard.press('ArrowRight');
  await expect(chart).not.toHaveAttribute('aria-valuetext', /^Lo más bajo/);

  // En ancho, lo que se prueba va en el panel de al lado.
  await page.getByRole('combobox', { name: 'Elige un fijo' }).fill('Alquiler');
  await page.getByRole('option', { name: /Alquiler del apartamento/ }).click();
  await page.getByRole('textbox', { name: 'Monto' }).fill('90000');
  // Según el día del mes, lo que se mueve es el punto más bajo o con cuánto se acaba.
  const said = page.getByText(/^(Lo más bajo pasa de|Sin tocar nada, RD\$|El .+ acabas con RD\$)/);
  await expect(said).toBeVisible();
  // La tabla, en el mismo sitio que en la Agenda; con un cambio a medias, dice también cómo estaba.
  await page.getByRole('button', { name: 'Ver como tabla' }).click();
  const table = main.getByRole('table', { name: 'Proyección' });
  await expect(table.getByText('Hoy', { exact: true })).toBeVisible();
  if (!mobile) await expect(table.getByRole('columnheader', { name: 'Sin tocar nada' })).toBeVisible();
  await page.getByRole('button', { name: 'Ver la gráfica' }).click();
  await page.getByRole('button', { name: 'Dejarlo como estaba' }).click();
  await expect(said).toHaveCount(0);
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
  // Con un tope tan corto y según el día del mes, el total queda o ya se pasó: lo dice con sus palabras, no con un menos.
  await expect(main.getByText(/^(Queda del mes|Te pasaste por)$/)).toBeVisible();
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

test('presupuesto: lo que falta en una categoría sale de otra, solo este mes', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  const main = page.getByRole('main');
  const rows = main.locator('.up-row').filter({ has: page.getByRole('button', { name: /^Tope de / }) });
  await expect(rows.first()).toBeVisible();
  const names: string[] = [];
  for (const row of await rows.all()) if (minorOf(await row.innerText()) > 10_000) names.push(/^Tope de (.+?): /.exec((await row.getByRole('button', { name: /^Tope de / }).getAttribute('aria-label')) ?? '')![1]!);
  const [short, rich] = names as [string, string];
  const put = async (name: string, amount: string) => {
    await main.getByRole('button', { name: `Tope de ${name}` }).click();
    await main.getByRole('textbox', { name: `Tope de ${name}` }).fill(amount);
    await page.keyboard.press('Enter');
  };
  await put(short, '100');
  await put(rich, '900000');
  await main.getByRole('button', { name: 'Usar estos topes' }).click();
  await expect(main.getByText('Queda del mes')).toBeVisible();
  const row = rows.filter({ has: page.getByRole('button', { name: `Tope de ${short}` }) });
  await expect(row).toContainText('Se pasó por');

  // Con más de una que no alcanza, se elige cuál.
  const pick = page.getByRole('button', { name: short, exact: true });
  if ((await pick.count()) > 0) await pick.click();
  await page.getByRole('button', { name: `de ${rich} a ${short}` }).click();
  await expect(row).not.toContainText('Se pasó por');
  // El mes que viene vuelve a su tope.
  await main.getByRole('button', { name: 'Mes siguiente' }).click();
  await expect(row.getByRole('button', { name: `Tope de ${short}` })).toContainText('100.00');
});

test('apartados: apartar un poco más dice cuándo se llega, y se aparta desde ahí', async ({ page, mobile, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/apartados`);
  if (mobile) await page.getByRole('main').getByRole('link', { name: 'Fin de semana en la playa' }).click();
  else await page.getByRole('button', { name: 'Fin de semana en la playa', exact: true }).click();
  const slider = page.getByRole('slider', { name: /Fin de semana en la playa/ });
  const now = await slider.getAttribute('aria-valuetext');
  await slider.focus();
  await page.keyboard.press('End');
  await expect(slider).not.toHaveAttribute('aria-valuetext', now!);
  await expect(page.getByText(/Llegas (en|este mes)/).last()).toBeVisible();
  const put = page.getByRole('button', { name: /^Apartar RD\$/ });
  const amount = minorOf(await put.innerText());
  await put.click();
  await expect.poll(async () => minorOf(await page.getByRole('textbox', { name: 'Cuánto apartas' }).inputValue())).toBe(amount);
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

test('presupuesto en el teléfono: «Poner tope» no se mete en la cara de su categoría', async ({ page, mobile, colmado: _ }) => {
  test.skip(!mobile, 'en ancho va en la misma línea');
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  await page.getByRole('button', { name: 'Usar estos topes' }).click();
  await expect(page.getByRole('button', { name: /^Tope de / }).first()).toBeVisible();
  const rows = page.locator('.up-under:not(:has(.up-gauge))');
  await expect(rows.first()).toBeVisible();
  const covered = await rows.evaluateAll((all) =>
    all.filter((row) => {
      const face = row.querySelector('.ui-row__lead')?.getBoundingClientRect();
      const cap = row.querySelector('.ui-edit__value')?.getBoundingClientRect();
      return face !== undefined && cap !== undefined && cap.top < face.bottom && cap.left < face.right;
    }).length,
  );
  expect(covered).toBe(0);
});

test('apartados en el teléfono: con el vaso estrecho, el aviso no llega a la columna de las marcas', async ({ page, mobile, colmado: _ }) => {
  test.skip(!mobile, 'en ancho el vaso no es estrecho');
  await page.setViewportSize({ width: 360, height: 780 });
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/apartados/nuevo`);
  const soon = new Date(Date.now() + 180 * 864e5);
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Inicial de la casa');
  await page.getByRole('textbox', { name: /^Meta/ }).fill('1250000');
  await page.getByRole('textbox', { name: /^Para cuándo/ }).fill(`${soon.getDate()}/${soon.getMonth() + 1}/${soon.getFullYear()}`);
  await page.getByRole('textbox', { name: /^Para cuándo/ }).press('Tab');
  // Con algo dentro ya hay paso, y la fecha que no se alcanza se avisa.
  await page.getByRole('textbox', { name: /^Ya tengo/ }).fill('38500');
  const saved = async () => {
    await page.getByRole('button', { name: 'Guardar', exact: true }).click();
    await expect(page.getByRole('textbox', { name: 'Nombre' })).toBeHidden();
  };
  await saved();
  // Con cinco vasos van de dos en dos y solo el último a lo ancho.
  for (const name of ['Carro', 'Salud']) {
    await go(page, `/e/${ws}/por-venir/apartados/nuevo`);
    await page.getByRole('textbox', { name: 'Nombre' }).fill(name);
    await saved();
  }
  await expect(page.locator('.up-jar')).toHaveCount(5);
  const jars = page.locator('.up-jar', { has: page.locator('.up-jar__warn') });
  await expect(jars.filter({ hasText: 'Inicial de la casa' })).toBeVisible();
  // La columna de las marcas pide 36 px desde el borde: lo que ocupan «2027» o «sept» con su raya.
  const room = await jars.evaluateAll((all) => all.map((j) => j.getBoundingClientRect().right - j.querySelector('.up-jar__warn')!.getBoundingClientRect().right));
  for (const r of room) expect(r).toBeGreaterThanOrEqual(36);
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

test('nada se sale de la pantalla', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const path of ['', '/fijos', '/fijos/nuevo', '/proyeccion', '/presupuesto', '/apartados', '/apartados/nuevo', '/repartir']) {
    await go(page, `/e/${ws}/por-venir${path}`);
    await page.waitForTimeout(700);
    expect(await overflow(page), path).toBeLessThanOrEqual(0);
  }
});
