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
  const ws = /\/e\/([\w-]+)/.exec(page.url())![1]!;
  // Nadie ha conectado nada: la puerta ni se abre.
  expect(desktop.listening()).toBe(false);
  await go(page, '/conexiones');
  await main(page).getByRole('button', { name: 'Conectar Claude', exact: true }).click();

  // Solo con el espacio en que se está. Lo que se va a escribir queda plegado y, al abrirlo, con la clave tapada.
  await expect(sheet(page).getByRole('checkbox', { name: COLMADO })).toBeChecked();
  await expect(sheet(page).getByRole('checkbox', { name: STUDIO })).not.toBeChecked();
  await expect(sheet(page).getByText('sale de tu aparato')).toBeVisible();
  await expect(sheet(page).locator('pre')).toHaveCount(0);
  await sheet(page).getByText('Se añade a claude_desktop_config.json').click();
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
  // El día también es un elemento de la lista y lleva dentro sus filas: la fila es el último que lo contiene.
  const row = (text: string) => out.getByRole('listitem').filter({ hasText: text }).last();
  await expect(row('Qué puede leer')).toContainText('1 dato');
  // De una suma se dice qué miró con palabras de cualquiera y que solo salió el resultado.
  expect((await desktop.ask(key, { do: 'call', tool: 'resumir_dinero', input: {} })).code).toBe(0);
  await expect(row('Cuánto entró y salió')).toContainText('Solo el resultado');
  await expect(main(page).getByText('1 dato en 2 consultas')).toBeVisible();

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
  await expect(main(page).getByRole('region', { name: 'Qué salió' }).getByRole('listitem').filter({ hasText: 'Qué puede leer' }).first()).toBeVisible();
  await expect(main(page).getByRole('button', { name: 'Quitar' })).toHaveCount(0);
  // El Historial del espacio cuenta que se le dio la lectura y que se le quitó.
  await go(page, `/e/${ws}/historial`);
  await expect(main(page).getByText('Se dio permiso de lectura').first()).toBeVisible();
  await expect(main(page).getByText('Se quitó el permiso de lectura').first()).toBeVisible();
});

test('con el espacio en uso archivado no queda marcado ninguno', async ({ page }) => {
  const desktop = await asDesktop(page);
  const ws = /\/e\/([\w-]+)/.exec(page.url())![1]!;
  await go(page, `/e/${ws}/ajustes/espacio`);
  await main(page).getByRole('button', { name: /^Archivar/ }).click();
  await expect(page).not.toHaveURL(/ajustes/);
  await go(page, '/conexiones');
  await main(page).getByRole('button', { name: 'Conectar Claude', exact: true }).click();
  await expect(sheet(page).getByRole('checkbox', { name: STUDIO })).not.toBeChecked();
  await expect(sheet(page).getByRole('checkbox', { name: COLMADO })).toHaveCount(0);
  await sheet(page).getByRole('button', { name: 'Conectar' }).click();
  await expect(sheet(page).getByText('Elige al menos uno')).toBeVisible();
  expect(desktop.calls.some((c) => c.cmd === 'bridge_connect')).toBe(false);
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
  const lost = desktop.key();
  await expect(sheet(page).locator('pre')).toContainText(lost);
  // Las líneas llevan la única copia de la clave: cerrar sin copiarlas se pregunta.
  await page.keyboard.press('Escape');
  await expect(sheet(page).getByText('¿Cerrar sin copiar las líneas?')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Seguir aquí' }).click();
  await expect(sheet(page).locator('pre')).toContainText(lost);
  await sheet(page).getByRole('button', { name: 'Cerrar' }).first().click();
  await sheet(page).getByRole('alertdialog').getByRole('button', { name: 'Cerrar' }).click();
  await expect(sheet(page)).toHaveCount(0);

  // No se escribió nada: ni se habla de reabrirlo, y se pueden pedir líneas nuevas.
  await main(page).getByRole('link', { name: /^ChatGPT\s*Falta pegar las líneas/ }).click();
  await main(page).getByRole('button', { name: 'Dar líneas nuevas' }).click();
  const key = /cuadra_[\w-]{43}/.exec(await sheet(page).locator('pre').innerText())![0];
  expect(key).not.toBe(lost);
  await sheet(page).getByRole('button', { name: 'Listo' }).click();
  expect((await desktop.ask(lost, { do: 'status' })).code).toBe(5);
  await main(page).getByRole('button', { name: 'Quitar' }).click();
  await expect(sheet(page).getByText('Si pegaste las líneas en ChatGPT, bórralas allí.')).toBeVisible();
  await sheet(page).getByRole('button', { name: 'Cancelar' }).click();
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

test('la terminal avisa antes de lo que no va a tocar', async ({ page }) => {
  const desktop = await asDesktop(page);
  desktop.terminal = { state: 'taken', kept: ['/home/ana/.claude/skills/cuadra/SKILL.md'] };
  await go(page, '/conexiones');
  await main(page).getByRole('button', { name: 'Conectar la terminal' }).click();
  await expect(sheet(page).getByText('Ya hay otro comando «cuadra»')).toBeVisible();
  await expect(sheet(page).getByText('Ya tienes una nota «cuadra» para agentes')).toBeVisible();
  await expect(sheet(page).getByText('~/.claude/skills/cuadra/SKILL.md')).toBeVisible();
});

test('en el navegador no está', async ({ page, colmado }) => {
  await go(page, `/e/${colmado}/ajustes`);
  await expect(page.getByRole('heading', { level: 1, name: 'Ajustes' })).toBeVisible();
  await expect(page.getByRole('link', { name: /Respaldo/ }).first()).toBeVisible();
  await expect(page.getByRole('link', { name: /Conexiones con otras IA/ })).toHaveCount(0);
  await go(page, '/conexiones');
  await expect(page).toHaveURL(/ajustes/);
});
