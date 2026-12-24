// El arranque con la red lenta: la marca se pinta sin esperar a las hojas de estilo, y la app no se monta sin ellas.
import { expect, test } from './fixtures';

test('con las hojas de estilo atascadas se ve la marca, y la app nunca se ve sin estilos', async ({ page }) => {
  // Se apunta cada vez que hay algo de la app en pantalla sin las variables de la hoja.
  await page.addInitScript(() => {
    const seen = window as unknown as { __crudo: number };
    seen.__crudo = 0;
    new MutationObserver(() => {
      if (document.querySelector('#root > :not(.boot)') !== null && getComputedStyle(document.documentElement).getPropertyValue('--s-4') === '') seen.__crudo += 1;
    }).observe(document, { childList: true, subtree: true });
  });
  let release = () => {};
  const held = new Promise<void>((done) => { release = done; });
  await page.route('**/*.css', async (route) => {
    await held;
    await route.continue();
  });
  const program = page.waitForResponse(/\/assets\/index-[\w-]+\.js$/);
  await page.goto('/', { waitUntil: 'commit' });

  await expect(page.locator('.boot')).toBeVisible();
  await expect.poll(() => page.evaluate(() => performance.getEntriesByName('first-contentful-paint').length)).toBe(1);
  // El programa ya llegó: si fuera a montar la app sin estilos, lo habría hecho en el cuadro siguiente.
  await (await program).finished();
  await page.evaluate(() => new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done))));
  await expect(page.locator('#root > :not(.boot)')).toHaveCount(0);

  release();
  await expect(page.getByRole('radio', { name: 'Mi dinero' })).toBeVisible();
  expect(await page.evaluate(() => (window as unknown as { __crudo: number }).__crudo)).toBe(0);
});
