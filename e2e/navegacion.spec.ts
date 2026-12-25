// Navegación: barra inferior y la puerta del espacio en el móvil, riel en el escritorio, pestañas de sección, Anotar,
// búsqueda y cambio de espacio. Todo a dos toques como mucho, y las rutas de siempre siguen llevando a su pantalla.
import type { Page } from '@playwright/test';
import { expect, go, test } from './fixtures';
import { chooseItem, openDoor } from './helpers';

const primary = (page: Page) => page.getByRole('navigation', { name: 'Principal' }).filter({ visible: true });
const h1 = (page: Page, name: string | RegExp) => page.getByRole('heading', { level: 1, name });
const noSideScroll = async (page: Page) =>
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), 'desborde horizontal').toBeLessThanOrEqual(0);

test('cada destino está a un toque y dice dónde estás', async ({ page, colmado, mobile }) => {
  const nav = primary(page);
  await expect(nav.getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
  await nav.getByRole('link', { name: 'Movimientos' }).click();
  await expect(h1(page, 'Movimientos')).toBeAttached();
  await expect(nav.getByRole('link', { name: 'Movimientos' })).toHaveAttribute('aria-current', 'page');
  await expect(nav.getByRole('link', { name: 'Inicio' })).not.toHaveAttribute('aria-current', 'page');
  // Un colmado lleva Por venir y Personas en la barra del teléfono; Cuentas queda detrás del botón del espacio.
  await (mobile ? await openDoor(page) : nav).getByRole('link', { name: 'Cuentas' }).click();
  await expect(h1(page, 'Cuentas')).toBeVisible();

  const names = await nav.getByRole('link').allInnerTexts();
  if (mobile) {
    expect(names.length).toBeLessThanOrEqual(5);
    // El resto, a dos toques: el botón del espacio y la pantalla, también traer datos y el respaldo aunque sean de
    // Ajustes. La barra sigue ahí en las páginas que no son del espacio, y su último sitio dice que es de Ajustes.
    await (await openDoor(page)).getByRole('link', { name: 'Respaldo' }).click();
    await expect(h1(page, 'Respaldo')).toBeVisible();
    await expect(primary(page).getByRole('link', { name: 'Ajustes' })).toHaveAttribute('aria-current', 'page');
    await (await openDoor(page)).locator('a[href$="/historial"]').click();
    await expect(h1(page, 'Historial')).toBeAttached();
  } else {
    expect(names.map((n) => n.trim())).toEqual(expect.arrayContaining(['Inicio', 'Movimientos', 'Análisis', 'Cuentas', 'Control', 'Ajustes']));
    await nav.getByRole('link', { name: 'Ajustes' }).click();
    await page.getByRole('main').getByRole('link', { name: 'Respaldo' }).click();
    await expect(h1(page, 'Respaldo')).toBeVisible();
    await expect(primary(page).getByRole('link', { name: 'Ajustes' })).toHaveAttribute('aria-current', 'page');
  }
  await primary(page).getByRole('link', { name: 'Inicio' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}$`));
});

test('las pantallas de un destino son pestañas y el detalle no las lleva', async ({ page, colmado, mobile }) => {
  await go(page, `/e/${colmado}/resumen`);
  const tabs = page.getByRole('navigation', { name: 'Pantallas de Análisis' });
  await expect(tabs.getByRole('link', { name: 'Resumen' })).toHaveAttribute('aria-current', 'page');
  await tabs.getByRole('link', { name: 'Informes' }).click();
  await expect(tabs.getByRole('link', { name: 'Informes' })).toHaveAttribute('aria-current', 'page');
  // En la barra del teléfono de un colmado no está Análisis: mientras se visita, toma el último sitio.
  await expect(primary(page).getByRole('link', { name: 'Análisis' })).toHaveAttribute('aria-current', 'page');
  if (mobile) await expect(primary(page).getByRole('link')).toHaveCount(4);
  await page.goBack();
  await expect(page).toHaveURL(/\/resumen/);
  await go(page, `/e/${colmado}/informes/resumido`);
  await expect(tabs).toBeHidden();
  await expect(h1(page, /./)).toBeVisible();
});

test('los lotes se abren desde Movimientos, que no reparte su sitio en pestañas', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/movimientos`);
  await expect(h1(page, 'Movimientos')).toBeVisible();
  await expect(page.getByRole('navigation', { name: 'Pantallas de Movimientos' })).toBeHidden();
  await page.getByRole('button', { name: 'Más de Movimientos' }).click();
  await chooseItem(page, 'Lotes');
  await expect(page).toHaveURL(/\/lotes$/);
  await expect(primary(page).getByRole('link', { name: 'Movimientos' })).toHaveAttribute('aria-current', 'page');
  await page.getByRole('main').getByRole('listitem').locator('.ui-row__main').first().click();
  await expect(page).toHaveURL(/\/lotes\/[\w-]+$/);
  await expect(h1(page, /./)).toBeVisible();
});

test('Anotar abre el formulario; su menú, las demás formas', async ({ page, colmado, mobile }) => {
  const anotar = page.getByRole('button', { name: 'Anotar', exact: true });
  await anotar.click();
  await expect(page).toHaveURL(/\/nuevo\?tipo=/);
  await go(page, `/e/${colmado}/cuentas`);
  await expect(h1(page, 'Cuentas')).toBeVisible();
  if (mobile) await anotar.dispatchEvent('contextmenu');
  else await page.keyboard.press('n');
  const menu = page.getByRole('menu');
  // Primero las de siempre; detrás, las que ponen los módulos encendidos.
  const names = await menu.getByRole('menuitem').allInnerTexts();
  expect(names.slice(0, 5)).toEqual([/^Entrada/, /^Salida/, /^Transferencia/, /^Escribir o pegar/, /^Anotar varios/].map((name) => expect.stringMatching(name)));
  expect(names).toEqual(expect.arrayContaining([/^Fiar/, /^Cobrar/, /^Partir una cuenta/, /^Facturar/].map((name) => expect.stringMatching(name))));
  await expect(menu.getByRole('menuitem').first()).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(menu).toBeHidden();
  await expect(anotar).toBeVisible();
});

test('buscar lleva a cualquier pantalla y cambiar de espacio conserva el marco', async ({ page, colmado, mobile }) => {
  if (mobile) await page.getByRole('button', { name: 'Buscar' }).click();
  else await page.keyboard.press('Control+k');
  await page.getByRole('combobox', { name: 'Buscar' }).fill('historial');
  await page.getByRole('option', { name: /^Historial/ }).first().click();
  await expect(page).toHaveURL(/\/historial$/);

  if (mobile) await (await openDoor(page)).getByRole('link', { name: /^Mis finanzas/ }).click();
  else {
    await page.getByRole('button', { name: /^Cambiar de espacio/ }).click();
    await page.getByRole('link', { name: /^Mis finanzas/ }).click();
  }
  await expect(h1(page, /Mis finanzas/)).toBeVisible();
  expect(page.url()).not.toContain(colmado);
  await expect(primary(page).getByRole('link', { name: 'Inicio' })).toHaveAttribute('aria-current', 'page');
});

test('el marco cabe en pantallas pequeñas', async ({ page, colmado, mobile }) => {
  if (mobile) {
    await page.setViewportSize({ width: 320, height: 640 });
    for (const path of ['movimientos', 'resumen']) {
      await go(page, `/e/${colmado}/${path}`);
      await expect(h1(page, /./)).toBeAttached();
      await noSideScroll(page);
    }
    const cut = await primary(page).locator('.navitem__label').evaluateAll((els) => els.filter((e) => e.scrollWidth > e.clientWidth).map((e) => e.textContent));
    expect(cut, 'nombres cortados en la barra').toEqual([]);
    // Lo que no cabe en la barra tampoco desborda a 320 px.
    const behind = await openDoor(page);
    await noSideScroll(page);
    expect(await behind.evaluate((d) => [d, ...d.querySelectorAll('*')].filter((e) => e.getBoundingClientRect().right > window.innerWidth + 0.5).length), 'algo se sale de la hoja').toBe(0);
    return;
  }
  // El riel entero, sin cortar nada, en un portátil bajo.
  await page.setViewportSize({ width: 1280, height: 720 });
  await expect(primary(page).getByRole('link', { name: 'Ajustes' })).toBeInViewport({ ratio: 1 });
  await expect(page.locator('.rail').getByRole('button', { name: /^Buscar/ })).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.rail__nav').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
  // Plegado se recuerda.
  await page.getByRole('button', { name: 'Plegar el menú' }).click();
  await expect(page.getByRole('button', { name: 'Abrir el menú' })).toBeVisible();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Abrir el menú' })).toHaveAttribute('aria-expanded', 'false');
  await expect(primary(page).getByRole('link', { name: 'Movimientos' })).toBeVisible();
});

test('las rutas de siempre siguen llevando a su pantalla', async ({ page, colmado }) => {
  const routes: ReadonlyArray<readonly [string, RegExp]> = [
    ['captura', /Anotar varios/], ['lotes', /Lotes/], ['resumen', /Resumen/], ['informes', /Informes/], ['historial', /Historial/],
    ['ajustes', /Ajustes/], ['ajustes/campos', /Campos/], ['ajustes/vistas', /Vistas/],
  ];
  for (const [path, title] of routes) {
    await go(page, `/e/${colmado}/${path}`);
    await expect(h1(page, title), path).toBeAttached();
  }
});

// Respaldo, Seguridad y demás no son de un espacio, pero llevan el marco del último: ahí la app entera llegó a caerse.
test('dos cambios seguidos: se ve la última dirección, no la anterior', async ({ page, colmado }) => {
  const here = page.getByRole('navigation').locator('a[aria-current="page"]').filter({ visible: true });
  // Las dos pantallas, ya cargadas: el choque es entre dos cambios que están listos.
  for (const [path, name] of [['por-venir', 'Por venir'], ['movimientos', 'Movimientos']] as const) {
    await go(page, `/e/${colmado}/${path}`);
    await expect(here.filter({ hasText: name })).toHaveCount(1);
  }
  for (const wait of [0, 5, 15, 30, 60]) {
    await go(page, `/e/${colmado}`);
    await expect(here.filter({ hasText: 'Inicio' })).toHaveCount(1);
    // Un enlace, que va con animación, y encima un cambio sin ella. El animado se pintaba el último.
    await page.evaluate(
      async ({ from, to, ms }) => {
        [...document.querySelectorAll<HTMLElement>(`nav a[href$="${from}"]`)].find((a) => a.offsetParent !== null)!.click();
        await new Promise((r) => setTimeout(r, ms));
        location.hash = to;
        // Lo que dure la animación: antes de que acabe todavía se ve la buena.
        await new Promise((r) => setTimeout(r, 700));
      },
      { from: `/e/${colmado}/movimientos`, to: `/e/${colmado}/por-venir`, ms: wait },
    );
    await expect(page).toHaveURL(/\/por-venir$/);
    await expect(here.filter({ hasText: 'Por venir' })).toHaveCount(1);
  }
});

test('las pantallas de Ajustes que no son de un espacio abren con su marco', async ({ page, colmado }) => {
  const screens: ReadonlyArray<readonly [string, string]> = [
    ['respaldo', 'Respaldo'], ['seguridad', 'Seguridad'], ['ajustes/apariencia', 'Apariencia'], ['ajustes/formatos', 'Montos y fechas'], ['ajustes/acerca', 'Acerca de Cuadra'],
    ['plantillas', 'Crear un espacio con una plantilla'], ['abrir', 'Abrir archivo'],
  ];
  for (const [path, title] of screens) {
    await go(page, `/${path}`);
    await expect(h1(page, title), path).toBeVisible();
    await expect(primary(page).getByRole('link', { name: 'Inicio' }), path).toHaveAttribute('href', new RegExp(`/e/${colmado}$`));
  }
});

test('una dirección sin pantalla lo dice y no se queda sin navegación', async ({ page, colmado }) => {
  for (const path of [`/e/${colmado}/no-existe`, '/no-existe']) {
    await go(page, path);
    await expect(h1(page, 'No encontramos esa página')).toBeVisible();
    await expect(primary(page).locator('[aria-current]')).toHaveCount(0);
    await primary(page).getByRole('link', { name: 'Movimientos' }).click();
    await expect(h1(page, 'Movimientos')).toBeAttached();
  }
  await go(page, '/no-existe');
  await page.getByRole('main').getByRole('link', { name: 'Ir al inicio' }).click();
  await expect(page).toHaveURL(new RegExp(`/e/${colmado}$`));
});

test('la barra del teléfono cabe y dice dónde estás', async ({ page, colmado: _, mobile }) => {
  test.skip(!mobile);
  const nav = primary(page);
  for (const name of ['Movimientos', 'Personas']) {
    await nav.getByRole('link', { name }).click();
    await expect(nav.getByRole('link', { name })).toHaveAttribute('aria-current', 'page');
    const links = await nav.getByRole('link').evaluateAll((all) =>
      all.map((el) => {
        const [box, label] = [el.getBoundingClientRect(), el.querySelector('.navitem__label')!];
        return { left: box.left, right: box.right, cut: el.hasAttribute('aria-current') && label.scrollWidth > label.clientWidth };
      }),
    );
    expect(links.at(-1)!.right).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
    links.forEach((l, i) => expect(l.left).toBeGreaterThanOrEqual(links[i - 1]?.right ?? 0));
    expect(links.some((l) => l.cut)).toBe(false);
    expect(links.every((l) => l.right - l.left >= 48)).toBe(true);
  }
});
