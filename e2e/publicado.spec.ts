// Lo que se publica, tal como lo sirve GitHub Pages: el sitio en la raíz y la app en `app/`.
import { exec } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, findChromium, test } from './fixtures';

const WORK = resolve('.cq/publicado');
const OUT = join(WORK, 'listo');
const PORT = Number(process.env['CUADRA_PORT'] ?? 4173) + 1;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROOT = `${ORIGIN}/cuadra/`;
const APP = `${ROOT}app/`;

test.describe.configure({ mode: 'serial' });

/** Imita a GitHub Pages: subruta, carpeta sin barra → con barra, 404.html y diez minutos de caché. */
let server: Server;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml', '.txt': 'text/plain', '.avif': 'image/avif', '.webp': 'image/webp',
};

/**
 * Con intérprete de por medio: `pnpm` puede ser un guion de shell. Si falla, dice qué paso era y qué contestó. Compila como al
 * publicar: Playwright pone `NODE_ENV=test`, y con eso el service worker sale distinto.
 */
const run = promisify(exec);
async function sh(step: string, command: string, cwd = resolve('.'), env: Record<string, string> = {}): Promise<void> {
  try {
    await run(command, { cwd, env: { ...process.env, NODE_ENV: 'production', ...env }, maxBuffer: 64 * 1024 * 1024 });
  } catch (err) {
    const { stdout = '', stderr = '', code, signal } = err as { stdout?: string; stderr?: string; code?: unknown; signal?: unknown };
    const output = `${stdout}\n${stderr}`.trim().split('\n').slice(-30).join('\n');
    throw new Error(`Preparar lo publicado: falló «${step}» (${String(signal ?? code)})\n$ ${command}\n${output}`);
  }
}

/** Espera a todos aunque uno falle (que no quede ninguno compilando por detrás) y cuenta todos los fallos. */
async function together(...tasks: Promise<void>[]): Promise<void> {
  const failed = (await Promise.allSettled(tasks)).filter((r) => r.status === 'rejected').map((r) => (r.reason as Error).message);
  if (failed.length > 0) throw new Error(failed.join('\n\n'));
}

async function build(): Promise<void> {
  // En carpetas propias: `dist/` puede estar sirviendo a las demás pruebas.
  const app = join(WORK, 'app');
  const site = join(WORK, 'sitio');
  await together(
    sh('compilar la app', `pnpm exec vite build --outDir "${app}" --emptyOutDir`),
    sh('compilar el sitio', `pnpm --filter cuadra-site build --outDir "${site}"`, undefined, { CUADRA_SITE_URL: ROOT }),
  );
  await sh('armar el sitio con la app', `node scripts/pages/assemble.ts --app "${app}" --site "${site}" --out "${OUT}"`);
  await sh('revisar lo que se publica', `node scripts/pages/check.ts --out "${OUT}"`);
}

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'movil', 'una vez basta: no depende del tamaño de pantalla');
  test.setTimeout(300_000);
  await build();
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', ORIGIN);
    const reply = (status: number, file: string): void => {
      const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' };
      res.writeHead(status, headers).end(readFileSync(file));
    };
    const file = join(OUT, decodeURIComponent(url.pathname.replace(/^\/cuadra\//, '')));
    if (!url.pathname.startsWith('/cuadra/') || !file.startsWith(OUT)) return void res.writeHead(404, { 'Content-Type': 'text/html' }).end('<!doctype html>');
    if (existsSync(file) && statSync(file).isFile()) return reply(200, file);
    if (existsSync(join(file, 'index.html'))) {
      if (!url.pathname.endsWith('/')) return void res.writeHead(301, { Location: `${url.pathname}/${url.search}` }).end();
      return reply(200, join(file, 'index.html'));
    }
    const missing = join(OUT, '404.html');
    return existsSync(missing) ? reply(404, missing) : void res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(PORT, '127.0.0.1', done));
});

test.afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
});

test('visita nueva: la portada se queda en la portada, sin service worker, y los enlaces viejos van a la app', async ({ page }) => {
  await page.goto(ROOT);
  await expect(page.getByRole('heading', { level: 1, name: 'Que todo cuadre.' })).toBeVisible();
  expect(page.url()).toBe(ROOT);
  expect(await page.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)).toBe(0);
  expect(await page.evaluate(() => localStorage.length + document.cookie.length)).toBe(0);

  await page.goto('about:blank');
  await page.goto(`${ROOT}#/bienvenida`); // el enlace fijado en el grupo del equipo
  await expect(page).toHaveURL(`${APP}#/bienvenida`);
  await expect(page.getByRole('heading', { level: 1, name: '¿Para qué la quieres?' })).toBeVisible();
  // Volver atrás no rebota: la portada no queda en el historial.
  await page.goBack();
  expect(page.url()).toBe('about:blank');
});

test('una instalación que abre la raíz en su propia ventana entra en la app', async ({ playwright }, info) => {
  // `--app` abre una ventana sin barra de direcciones, como la de una app instalada (display-mode: standalone). La
  // emulación móvil la anularía: fuerza display-mode: browser.
  const executablePath = findChromium();
  const installed = await playwright.chromium.launchPersistentContext(info.outputPath('perfil'), {
    ...(executablePath === undefined ? {} : { executablePath }),
    isMobile: false,
    hasTouch: false,
    args: ['--app=data:text/html,<title>Cuadra</title>'],
  });
  try {
    const window = installed.pages()[0] ?? (await installed.waitForEvent('page'));
    await window.goto(ROOT);
    await expect(window).toHaveURL(new RegExp(`^${APP}#/`));
    expect(await window.evaluate(() => matchMedia('(display-mode: standalone)').matches)).toBe(true);
  } finally {
    await installed.close();
  }
});
