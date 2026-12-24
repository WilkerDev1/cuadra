// El dinero de cada día: suscripciones, san, hasta que cobres, gastos hormiga y el corte de la tarjeta.
import type { Page } from '@playwright/test';
import { expect, go, test, wsFromUrl } from './fixtures';

/** De los espacios de ejemplo, el personal. */
async function personal(page: Page): Promise<string> {
  await go(page, '/');
  await page.getByRole('main').getByText('Mis finanzas', { exact: true }).first().click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  await expect(page.getByRole('heading', { level: 1, name: /Mis finanzas/ })).toBeAttached();
  return wsFromUrl(page);
}

/** Lo que se sale por el lado, y quién: para arreglarlo sin adivinar. */
const overflow = (page: Page) =>
  page.evaluate(() => {
    const boxes = [document.documentElement, ...document.querySelectorAll('main, .ui-sheet[open] .ui-sheet__body')];
    return boxes.flatMap((box) => {
      const over = box.scrollWidth - box.clientWidth;
      if (over <= 0) return [];
      // El culpable es el que no puede encoger más, no todo lo que empuja.
      const wide = [...box.querySelectorAll<HTMLElement>('*')].filter((el) => {
        const own = el.style.inlineSize;
        el.style.inlineSize = 'min-content';
        const min = el.getBoundingClientRect().width;
        el.style.inlineSize = own;
        return min > box.clientWidth && getComputedStyle(el).overflowX === 'visible' && getComputedStyle(el).position !== 'absolute';
      });
      const who = wide.filter((el) => !wide.some((w) => w !== el && el.contains(w))).map((el) => `${el.tagName.toLowerCase()}.${el.getAttribute('class') ?? ''} «${el.textContent.slice(0, 30)}»`);
      return [`${box.tagName.toLowerCase()} +${over}: ${who.slice(0, 6).join(' | ')}`];
    });
  });

test('suscripciones: anotar una con el teclado, cancelarla y volver', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/por-venir/suscripciones`);
  const main = page.getByRole('main');
  await expect(main.getByRole('link', { name: /Plataforma de series/ })).toBeVisible();
  // Lo repetido que parece una suscripción se confirma de un toque.
  await main.getByRole('button', { name: 'Sí: Gimnasio' }).click();
  await expect(main.getByRole('link', { name: /Gimnasio/ })).toBeVisible();

  await page.getByRole('button', { name: 'Nueva suscripción' }).focus();
  await page.keyboard.press('Enter');
  // Es el formulario de cualquier fijo, con la suscripción ya marcada.
  await expect(page.getByRole('checkbox', { name: 'Es una suscripción' })).toBeChecked();
  await page.getByRole('textbox', { name: 'Nombre' }).fill('Diario E2E');
  await page.getByRole('textbox', { name: 'Monto', exact: true }).fill('400');
  await page.keyboard.press('Enter');
  const row = main.getByRole('link', { name: /Diario E2E/ });
  await expect(row).toBeVisible();

  await row.click();
  await page.getByRole('button', { name: 'Ya la cancelé', exact: true }).click();
  await expect(page.getByRole('button', { name: 'La sigo pagando' })).toBeVisible();
  await page.goBack();
  await expect(page).toHaveURL(/por-venir\/suscripciones$/);
  await expect(main.getByRole('heading', { name: 'Canceladas' })).toBeVisible();
});

test('san: poner la cuota baja el banco y sube lo que te deben', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/personas/sanes`);
  await page.getByRole('main').getByRole('link', { name: /San de la oficina/ }).click();
  // La ficha: al lado en ancho, encima en el teléfono.
  const san = page.locator('.ui-detail');
  await expect(san.getByText('4,000').first()).toBeVisible();
  await san.getByRole('button', { name: /^Puse/ }).click();
  await expect(san.getByText('5,000').first()).toBeVisible();
  // Deshacer la vuelve a pedir, y se puede poner otra vez.
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(san.getByText('4,000').first()).toBeVisible();
  await san.getByRole('button', { name: /^Puse/ }).click();
  await expect(san.getByText('5,000').first()).toBeVisible();
  // El tablero de una ronda abre encima y Atrás vuelve al san.
  await san.getByRole('link', { name: /Junior/ }).click();
  await expect(page.getByRole('checkbox', { name: /Yohanna/ })).not.toBeChecked();
  await page.getByRole('checkbox', { name: /Yohanna/ }).check();
  await page.goBack();
  // Quién ha dado se ve de vuelta: en la ficha o en su pieza, según el ancho.
  await expect(page.getByRole('main').getByRole('button', { name: 'Yohanna' })).toHaveAttribute('aria-pressed', 'true');
});

test('hasta que cobres: la cuenta se abre y cuadra', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/hasta-cobrar`);
  await expect(page.getByRole('heading', { name: 'Sale antes de cobrar' })).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page).toHaveURL(new RegExp(`/e/${ws}$`));
});

test('Resumen: leer una barra no mueve la gráfica', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/resumen`);
  const bars = page.locator('.ins-cols a');
  await expect(bars.first()).toBeVisible();
  const said = page.locator('.ins-readout [aria-live]');
  const top = async () => (await page.locator('.ins-plot').boundingBox())!.y - (await page.locator('.ins-readout').boundingBox())!.y;
  // Sin señalar ninguna se lee el último mes.
  const last = await said.innerText();
  const still = await top();
  await bars.first().hover();
  await expect(said).not.toHaveText(last, { useInnerText: true });
  const first = await said.innerText();
  // Si la gráfica bajara, la barra se iría de debajo del puntero y la lectura se encendería y apagaría sola.
  for (let i = 0; i < 5; i++) {
    await page.waitForTimeout(80);
    expect(await said.innerText()).toBe(first);
    expect(await top()).toBe(still);
  }
  await page.mouse.move(0, 0);
  await expect(said).toHaveText(last, { useInnerText: true });
  expect(await top()).toBe(still);
});

test('gastos hormiga: la sección de Resumen abre el detalle y Atrás vuelve', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await go(page, `/e/${ws}/resumen`);
  const section = page.getByRole('region', { name: 'Gastos hormiga' });
  await expect(section.getByRole('link', { name: /Colmado/ })).toBeVisible();
  await expect(section.getByText('Plataforma de series')).toHaveCount(0); // una vez al mes: es un fijo
  await section.getByRole('link', { name: /Colmado/ }).click();
  await expect(page.getByText(/ veces, /)).toBeVisible();
  await page.goBack();
  await expect(section).toBeVisible();
});

test('nada se sale de la pantalla', async ({ page, colmado: _ }) => {
  const ws = await personal(page);
  await page.emulateMedia({ reducedMotion: 'reduce' });
  for (const path of ['', '/pendientes', '/por-venir/suscripciones', '/por-venir/fijos/nuevo', '/personas/sanes', '/personas/sanes/nuevo', '/resumen/hormiga', '/hasta-cobrar', '/partir', '/ajustes/uso']) {
    await go(page, `/e/${ws}${path}`);
    await page.waitForTimeout(700);
    expect.soft(await overflow(page), path).toEqual([]);
  }
});
