// La mudanza de la app a `/app/`, de verdad: se compila la última versión que vivía en la raíz, se instala su service
// worker y se anota en ella; después el mismo servidor, en el mismo origen y ruta, pasa a servir el sitio nuevo.
import type { BrowserContext, CDPSession, Page } from '@playwright/test';
import { exec } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { createServer, type Server } from 'node:http';
import { extname, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { expect, findChromium, test } from './fixtures';

/** Último commit publicado con la app en la raíz. Fijo: `main` pasará a tener la estructura nueva. */
const OLD_COMMIT = '93ad9242c755ebac46c37817f402508d0cbaed1c';
const WORK = resolve('.cq/mudanza');
const OLD = join(WORK, 'vieja', 'dist');
const NEW = join(WORK, 'nueva');
const PORT = Number(process.env['CUADRA_PORT'] ?? 4173) + 1;
const ORIGIN = `http://127.0.0.1:${PORT}`;
const ROOT = `${ORIGIN}/cuadra/`;
const APP = `${ROOT}app/`;

test.describe.configure({ mode: 'serial' });

/** Imita a GitHub Pages: subruta, carpeta sin barra → con barra, 404.html y diez minutos de caché. */
let published = OLD;
let server: Server;
const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.svg': 'image/svg+xml',
  '.png': 'image/png', '.ico': 'image/x-icon', '.wasm': 'application/wasm', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json',
  '.xml': 'application/xml', '.txt': 'text/plain', '.avif': 'image/avif', '.webp': 'image/webp',
};

/** Con intérprete de por medio: `pnpm` puede ser un guion de shell. */
const run = promisify(exec);
async function sh(command: string, cwd = resolve('.'), env: Record<string, string> = {}): Promise<void> {
  await run(command, { cwd, env: { ...process.env, ...env }, maxBuffer: 64 * 1024 * 1024 });
}

async function buildOld(): Promise<void> {
  if (existsSync(join(OLD, 'index.html'))) return;
  const dir = join(WORK, 'vieja');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // Un clon superficial (el de CI) no trae la historia: se pide solo ese commit.
  await sh(`git cat-file -e ${OLD_COMMIT} || git fetch --quiet --depth=1 origin ${OLD_COMMIT}`);
  await sh(`git archive --format=tar --output="${dir}.tar" ${OLD_COMMIT} && tar -xf "${dir}.tar" -C "${dir}"`);
  // Sus propias dependencias, con su propio lockfile: las de hoy pueden haber cambiado.
  await sh('pnpm install --frozen-lockfile --prefer-offline --ignore-scripts && pnpm exec vite build', dir);
}

async function buildNew(): Promise<void> {
  // En carpetas propias: `dist/` puede estar sirviendo a las demás pruebas.
  const app = join(WORK, 'app');
  const site = join(WORK, 'sitio');
  await Promise.all([
    sh(`pnpm exec vite build --outDir "${app}" --emptyOutDir`),
    sh(`pnpm --filter cuadra-site build --outDir "${site}"`, undefined, { CUADRA_SITE_URL: ROOT }),
  ]);
  await sh(`node scripts/pages/assemble.ts --app "${app}" --site "${site}" --out "${NEW}" && node scripts/pages/check.ts --out "${NEW}"`);
}

test.beforeAll(async ({}, info) => {
  test.skip(info.project.name !== 'movil', 'una vez basta: no depende del tamaño de pantalla');
  test.setTimeout(300_000);
  await Promise.all([buildOld(), buildNew()]);
  server = createServer((req, res) => {
    const url = new URL(req.url ?? '/', ORIGIN);
    const reply = (status: number, file: string): void => {
      const headers = { 'Content-Type': TYPES[extname(file)] ?? 'application/octet-stream', 'Cache-Control': 'max-age=600' };
      res.writeHead(status, headers).end(readFileSync(file));
    };
    const file = join(published, decodeURIComponent(url.pathname.replace(/^\/cuadra\//, '')));
    if (!url.pathname.startsWith('/cuadra/') || !file.startsWith(published)) return void res.writeHead(404, { 'Content-Type': 'text/html' }).end('<!doctype html>');
    if (existsSync(file) && statSync(file).isFile()) return reply(200, file);
    if (existsSync(join(file, 'index.html'))) {
      if (!url.pathname.endsWith('/')) return void res.writeHead(301, { Location: `${url.pathname}/${url.search}` }).end();
      return reply(200, join(file, 'index.html'));
    }
    const missing = join(published, '404.html');
    return existsSync(missing) ? reply(404, missing) : void res.writeHead(404).end();
  });
  await new Promise<void>((done) => server.listen(PORT, '127.0.0.1', done));
});

test.afterAll(async () => {
  server?.closeAllConnections();
  await new Promise((done) => (server ? server.close(done) : done(undefined)));
});

test.beforeEach(() => {
  published = OLD;
});

interface Worker {
  scope: string;
  active: boolean;
  waiting: boolean;
}

const workers = (page: Page): Promise<Worker[]> =>
  page.evaluate(async () =>
    (await navigator.serviceWorker.getRegistrations())
      .map((r) => ({ scope: r.scope, active: r.active?.state === 'activated', waiting: r.waiting !== null }))
      .sort((a, b) => a.scope.length - b.scope.length),
  );
const cacheNames = (page: Page): Promise<string[]> => page.evaluate(() => caches.keys());

/** Crea un espacio en la versión vieja, anota y espera a que su service worker controle la página. */
async function useOldVersion(page: Page): Promise<string> {
  await page.goto(`${ROOT}#/bienvenida`);
  await page.getByRole('button', { name: 'Empezar' }).click();
  await page.getByRole('textbox', { name: 'Nombre del espacio' }).fill('Ferretería de prueba');
  await page.getByRole('main').getByText('Negocio pequeño').first().click();
  await page.getByRole('button', { name: 'Continuar' }).click();
  await page.getByRole('button', { name: 'Lo hago después' }).click();
  await page.waitForURL(/#\/e\/[^/]+$/);
  const ws = /#\/e\/([^/?]+)/.exec(page.url())?.[1] ?? '';
  await page.goto(`${ROOT}#/e/${ws}/nuevo?tipo=entrada`);
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  for (const key of ['siete', 'cinco', 'cero']) await form.getByRole('button', { name: key, exact: true }).click();
  await form.getByRole('textbox', { name: 'Concepto' }).fill('Venta antes de la mudanza');
  await form.getByRole('button', { name: 'Anotar entrada' }).click();
  await expect(form).toBeHidden();
  await page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await page.reload();
  await expect.poll(() => page.evaluate(() => navigator.serviceWorker.controller !== null)).toBe(true);
  await expect(page.getByText('Venta antes de la mudanza').first()).toBeVisible();
  return ws;
}

/** La app nueva, con lo que se anotó en la vieja. */
async function expectMoved(page: Page, ws: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`^${APP}(index\\.html)?#/e/${ws}`));
  await page.goto(`${APP}#/e/${ws}/movimientos`);
  await expect(page.getByRole('main').getByText('Venta antes de la mudanza').first()).toBeVisible();
}

/** La app ya funciona sin conexión por su cuenta y el relevo soltó su copia. */
async function expectSettled(page: Page): Promise<void> {
  await expect
    .poll(() => workers(page))
    .toEqual([
      { scope: ROOT, active: true, waiting: false },
      { scope: APP, active: true, waiting: false },
    ]);
  await expect.poll(async () => (await cacheNames(page)).sort()).toEqual(['cuadra-relevo-hecho', `workbox-precache-v2-${APP}`]);
}

/**
 * Cierra la pestaña y abre otra, como quien cierra la app y vuelve luego. Entre medias espera, desde una página del
 * mismo origen que ningún service worker controla, a que el navegador termine lo que tuviera pendiente (`settled`).
 */
async function reopen(context: BrowserContext, page: Page, settled?: (page: Page) => Promise<void>): Promise<Page> {
  const next = await context.newPage(); // antes de cerrar: sin ninguna pestaña el navegador se apaga
  await context.setOffline(false);
  await next.goto(`${ORIGIN}/fuera`);
  await page.close();
  if (settled) await settled(next);
  return next;
}

test('app abierta con una anotación a medias: nada la interrumpe hasta pulsar «Actualizar»', async ({ page, context }) => {
  const ws = await useOldVersion(page);
  await page.goto(`${ROOT}#/e/${ws}/nuevo?tipo=salida`);
  const form = page.getByRole('dialog', { name: 'Nuevo movimiento' });
  await form.getByRole('textbox', { name: 'Concepto' }).fill('A medio escribir');

  published = NEW;
  await page.evaluate(async () => void (await (await navigator.serviceWorker.ready).update()));
  await expect.poll(() => workers(page), { timeout: 30_000 }).toEqual([{ scope: ROOT, active: true, waiting: true }]);
  await page.waitForTimeout(1500);
  await expect(form.getByRole('textbox', { name: 'Concepto' })).toHaveValue('A medio escribir');
  expect(page.url()).toBe(`${ROOT}#/e/${ws}/nuevo?tipo=salida`);

  // Recargar no la deja atrapada ni la cambia sola; el aviso de siempre lleva a la nueva, en la misma pantalla.
  await page.goto(`${ROOT}#/e/${ws}`);
  await page.reload();
  await page.getByRole('button', { name: 'Actualizar' }).click();
  await page.waitForURL(`${APP}#/e/${ws}`);
  await expectMoved(page, ws);
  await expectSettled(page);

  await context.setOffline(true);
  await page.reload();
  await expect(page.getByRole('main').getByText('Venta antes de la mudanza').first()).toBeVisible();
  await context.setOffline(false);
});

test('cerrar y volver a abrir por un enlace viejo, también sin conexión', async ({ page, context }) => {
  const ws = await useOldVersion(page);
  published = NEW;
  // Abre la versión vieja desde su caché; el relevo se descarga por detrás y espera.
  await page.reload();
  await expect.poll(() => workers(page), { timeout: 30_000 }).toEqual([{ scope: ROOT, active: true, waiting: true }]);

  // Se cierra y la siguiente vez no hay red: la app nueva ya estaba guardada entera.
  let next = await reopen(context, page, async (idle) => {
    await expect.poll(() => workers(idle), { timeout: 60_000 }).toEqual([{ scope: ROOT, active: true, waiting: false }]);
  });
  await context.setOffline(true);
  await next.goto(`${ROOT}#/e/${ws}`);
  await expectMoved(next, ws);
  await next.reload();
  await expect(next.getByRole('main').getByText('Venta antes de la mudanza').first()).toBeVisible();

  next = await reopen(context, next);
  await next.goto(`${ROOT}#/e/${ws}`);
  await expectMoved(next, ws);
  await expectSettled(next);

  // Ya asentada, una instalación que sigue apuntando a la raíz abre la app sin conexión y conserva la ruta.
  next = await reopen(context, next);
  await context.setOffline(true);
  await next.goto(`${ROOT}#/e/${ws}/movimientos`);
  await expect(next).toHaveURL(`${APP}#/e/${ws}/movimientos`);
  await expect(next.getByRole('main').getByText('Venta antes de la mudanza').first()).toBeVisible();
  await context.setOffline(false);
});

test('quien entra directo a /app/ o a la guía con el service worker viejo no se queda en una página rota', async ({ page, context }) => {
  const ws = await useOldVersion(page);
  published = NEW;
  const next = await reopen(context, page);
  await next.goto(`${APP}#/e/${ws}`);
  await expect(next.getByRole('link', { name: 'Movimientos' }).first()).toBeVisible({ timeout: 40_000 });
  await expectMoved(next, ws);
  await expectSettled(next);
  await next.goto(`${ROOT}docs/`);
  await expect(next.getByRole('heading', { level: 1, name: 'Guía de uso' })).toBeVisible();
});

test('la guía se abre aunque responda el service worker viejo', async ({ page, context }) => {
  await useOldVersion(page);
  published = NEW;
  const next = await reopen(context, page);
  await next.goto(`${ROOT}docs/respaldo/`);
  await expect(next.getByRole('heading', { level: 1, name: 'Respaldo y contraseña' })).toBeVisible({ timeout: 40_000 });
});

test('visita nueva: la portada se queda en la portada, sin service worker, y los enlaces viejos van a la app', async ({ page }) => {
  published = NEW;
  await page.goto(ROOT);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Tu libro de caja, al día y sin enredos.');
  expect(page.url()).toBe(ROOT);
  expect(await workers(page)).toEqual([]);
  expect(await page.evaluate(() => localStorage.length + document.cookie.length)).toBe(0);

  await page.goto('about:blank');
  await page.goto(`${ROOT}#/bienvenida`); // el enlace fijado en el grupo del equipo
  await expect(page).toHaveURL(`${APP}#/bienvenida`);
  await expect(page.getByRole('button', { name: 'Empezar' })).toBeVisible();
  // Volver atrás no rebota: la portada no queda en el historial.
  await page.goBack();
  expect(page.url()).toBe('about:blank');
});

test('una instalación que abre la raíz en su propia ventana entra en la app', async ({ playwright }, info) => {
  published = NEW;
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

test('la app instalada conserva su identidad: el manifest nuevo actualiza al viejo', async ({ page, context }) => {
  const manifest = async (cdp: CDPSession) => {
    const { appId } = await cdp.send('Page.getAppId');
    const { data, errors, url } = await cdp.send('Page.getAppManifest');
    expect(errors).toEqual([]);
    const { start_url, scope } = JSON.parse(data ?? '{}') as { start_url: string; scope: string };
    return { appId, start: new URL(start_url, url).href, scope: new URL(scope, url).href };
  };
  const cdp = await context.newCDPSession(page);
  await page.goto(`${ROOT}#/bienvenida`);
  await expect(page.getByRole('button', { name: 'Empezar' })).toBeVisible();
  const before = await manifest(cdp);
  expect(before).toMatchObject({ start: ROOT, scope: ROOT });
  await page.evaluate(async () => {
    for (const r of await navigator.serviceWorker.getRegistrations()) await r.unregister();
  });
  published = NEW;
  await page.goto('about:blank');
  await page.goto(`${APP}#/bienvenida`);
  await expect(page.getByRole('button', { name: 'Empezar' })).toBeVisible();
  const after = await manifest(cdp);
  expect(after).toEqual({ appId: before.appId, start: APP, scope: APP });
});
