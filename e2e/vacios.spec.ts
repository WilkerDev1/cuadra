// Las pantallas sin estrenar: se empieza tocando la propia pantalla, y lo primero se ve en grande.
import { expect, go, test, wsFromUrl } from './fixtures';
import type { Page } from '@playwright/test';
import { concept, keypad, quickExpense, sheet } from './helpers';

/** Un libro personal recién abierto, con sus cuentas y nada más. */
async function fresh(page: Page): Promise<string> {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Mi dinero' }).click();
  await page.getByRole('button', { name: 'Saltar' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });
  await expect(page.getByRole('region', { name: '¿Cuánto tienes?' })).toBeVisible();
  return wsFromUrl(page);
}

/** Un gasto de 350.00. */
async function spend(page: Page, ws: string, mobile: boolean, what: string): Promise<void> {
  await go(page, `/e/${ws}/nuevo?tipo=salida`);
  const form = sheet(page, mobile, 'Nuevo movimiento');
  if (mobile) await keypad(page, '350');
  else await form.getByRole('textbox', { name: 'Monto' }).fill('350');
  await concept(form).fill(what);
  await form.getByRole('button', { name: 'Anotar salida', exact: true }).click();
  await expect(form).toBeHidden();
}

test('un fijo: la pieza abre el formulario empezado, y al guardarlo queda en grande', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Qué pagas todos los meses?' })).toBeVisible();
  // Crear está en las piezas: la cabecera no lo repite.
  await expect(page.getByRole('button', { name: 'Nuevo fijo' })).toHaveCount(0);
  await main.getByRole('link', { name: 'Luz', exact: true }).click();
  const form = sheet(page, mobile, 'Nuevo fijo');
  await expect(form.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Luz');
  await form.getByRole('textbox', { name: 'Monto', exact: true }).fill('2300');
  await form.getByRole('button', { name: 'Crear fijo', exact: true }).click();
  await expect(form).toBeHidden();
  const piece = main.getByRole('article').filter({ hasText: 'Luz' });
  await expect(piece).toContainText('2,300.00');
  // Lo que ya está no se vuelve a ofrecer.
  const more = main.getByRole('region', { name: '¿Qué más pagas?' });
  await expect(more.getByRole('link', { name: 'Agua', exact: true })).toBeVisible();
  await expect(more.getByRole('link', { name: 'Luz', exact: true })).toHaveCount(0);
});

test('con algo que se repite y ningún fijo, también se crea uno que no está entre lo propuesto', async ({ page, context, mobile }) => {
  await context.grantPermissions(['clipboard-read', 'clipboard-write']);
  const ws = await fresh(page);
  await go(page, `/e/${ws}/nuevo?modo=texto`);
  const field = sheet(page, mobile, 'Nuevo movimiento').getByRole('textbox', { name: 'Escribe o pega' });
  await field.focus();
  const lines = [14, 7, 0].map((back) => {
    const d = new Date();
    d.setDate(d.getDate() - back);
    return `pagué 900 de limpieza el ${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()} con Efectivo`;
  });
  await page.evaluate((text) => navigator.clipboard.writeText(text), lines.join('\n'));
  await page.keyboard.press('ControlOrMeta+V');
  const many = page.getByRole('dialog', { name: 'Anotar varios' });
  await many.locator('[data-save]').click();
  await expect(many.getByRole('region', { name: 'Anotado' })).toContainText('3 anotados');

  const main = page.getByRole('main');
  await go(page, `/e/${ws}/por-venir/fijos`);
  await expect(main.getByRole('button', { name: /^Sí, .+ se repite/ })).toBeVisible();
  await main.getByRole('region', { name: '¿Qué más pagas?' }).getByRole('link', { name: 'Otra cosa', exact: true }).click();
  await expect(sheet(page, mobile, 'Nuevo fijo').getByRole('textbox', { name: 'Nombre' })).toHaveValue('');
});

test('el monto a medias de una cuenta no pasa a la siguiente al cambiar de pantalla', async ({ page }) => {
  const ws = await fresh(page);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: '¿Cuánto hay en Efectivo?' }).click();
  const first = page.getByRole('dialog', { name: '¿Cuánto hay en Efectivo?' });
  await first.getByRole('button', { name: 'cinco', exact: true }).click();
  await expect(first.getByRole('status')).toContainText('5');
  await go(page, `/e/${ws}/cuentas`);
  await expect(first).toBeHidden();
  await main.getByRole('button', { name: '¿Cuánto hay en Cuenta bancaria?' }).click();
  await expect(page.getByRole('dialog', { name: '¿Cuánto hay en Cuenta bancaria?' }).getByRole('status')).not.toContainText('5');
});

test('Movimientos: lo escrito en la hoja va a anotarse, y vuelve a ella ya escrito', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/movimientos`);
  const main = page.getByRole('main');
  await main.getByRole('textbox', { name: 'Qué y cuánto, una cosa por renglón' }).fill('350 gasolina');
  await main.getByRole('button', { name: 'Anotar', exact: true }).click();
  await expect(page).toHaveURL(/\/nuevo\?modo=texto&texto=350/);
});

test('un san: tocar el número lo deja puesto', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/ajustes/modulos`);
  const san = page.getByRole('switch', { name: /^San/ });
  await san.click();
  await expect(san).toBeChecked();
  await go(page, `/e/${ws}/personas/sanes`);
  await page.getByRole('main').getByRole('link', { name: 'Número 7', exact: true }).click();
  await expect(sheet(page, mobile, 'Nuevo san')).toBeVisible();
  await expect(page).toHaveURL(/numero=7/);
});

test('con los montos escondidos no se invita a escribir', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, '/seguridad');
  await page.getByRole('switch', { name: 'Esconder los montos' }).click();
  await go(page, `/e/${ws}/por-venir/fijos`);
  const main = page.getByRole('main');
  await expect(main.getByText('Ningún fijo')).toBeVisible();
  await expect(main.getByRole('link', { name: 'Luz', exact: true })).toHaveCount(0);
  await go(page, `/e/${ws}`);
  await expect(main.getByText('El libro está en blanco.')).toBeVisible();
  await expect(main.getByRole('button', { name: /¿Cuánto hay en/ })).toHaveCount(0);
});

test('una cuenta nueva: la pieza trae la clase puesta, y lo que hay en ella se ve en grande', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/cuentas`);
  const main = page.getByRole('main');
  // Las dos sin estrenar, cada una con su hueco; debajo, lo que aún no se tiene.
  await expect(main.getByRole('button', { name: '¿Cuánto hay en Efectivo?' })).toBeVisible();
  await main.getByRole('region', { name: '¿Dónde más tienes dinero?' }).getByRole('link', { name: 'Un ahorro' }).click();
  const form = sheet(page, mobile, 'Nueva cuenta');
  await expect(form.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Ahorros');
  await form.getByRole('button', { name: 'Crear cuenta' }).click();

  // Sin movimientos no hay saldo que enseñar: se pregunta qué anotar primero.
  await expect(main.getByRole('heading', { name: '¿Qué anotas primero?' })).toBeVisible();
  await main.getByRole('button', { name: 'Lo que hay' }).click();
  const amount = page.getByRole('dialog', { name: '¿Cuánto hay en Ahorros?' });
  for (const key of ['cinco', 'cero', 'cero']) await amount.getByRole('button', { name: key, exact: true }).click();
  await amount.getByRole('button', { name: 'Guardar' }).click();
  // Abierta desde la cuenta, la hoja no sigue preguntando por las demás.
  await expect(page.getByRole('dialog', { name: /¿Cuánto hay/ })).toHaveCount(0);
  await expect(main).toContainText('500.00');
  await expect(main.getByRole('heading', { name: '¿Qué anotas primero?' })).toHaveCount(0);
});

test('al final de la pantalla ninguna pieza queda bajo «Anotar»', async ({ page, mobile }) => {
  test.skip(!mobile, 'la barra de abajo solo está en el teléfono');
  await page.setViewportSize({ width: 360, height: 740 });
  const ws = await fresh(page);
  for (const path of ['', '/movimientos', '/por-venir/fijos', '/cuentas']) {
    await go(page, `/e/${ws}${path}`);
    await expect(page.locator('.shell-main .ui-start').first()).toBeVisible();
    // «Anotar» va en la barra, con su nombre a la vista.
    const bar = page.getByRole('navigation', { name: 'Navegación principal' });
    const button = bar.getByRole('button', { name: 'Anotar', exact: true });
    await expect(button).toHaveText('Anotar');
    await expect(button).toBeInViewport({ ratio: 1 });
    // Ni bajo él ni bajo el resto de la barra. Se baja en cada intento: lo que llega tarde alarga la página.
    await expect.poll(() => page.evaluate(() => {
      scrollTo(0, document.documentElement.scrollHeight);
      const over = document.querySelector('.shell > .navbar')!.getBoundingClientRect();
      return [...document.querySelectorAll('.shell-main :is(.ui-start, .ui-lead, .ui-piece)')]
        .filter((el) => { const r = el.getBoundingClientRect(); return r.right > over.left && r.left < over.right && r.bottom > over.top && r.top < over.bottom; })
        .map((el) => el.textContent);
    }), path).toEqual([]);
  }
});

test('una deuda: desde la pieza del banco llega empezada, y queda en grande con lo que falta', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/deudas`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Quién te debe y a quién le debes?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nueva deuda' })).toHaveCount(0);
  await main.getByRole('link', { name: 'Un banco' }).click();
  const form = sheet(page, mobile, 'Nueva deuda');
  await expect(form.getByRole('textbox', { name: 'De qué es' })).toHaveValue('Préstamo del banco');
  await form.getByRole('textbox', { name: 'Monto', exact: true }).fill('60000');
  await form.getByRole('button', { name: 'Crear deuda' }).click();
  await expect(page.locator('.ui-detail')).toContainText('60,000.00');
  await go(page, `/e/${ws}/deudas`);
  const piece = main.getByRole('article').filter({ hasText: 'Préstamo del banco' });
  await expect(piece).toContainText('60,000.00');
  // Con una sola no hay dos totales que repitan su cifra.
  await expect(main.getByText('60,000.00', { exact: false })).toHaveCount(2);
  // Sin ninguna en cuotas, lo que se ofrece es eso: se anota y lo siguiente es ponerle los plazos.
  await main.getByRole('region', { name: '¿Alguna se paga por partes?' }).getByRole('link', { name: 'Algo que compraste' }).click();
  const bought = sheet(page, mobile, 'Nueva deuda');
  await bought.getByRole('textbox', { name: 'De qué es' }).fill('Nevera');
  await bought.getByRole('textbox', { name: 'Monto', exact: true }).fill('24000');
  await bought.getByRole('button', { name: 'Crear deuda' }).click();
  const terms = sheet(page, mobile, 'Poner plazos');
  await terms.getByRole('textbox', { name: 'Cuántos pagos' }).fill('6');
  await terms.getByRole('button', { name: 'Poner plazos', exact: true }).click();
  await expect(terms).toBeHidden();
  await go(page, `/e/${ws}/deudas`);
  const plans = main.getByRole('list', { name: 'En cuotas' });
  await expect(plans).toContainText('Nevera');
  await expect(plans).toContainText('Cuota 1 de 6');
  await expect(plans).toContainText('4,000.00');
  await expect(plans).toContainText('En cero');
  await expect(main.getByRole('region', { name: '¿Alguna se paga por partes?' })).toHaveCount(0);
});

test('un tope: se toca la categoría, se escribe en las teclas y queda en grande', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿En qué quieres gastar menos?' })).toBeVisible();
  const hole = main.getByRole('button', { name: /^Tope de / }).first();
  const name = ((await hole.getAttribute('aria-label')) ?? '').replace('Tope de ', '');
  await hole.click();
  await keypad(page, '5000');
  await page.getByRole('button', { name: 'Poner tope', exact: true }).click();
  const piece = main.getByRole('article').filter({ hasText: name });
  await expect(piece).toContainText('5,000.00');
  // La que ya tiene tope no se vuelve a ofrecer, y el suyo se quita desde su pieza.
  await expect(main.getByRole('region', { name: '¿Qué más limitas?' }).getByRole('button', { name, exact: true })).toHaveCount(0);
  await piece.getByRole('button', { name: `Tope de ${name}` }).click();
  await page.getByRole('button', { name: 'Quitar tope' }).click();
  await expect(main.getByRole('heading', { name: '¿En qué quieres gastar menos?' })).toBeVisible();
});

test('Presupuesto: a cualquier categoría se le pone tope, no solo a las que caben en las piezas', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  const main = page.getByRole('main');
  const tiles = main.locator('.ui-start');
  await expect(tiles).toHaveCount(6);
  await main.getByRole('button', { name: /^Ver las \d+ categorías$/ }).press('Enter');
  await expect.poll(() => tiles.count()).toBeGreaterThan(12);
  // Quien va con teclado sigue donde estaba, en la primera de las que salieron.
  await expect(tiles.nth(5)).toBeFocused();
  const name = await tiles.last().innerText();
  await tiles.last().click();
  await keypad(page, '900');
  await page.getByRole('button', { name: 'Poner tope', exact: true }).click();
  await expect(main.getByRole('article').filter({ hasText: name })).toContainText('900.00');
  // Con uno puesto, a las demás se llega igual.
  await main.getByRole('region', { name: '¿Qué más limitas?' }).getByRole('button', { name: /^Ver las \d+ categorías$/ }).click();
  await expect.poll(() => tiles.count()).toBeGreaterThan(12);
});

test('Presupuesto: lo gastado sin categoría también sale en la hoja, y lleva a sus movimientos', async ({ page, mobile }) => {
  const ws = await fresh(page);
  // Un concepto que no dice de qué categoría es.
  await spend(page, ws, mobile, 'Cosas sueltas');
  await go(page, `/e/${ws}/por-venir/presupuesto`);
  const main = page.getByRole('main');
  const row = main.getByRole('listitem').filter({ hasText: 'Sin categoría' });
  await expect(row).toContainText('350.00');
  await expect(row.getByRole('button')).toHaveCount(0);
  await row.getByRole('link').click();
  await expect(page).toHaveURL(new RegExp(`/e/${ws}/movimientos\\?`));
  await expect(main.getByText('Cosas sueltas').first()).toBeVisible();
});

test('«Quién», creado desde su pieza, es el campo de Personas', async ({ page, mobile }) => {
  await fresh(page);
  await go(page, '/bienvenida/plantillas');
  await page.getByRole('main').getByRole('button', { name: 'En blanco' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = wsFromUrl(page);
  await go(page, `/e/${ws}/ajustes/campos`);
  const main = page.getByRole('main');
  await main.getByRole('button', { name: 'Quién', exact: true }).click();
  await page.getByRole('dialog', { name: 'Nuevo campo' }).getByRole('button', { name: 'Crear campo' }).click();
  await page.waitForURL(/\/ajustes\/campos\/[^/]+$/);
  await go(page, `/e/${ws}/personas/nueva`);
  const form = sheet(page, mobile, 'Nueva persona');
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Carmen Peralta');
  await form.getByRole('button', { name: 'Crear persona' }).click();
  await page.waitForURL(/\/personas\/(?!nueva)[^/?]+$/);
  // Va a ese campo: no se crea otro aparte.
  await go(page, `/e/${ws}/ajustes/campos`);
  await expect(main.getByRole('link', { name: /^Quién/ })).toContainText('1 opción');
});

test('un campo: la pieza lo trae nombrado y, creado, se abre el suyo', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/ajustes/campos`);
  const main = page.getByRole('main');
  const more = main.getByRole('region', { name: '¿Qué más quieres apuntar?' });
  // Lo que el libro ya apunta (quién, cómo se pagó) no se ofrece otra vez.
  await expect(more.getByRole('button', { name: 'Cómo se pagó', exact: true })).toHaveCount(0);
  await more.getByRole('button', { name: 'Dónde', exact: true }).click();
  const form = page.getByRole('dialog', { name: 'Nuevo campo' });
  await expect(form.getByRole('textbox', { name: 'Nombre' })).toHaveValue('Dónde');
  await form.getByRole('button', { name: 'Crear campo' }).click();
  await page.waitForURL(/\/ajustes\/campos\/[^/]+$/);
  await expect(main.getByRole('heading', { name: 'Dónde' })).toBeVisible();
});

test('un asiento de ajuste: la pieza trae el concepto y sus dos cuentas, y queda en grande', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/libros?libro=asientos`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Qué hay que ajustar?' })).toBeVisible();
  await main.getByRole('link', { name: 'Depreciación', exact: true }).click();
  const form = sheet(page, mobile, 'Nuevo asiento');
  await expect(form.getByRole('textbox', { name: 'Concepto' })).toHaveValue(/^Depreciación de /);
  await form.getByRole('textbox', { name: 'Debe' }).first().fill('2500');
  await form.getByRole('button', { name: 'Completar' }).click();
  await form.getByRole('button', { name: 'Guardar asiento' }).click();
  await expect(sheet(page, mobile, /asiento/i).getByText('2,500.00').first()).toBeVisible();
  await go(page, `/e/${colmado}/libros?libro=asientos`);
  const piece = main.getByRole('article').filter({ hasText: 'Depreciación de ' });
  await expect(piece).toContainText('Depreciación acumulada');
  await expect(piece).toContainText('2,500.00');
});

test('quien lleva clientes empieza por la cartera en blanco', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('radio', { name: 'Llevo cuentas de clientes' }).click();
  await expect(page.getByRole('heading', { name: '¿Con quién empiezas?' })).toBeVisible();
  await expect(page.getByRole('button', { name: 'Nuevo espacio' })).toHaveCount(0);
  await expect(page.getByRole('link', { name: 'Ver un ejemplo' })).toBeVisible();
  await page.getByRole('link', { name: 'Un cliente nuevo' }).click();
  await expect(page).toHaveURL(/bienvenida\?paso=cliente/);
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Ferretería Ozama');
  await page.getByRole('button', { name: 'Crear cliente' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/, { timeout: 30_000 });
  // Ni la pregunta ni la cartera en blanco quedan detrás.
  expect(await page.evaluate(() => (history.state as { idx: number }).idx)).toBe(0);
});

test('Resumen sin nada lleva a anotar, y con un gasto lo enseña entero, sin gráfica', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/resumen`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Cómo lo llenas?' })).toBeVisible();
  await expect(main.getByRole('link', { name: 'Traer del banco' })).toBeVisible();
  await main.getByRole('link', { name: 'Anotar algo' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${ws}/movimientos$`));
  await spend(page, ws, mobile, 'Gasolina');
  await go(page, `/e/${ws}/resumen`);
  await expect(main.getByRole('heading', { name: 'Lo que va' })).toBeVisible();
  await expect(main.getByRole('link', { name: /Gasolina/ })).toContainText('350.00');
  await expect(main.getByRole('button', { name: 'Filtros' })).toHaveCount(0);
});

test('un informe de fechas sin movimientos es la hoja en blanco y lleva a las que sí tienen', async ({ page, colmado }) => {
  const main = page.getByRole('main');
  await go(page, `/e/${colmado}/informes/resumido?desde=2001-01-01&hasta=2001-01-31`);
  // Con saldos que ya venían, el periodo sí tiene algo que contar; antes de abrirse las cuentas, no.
  await expect(main.getByText('Sin movimientos')).toBeVisible();
  await main.getByRole('button', { name: 'Ver todas las fechas' }).click();
  await expect(main.getByText('Sin movimientos')).toHaveCount(0);
  await expect(main.getByRole('button', { name: 'Ver todas las fechas' })).toHaveCount(0);
});

test('sin ningún movimiento, el informe es la hoja en blanco y no ofrece otras fechas', async ({ page }) => {
  const main = page.getByRole('main');
  const ws = await fresh(page);
  await go(page, `/e/${ws}/informes/resumido`);
  await expect(main.getByText('Sin movimientos')).toBeVisible();
  await expect(main.getByRole('button', { name: 'Ver todas las fechas' })).toHaveCount(0);
});

test('un libro de fechas sin nada enseña su hoja y lleva a las que sí tienen', async ({ page, colmado }) => {
  const main = page.getByRole('main');
  await go(page, `/e/${colmado}/libros?periodo=2001-01-01..2001-01-31`);
  await expect(main.getByText('No hay nada anotado en este periodo.')).toBeAttached();
  await main.getByRole('button', { name: 'Ver todas las fechas' }).click();
  await expect(main.getByText('No hay nada anotado en este periodo.')).toHaveCount(0);
});

test('un libro sin nada dice cómo se llena', async ({ page }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/libros`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Cómo lo llenas?' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Ver todas las fechas' })).toHaveCount(0);
  await main.getByRole('link', { name: 'Anotar algo' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${ws}/movimientos$`));
});

test('una caja nunca contada: lo que dice el libro y el hueco de lo contado llevan a contar', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/cuentas`);
  const main = page.getByRole('main');
  await main.getByRole('link', { name: 'Efectivo', exact: true }).click();
  await page.waitForURL(/\/cuentas\/[^/?]+$/);
  await page.goto(`${page.url()}/comprobaciones`);
  const panel = sheet(page, mobile, 'Conteos y conciliaciones');
  await expect(page.getByRole('heading', { name: '¿Cuánto hay en la caja?' })).toBeVisible();
  await panel.getByRole('link', { name: 'Contar', exact: true }).click();
  await expect(page).toHaveURL(/\/contar$/);
});

test('sin un mes terminado, Cierres pregunta por el primer movimiento y con él enseña el que va corriendo', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/cierres`);
  const main = page.getByRole('main');
  await expect(main.getByRole('heading', { name: '¿Cómo entra el primer movimiento?' })).toBeVisible();
  await quickExpense(page, ws, mobile, '120', 'Pan');
  await go(page, `/e/${ws}/cierres`);
  await expect(main.getByText(/Movimientos del mes/)).toBeVisible();
  await expect(main.getByText(/^Se cierra desde el /)).toBeVisible();
});

test('con pocas personas, quien llega por «Debes» ve lo que debe y no lo que le deben', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/personas/nueva`);
  const form = sheet(page, mobile, 'Nueva persona');
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Carmen Peralta');
  await form.getByRole('button', { name: 'Crear persona' }).click();
  await page.waitForURL(/\/personas\/(?!nueva)[^/?]+$/);
  const id = /personas\/([^/?]+)$/.exec(page.url())![1]!;
  for (const [side, title, button, amount] of [['owed', 'Fiar', 'Fiar', '300'], ['owe', 'Quedar debiendo', 'Anotar deuda', '120']] as const) {
    await go(page, `/e/${ws}/personas/fiar?persona=${id}&lado=${side}`);
    const charge = sheet(page, mobile, title);
    if (mobile) await keypad(page, amount);
    else await charge.getByRole('textbox', { name: 'Monto' }).fill(amount);
    await charge.getByRole('button', { name: button, exact: true }).click();
    await expect(charge).toBeHidden();
  }
  const main = page.getByRole('main');
  await go(page, `/e/${ws}/personas`);
  await expect(main.getByRole('article').filter({ hasText: 'Carmen Peralta' })).toContainText('300.00');
  await go(page, `/e/${ws}/personas?lado=owe`);
  await expect(main.getByRole('button', { name: 'Pagar a Carmen Peralta' })).toBeVisible();
  await expect(main.getByRole('button', { name: 'Cobrar a Carmen Peralta' })).toHaveCount(0);
});

test('el estado de cuenta de quien no tiene nada es su papel en blanco, y de ahí se fía', async ({ page, mobile }) => {
  const ws = await fresh(page);
  await go(page, `/e/${ws}/personas/nueva`);
  const form = sheet(page, mobile, 'Nueva persona');
  await form.getByRole('textbox', { name: 'Nombre' }).fill('Carmen Peralta');
  await form.getByRole('button', { name: 'Crear persona' }).click();
  await page.waitForURL(/\/personas\/(?!nueva)[^/?]+$/);
  await page.goto(`${page.url()}/estado`);
  await expect(page.getByRole('heading', { name: '¿Le fías algo?' })).toBeVisible();
  await page.getByRole('link', { name: 'Fiar', exact: true }).last().click();
  await expect(page).toHaveURL(/personas\/fiar\?persona=/);
});
