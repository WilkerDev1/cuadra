// El marco del teléfono, en sus dos disposiciones («Al centro» y «Pastilla»): nada queda tapado, siempre se sabe dónde
// se está, todo se puede tocar y leer, y la puerta del espacio guarda lo demás.
import type { Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';
import { door, openDoor } from './helpers';

const LAYOUTS = ['center', 'pill'] as const;
type Layout = (typeof LAYOUTS)[number];
const SIZES = [{ width: 390, height: 844 }, { width: 360, height: 640 }] as const;

const bar = (page: Page) => page.getByRole('navigation', { name: 'Navegación principal' });

/** La preferencia del aparato, puesta como la deja Ajustes. */
async function useLayout(page: Page, layout: Layout): Promise<void> {
  await page.evaluate((phoneBar) => {
    const saved = JSON.parse(localStorage.getItem('cuadra-2.ui') ?? '{"state":{},"version":1}') as { state: { prefs?: object } };
    saved.state.prefs = { ...saved.state.prefs, phoneBar };
    localStorage.setItem('cuadra-2.ui', JSON.stringify(saved));
  }, layout);
  await page.reload();
  await expect(page.locator('.shell')).toHaveAttribute('data-bar', layout);
}

/** El id de otro espacio del ejemplo, entrando por la lista. */
async function spaceId(page: Page, name: string): Promise<string> {
  await go(page, '/');
  await page.getByRole('main').getByText(name).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  return wsFromUrl(page);
}

/** Abre una pantalla y espera a que tenga sus cifras y el marco atienda al desplazamiento. */
async function visit(page: Page, path: string): Promise<void> {
  await go(page, path);
  // La misma dirección no se vuelve a abrir: se sube a mano.
  await page.evaluate(() => scrollTo(0, 0));
  await expect(page.locator('.shell-main .ui-amount:visible').first(), path).toBeVisible();
  await expect(page.locator('.shell-main .ui-skeleton'), path).toHaveCount(0);
  // Recién llegado, el marco no hace caso al desplazamiento.
  await page.waitForTimeout(700);
}

/** Baja como una persona, en dos gestos, hasta que el marco se recoge. */
async function goDown(page: Page): Promise<void> {
  for (const y of [200, 500]) await page.evaluate((top) => new Promise((done) => { scrollTo(0, top); requestAnimationFrame(() => requestAnimationFrame(done)); }), y);
  await expect(page.locator('.shell')).toHaveAttribute('data-down', '');
}

const canGoDown = (page: Page) => page.evaluate(() => document.documentElement.scrollHeight - innerHeight > 200);

/**
 * Recorre la página de arriba abajo y de vuelta (si es muy larga, sus dos puntas) mirando cada botón y cada monto.
 * `never`: los que en ninguna posición caben enteros entre la cabecera y la barra. `floating`: los que el marco tapa a
 * una altura en la que el borde izquierdo de la página está libre, o sea, algo flota encima del contenido.
 */
function walk(page: Page) {
  return page.evaluate(async () => {
    const STEP = 150;
    const WHAT = '.shell-main :is(button, [role="button"], .ui-btn, .ui-amount)';
    const covered = (x: number, y: number) => document.elementFromPoint(x, y)?.closest('.topbar, .navbar, .dock, .ui-fab') != null;
    const edges = () => ({
      top: Math.max(0, document.querySelector('.shell > .topbar')!.getBoundingClientRect().bottom),
      bottom: document.querySelector('.shell > :is(.navbar, .dock)')!.getBoundingClientRect().top,
    });
    const name = (el: Element) => (el.getAttribute('aria-label') ?? el.textContent ?? el.className).trim().slice(0, 60);
    const onScreen = () =>
      [...document.querySelectorAll(WHAT)].filter((el) => {
        const r = el.getBoundingClientRect();
        return el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && r.width > 1 && r.height > 1 && r.bottom > 0 && r.top < innerHeight && r.right > 0 && r.left < innerWidth;
      });
    const free = (el: Element) => {
      const r = el.getBoundingClientRect();
      const { top, bottom } = edges();
      const y = r.top + r.height / 2;
      return r.top >= top - 1 && r.bottom <= bottom + 1 && !covered(r.left + r.width / 2, y) && !covered(r.right - 2, y);
    };

    const seen = new Map<Element, boolean>();
    const floating = new Set<string>();
    // `add`: en los pasos de propina solo se liberan los que ya se habían visto.
    const at = async (y: number, add = true) => {
      scrollTo(0, y);
      await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
      for (const el of onScreen()) {
        const r = el.getBoundingClientRect();
        const mid = r.top + r.height / 2;
        if ((covered(r.left + r.width / 2, mid) || covered(r.right - 2, mid)) && !covered(1, mid)) floating.add(name(el));
        if (add || seen.has(el)) seen.set(el, seen.get(el) === true || free(el));
      }
    };
    const max = () => document.documentElement.scrollHeight - innerHeight;

    let y = 0;
    await at(0);
    while (y < max() && y < 40 * STEP) await at((y = Math.min(y + STEP, max())));
    if (max() - y > 32 * STEP) {
      await at(y + STEP, false);
      await at(y + 2 * STEP, false);
      y = max() - 30 * STEP;
      await at(y);
    }
    while (y < max()) await at((y = Math.min(y + STEP, max())));

    // Al final del todo: el último de la página se ve entero encima de la barra.
    await at(max());
    const lowest = onScreen().sort((a, b) => b.getBoundingClientRect().bottom - a.getBoundingClientRect().bottom)[0];
    const under = lowest !== undefined && (lowest.getBoundingClientRect().bottom > edges().bottom + 1 || (lowest.getBoundingClientRect().top >= edges().top && !free(lowest)));
    const last = under ? name(lowest) : null;

    for (let n = 1; n <= 34 && y > 0; n++) await at((y = Math.max(y - STEP, 0)), n <= 30);
    scrollTo(0, 0);
    return { seen: seen.size, never: [...seen].filter(([el, ok]) => !ok && el.isConnected).map(([el]) => name(el)), floating: [...floating], last };
  });
}

/** Los nombres de la barra y el de donde se está que no caben. */
const cutNames = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.shell > :is(.navbar, .dock) :is(.navitem__label, .ui-fab span), .dock__here span, .topbar__name, .topbar__title:not(.topbar__title--door), .topbar__here .sections a[aria-current]')]
      .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .filter((el) => {
        if (el.scrollWidth > el.clientWidth) return true;
        // La pestaña actual, además, entera dentro de su fila.
        const row = el.closest('.sections ul')?.getBoundingClientRect();
        const r = el.getBoundingClientRect();
        return row !== undefined && (r.left < row.left - 0.5 || r.right > row.right + 0.5);
      })
      .map((el) => `${el.textContent} (${el.scrollWidth} px en ${el.clientWidth})`),
  );

/** Lo tocable del marco que no llega a 44 px de alto, contando su `::after`. */
const tooSmall = (page: Page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('.shell > :is(.topbar, .navbar, .dock) :is(a, button)')]
      .filter((el) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }))
      .filter((el) => {
        const r = el.getBoundingClientRect();
        const row = el.closest('.sections ul')?.getBoundingClientRect();
        // Una pestaña que asoma a medias se alcanza desplazando la fila; con la cabecera o la barra recogidas, no hay qué tocar.
        if (row !== undefined && (r.left < row.left - 0.5 || r.right > row.right + 0.5)) return false;
        if (r.bottom <= 0 || (el.closest('.dock .navbar') !== null && getComputedStyle(el.closest('.navbar')!).pointerEvents === 'none')) return false;
        const x = r.left + r.width / 2;
        const y = r.top + r.height / 2;
        return ![y - 21.5, y + 21.5].every((at) => el.contains(document.elementFromPoint(x, at)));
      })
      .map((el) => el.getAttribute('aria-label') ?? el.textContent),
  );

/** Lo que tiene el foco se ve entero y nada lo tapa. */
async function focusedWhole(page: Page): Promise<void> {
  await expect
    .poll(() =>
      page.evaluate(() => {
        const el = document.activeElement!;
        const r = el.getBoundingClientRect();
        const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return r.top >= -0.5 && r.bottom <= innerHeight + 0.5 && el.contains(hit) && getComputedStyle(el.closest('.navbar, .topbar') ?? el).opacity === '1';
      }),
    )
    .toBe(true);
}

const headerBottom = (page: Page) => page.locator('.shell > .topbar').evaluate((e) => e.getBoundingClientRect().bottom);

/** Lo que tarda en moverse, en segundos. */
const slide = (page: Page, selector: string) =>
  page.locator(selector).evaluate((e) => {
    const style = getComputedStyle(e);
    const durations = style.transitionDuration.split(', ');
    const i = style.transitionProperty.split(', ').indexOf('translate');
    return i < 0 ? Number.NaN : parseFloat(durations[i % durations.length]!);
  });

// En escritorio no hay marco del teléfono: se salta antes de cargar nada.
test.skip(({ isMobile }) => !isMobile, 'el marco del teléfono');

for (const layout of LAYOUTS) {
  for (const size of SIZES) {
    test(`${layout}, ${size.width}×${size.height}: nada queda tapado para siempre ni flota encima`, async ({ page, colmado }) => {
      test.setTimeout(400_000);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      await page.setViewportSize(size);
      await useLayout(page, layout);
      const studio = await spaceId(page, 'Estudio Creativo Brisa');
      const own = await spaceId(page, 'Mis finanzas');
      const paths = [
        ...['por-venir', 'personas', 'movimientos', 'cuentas', 'resumen'].map((p) => `/e/${colmado}/${p}`),
        `/e/${studio}/facturas`,
        `/e/${own}/personas/sanes`,
      ];
      for (const path of paths) {
        await test.step(path.replace(/^\/e\/[^/]+/, ''), async () => {
          await visit(page, path);
          const found = await walk(page);
          expect.soft(found.seen, `${path}: botones y montos mirados`).toBeGreaterThan(0);
          expect.soft(found.never, `${path}: nunca caben entre la cabecera y la barra`).toEqual([]);
          expect.soft(found.last, `${path}: el último, tapado al final de la página`).toBeNull();
          expect.soft(found.floating, `${path}: el marco flota encima`).toEqual([]);
        });
      }
    });
  }

  test(`${layout}: se sabe dónde se está, se lee y se toca, se recoge y vuelve`, async ({ page, colmado }) => {
    test.setTimeout(300_000);
    await useLayout(page, layout);
    const own = await spaceId(page, 'Mis finanzas');
    // Ruta y el sitio de la barra que queda encendido, sea de los cuatro de siempre o no.
    const places: ReadonlyArray<readonly [string, string]> = [
      [`/e/${colmado}/por-venir`, 'Por venir'],
      [`/e/${colmado}/personas`, 'Personas'],
      [`/e/${colmado}/deudas`, 'Personas'],
      [`/e/${own}/personas/sanes`, 'Personas'],
      [`/e/${colmado}/movimientos`, 'Movimientos'],
      [`/e/${colmado}/cuentas`, 'Cuentas'],
      [`/e/${colmado}/resumen`, 'Análisis'],
      [`/e/${colmado}/ajustes`, 'Ajustes'],
    ];

    for (const size of SIZES) {
      await page.setViewportSize(size);
      const at = `${size.width}×${size.height}`;

      await test.step(`${at}: un solo sitio encendido, nombres enteros y 44 px`, async () => {
        for (const [path, place] of places) {
          await go(page, path);
          const lit = bar(page).locator('[aria-current]');
          await expect(lit, path).toHaveCount(1);
          await expect(lit, path).toContainText(place);
          await expect(bar(page).getByRole('link'), path).toHaveCount(4);
          await expect(page.locator('.shell-main .ui-skeleton'), path).toHaveCount(0);
          await page.waitForTimeout(700);
          expect.soft(await cutNames(page), `${path}: nombres cortados`).toEqual([]);
          expect.soft(await tooSmall(page), `${path}: piezas bajas`).toEqual([]);
          if (!(await canGoDown(page))) continue;
          await goDown(page);
          await expect(lit, path).toHaveCount(1);
          if (layout === 'pill') await expect(page.locator('.dock__here'), path).toHaveText(place);
          await expect.poll(() => headerBottom(page), path).toBeLessThanOrEqual(1);
          expect.soft(await cutNames(page), `${path}, abajo: nombres cortados`).toEqual([]);
          await expect.poll(() => tooSmall(page), `${path}, abajo: piezas bajas`).toEqual([]);
        }
      });

      await test.step(`${at}: al bajar se recoge y con el teclado vuelve`, async () => {
        await visit(page, `/e/${colmado}/por-venir`);
        await page.locator('.skip-link').focus();
        await goDown(page);
        await expect.poll(() => headerBottom(page)).toBeLessThanOrEqual(1);
        await page.keyboard.press('Tab');
        await expect(door(page)).toBeFocused();
        await focusedWhole(page);

        await visit(page, `/e/${colmado}/movimientos`);
        await page.locator('#main').evaluate((main) => {
          [...main.querySelectorAll<HTMLElement>('a[href], button:not(:disabled), input, [tabindex="0"]')].find((e) => e.checkVisibility())!.focus({ preventScroll: true });
        });
        await goDown(page);
        await expect.poll(() => headerBottom(page)).toBeLessThanOrEqual(1);
        await page.keyboard.press('Shift+Tab');
        await expect.poll(() => page.evaluate(() => document.activeElement?.closest('.topbar') != null)).toBe(true);
        await focusedWhole(page);

        if (layout !== 'pill') return;
        // En la pastilla también se va la barra: al llegar a ella con el teclado, vuelve.
        await visit(page, `/e/${colmado}/por-venir`);
        await goDown(page);
        await expect(page.locator('.dock .navbar')).toHaveCSS('opacity', '0');
        await page.locator('.dock .anotar .ui-fab').focus();
        await page.keyboard.press('Shift+Tab');
        await expect(page.locator('.dock__here')).toBeFocused();
        await page.keyboard.press('Shift+Tab');
        await expect(bar(page).getByRole('link').last()).toBeFocused();
        await focusedWhole(page);
      });

      await test.step(`${at}: lo que se crea, siempre en el mismo sitio`, async () => {
        const spots: Array<{ path: string; top: number; right: number }> = [];
        for (const path of ['por-venir', 'personas', 'cuentas']) {
          await visit(page, `/e/${colmado}/${path}`);
          const box = (await page.locator('.topbar__own .ui-own').boundingBox())!;
          spots.push({ path, top: box.y, right: box.x + box.width });
        }
        for (const s of spots) {
          expect.soft(Math.abs(s.top - spots[0]!.top), `${s.path}: altura`).toBeLessThanOrEqual(0.5);
          expect.soft(Math.abs(s.right - spots[0]!.right), `${s.path}: borde derecho`).toBeLessThanOrEqual(0.5);
        }
      });
    }

    await test.step('con menos movimiento, se recoge sin animar', async () => {
      const moving = layout === 'pill' ? ['.shell > .topbar', '.shell > .dock', '.dock .navbar'] : ['.shell > .topbar'];
      await page.emulateMedia({ reducedMotion: 'no-preference' });
      for (const s of moving) expect(await slide(page, s), s).toBeGreaterThan(0.001);
      await page.emulateMedia({ reducedMotion: 'reduce' });
      for (const s of moving) expect(await slide(page, s), s).toBeLessThanOrEqual(0.001);
    });

    await test.step('la puerta: primero los espacios; Escape la cierra y el foco vuelve', async () => {
      await go(page, `/e/${colmado}`);
      await door(page).focus();
      const behind = await openDoor(page);
      const spaces = behind.getByRole('list', { name: 'Tus espacios' });
      await expect(spaces.getByRole('link', { name: /^Colmado La Esquina/ })).toHaveAttribute('aria-current', 'true');
      await expect(spaces.getByRole('link', { name: 'Nuevo espacio' })).toBeVisible();
      const rest = behind.getByRole('heading', { name: 'Más de Colmado La Esquina' });
      expect((await spaces.boundingBox())!.y + (await spaces.boundingBox())!.height).toBeLessThanOrEqual((await rest.boundingBox())!.y);
      await expect(behind.getByRole('link').first()).toContainText('Colmado La Esquina');
      await page.keyboard.press('Escape');
      await expect(behind).toBeHidden();
      await expect(door(page)).toBeFocused();
    });
  });
}

test('la barra del teléfono se elige en Apariencia, se queda y el buscador la encuentra', async ({ page, colmado }) => {
  await go(page, '/ajustes/apariencia');
  const choice = page.getByRole('radiogroup', { name: 'Barra del teléfono' });
  await expect(choice.getByRole('radio', { name: 'Al centro' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.dock')).toHaveCount(0);
  await choice.getByRole('radio', { name: 'Pastilla' }).click();
  await expect(page.locator('.shell > .dock')).toBeVisible();
  await page.reload();
  await expect(choice.getByRole('radio', { name: 'Pastilla' })).toHaveAttribute('aria-checked', 'true');
  await expect(page.locator('.shell > .dock')).toBeVisible();

  await go(page, `/e/${colmado}/ajustes`);
  await page.getByRole('searchbox', { name: 'Buscar en Ajustes' }).fill('barra');
  await choice.getByRole('radio', { name: 'Al centro' }).click();
  await expect(page.locator('.shell > .navbar')).toBeVisible();
  await expect(page.locator('.dock')).toHaveCount(0);
});

test('de lado, el riel enseña los ocho destinos sin desplazarse', async ({ page, colmado: _ }) => {
  await page.setViewportSize({ width: 800, height: 360 });
  const links = bar(page).getByRole('link');
  await expect(links).toHaveCount(8);
  for (const link of await links.all()) await expect(link).toBeInViewport({ ratio: 1 });
  expect(await page.locator('.rail__nav').evaluate((e) => e.scrollHeight - e.clientHeight)).toBeLessThanOrEqual(0);
});
