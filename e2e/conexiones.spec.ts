// Conexiones con otras IA: conectar un programa, verlo llegar, cambiar qué lee y cortarlo. La app de escritorio la hace
// `escritorio.ts`; el ayudante, estas pruebas, que preguntan por el mismo camino que él.
import type { Page } from '@playwright/test';
import { asDesktop } from './escritorio';
import { expect, go, test } from './fixtures';
import { enablePassword } from './helpers';

const main = (page: Page) => page.getByRole('main');
const sheet = (page: Page) => page.getByRole('dialog');
const COLMADO = 'Colmado La Esquina';
const STUDIO = 'Estudio Creativo Brisa, SRL';

test('conectar, verlo llegar, cambiar qué lee y quitarlo', async ({ page, mobile }) => {
  const desktop = await asDesktop(page);
  // Nadie ha conectado nada: la puerta ni se abre.
  expect(desktop.listening()).toBe(false);
  await go(page, '/conexiones');
  await main(page).getByRole('button', { name: 'Conectar Claude', exact: true }).click();

  // Lo que se va a escribir se ve antes, con la clave tapada, y solo con el espacio en que se está.
  await expect(sheet(page).getByRole('checkbox', { name: COLMADO })).toBeChecked();
  await expect(sheet(page).getByRole('checkbox', { name: STUDIO })).not.toBeChecked();
  await expect(sheet(page).getByText('claude_desktop_config.json')).toBeVisible();
  await expect(sheet(page).locator('pre')).toContainText('mcpServers');
  await expect(sheet(page).locator('pre')).not.toContainText(/cuadra_[\w-]{43}/);
  // Sin ningún espacio no hay nada que conectar.
  await sheet(page).getByRole('checkbox', { name: COLMADO }).uncheck();
  await sheet(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(sheet(page).getByText('Elige al menos uno')).toBeVisible();
  await sheet(page).getByRole('checkbox', { name: COLMADO }).check();
  await sheet(page).getByRole('button', { name: 'Conectar' }).click();

  // Espera, y cambia sola en cuanto el programa llama.
  await expect(sheet(page).getByRole('status').filter({ hasText: 'Cierra y abre Claude' })).toBeVisible();
  expect(desktop.calls.filter((c) => c.cmd === 'bridge_connect')).toHaveLength(1);
  const key = desktop.key();
  expect(key).toMatch(/^cuadra_[\w-]{43}$/);
  const hello = await desktop.ask(key, { do: 'status' }, 'claude-ai 0.14');
  expect(hello.code).toBe(0);
  expect(hello.text).toContain(COLMADO);
  expect(hello.text).not.toContain(STUDIO);
  await expect(sheet(page).getByRole('status').filter({ hasText: 'Conectada' })).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Listo' }).click();

  // Qué salió: una línea por pregunta, con lo que se llevó.
  await main(page).getByRole('link', { name: /^Claude\s*Conectada/ }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Claude' })).toBeVisible();
  // El marco de Ajustes sigue ahí, con su menú.
  await expect(page.getByRole('navigation').getByRole('link', { name: mobile ? 'Más' : 'Ajustes' })).toBeVisible();
  const out = main(page).getByRole('region', { name: 'Qué salió' });
  await expect(out.getByRole('listitem').filter({ hasText: 'Estado' })).toContainText('1 dato');

  // El último espacio no se apaga; otro se añade al momento y se puede deshacer.
  await expect(main(page).getByRole('switch', { name: COLMADO })).toBeDisabled();
  await main(page).getByRole('switch', { name: STUDIO }).click();
  await expect(main(page).getByRole('switch', { name: COLMADO })).toBeEnabled();
  expect((await desktop.ask(key, { do: 'status' })).text).toContain(STUDIO);
  await page.getByRole('button', { name: 'Deshacer' }).last().click();
  await expect(main(page).getByRole('switch', { name: STUDIO })).not.toBeChecked();
  expect((await desktop.ask(key, { do: 'status' })).text).not.toContain(STUDIO);

  // Quitarla corta la clave ya, y lo que Cuadra escribió se borra.
  await main(page).getByRole('button', { name: 'Quitar' }).click();
  await sheet(page).getByRole('button', { name: 'Quitar' }).click();
  await expect(main(page).getByRole('button', { name: 'Conectar Claude', exact: true })).toBeVisible();
  expect(desktop.calls.some((c) => c.cmd === 'bridge_disconnect')).toBe(true);
  const after = await desktop.ask(key, { do: 'status' });
  expect(after.code).toBe(5);
  expect(after.text).toContain('Esta conexión se quitó en Cuadra');
  expect(after.text).not.toContain(COLMADO);
  // Lo que se llevó se sigue pudiendo mirar.
  await main(page).getByText('Quitadas').click();
  await main(page).getByRole('link', { name: /^Claude\s*Quitada/ }).click();
  await expect(main(page).getByRole('region', { name: 'Qué salió' }).getByRole('listitem').filter({ hasText: 'Estado' }).first()).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Quitar' })).toHaveCount(0);
});

test('un archivo que no se toca deja las líneas para copiarlas; bloqueada no sale nada', async ({ page }) => {
  const desktop = await asDesktop(page);
  // Uno ya tiene otra entrada con ese nombre; el otro cambia mientras se escribe.
  desktop.programs['antigravity'] = { state: 'taken' };
  desktop.refuses['chatgpt'] = 'changed';
  await go(page, '/conexiones');

  await main(page).getByRole('button', { name: 'Conectar Antigravity' }).click();
  await expect(sheet(page).getByText('Ya tiene otra entrada llamada «cuadra»')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(sheet(page)).toHaveCount(0);

  await main(page).getByRole('button', { name: 'Conectar ChatGPT' }).click();
  await sheet(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(sheet(page).getByText('Su archivo cambió mientras se escribía')).toBeVisible();
  const key = desktop.key();
  await expect(sheet(page).locator('pre')).toContainText(key);
  await sheet(page).getByRole('button', { name: 'Listo' }).click();
  expect((await desktop.ask(key, { do: 'status' })).code).toBe(0);

  await enablePassword(page);
  await go(page, '/seguridad');
  await main(page).getByRole('button', { name: 'Bloquear ahora' }).click();
  await expect(page.getByRole('heading', { name: 'Cuadra está bloqueada' })).toBeVisible();
  const locked = await desktop.ask(key, { do: 'status' });
  expect(locked.code).toBe(4);
  expect(locked.text).toContain('Cuadra está bloqueada.');
  expect(locked.text).not.toContain('Colmado');
});

test('en el navegador no está', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes`);
  await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Respaldo/ }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Conexiones con otras IA/ })).toHaveCount(0);
  await go(page, '/conexiones');
  await expect(page).toHaveURL(/ajustes/);
});
