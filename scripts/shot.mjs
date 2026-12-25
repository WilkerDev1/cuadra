#!/usr/bin/env node
// Captura de pantalla de la app en desarrollo, con los datos de ejemplo cargados.
//
//   node scripts/shot.mjs --profile mio --path '/e/@colmado' --size 1440x900 --scheme dark --out docs/screens/x.png
//
// --profile  nombre del perfil de navegador para conservar la base entre corridas. Sin él, el perfil es
//            temporal y se borra al cerrar (cada perfil con datos de ejemplo pesa cientos de MB en /tmp)
// --path     ruta hash. `@colmado`, `@despacho`, `@personal`, `@iglesia` se sustituyen por el id del espacio de ejemplo
// --size     ANCHOxALTO (390x844 activa modo táctil)          --scheme  light | dark
// --full     página completa                                   --wait    ms extra antes de capturar
// --click    selector a pulsar antes de capturar (repetible)   --eval    JS a ejecutar en la página (repetible)
// --fill     'selector >> texto' que se escribe en un campo (repetible). --eval, --click y --fill van en el orden dado
// --reduced  con movimiento reducido
// --frames   instantes en ms de lo que anima el último paso (`0,120,350,700`): una sola imagen con todos en fila,
//            tomados a cámara lenta. --crop selector recorta cada uno
// --no-seed  no cargar datos de ejemplo                         --base    URL (por defecto http://localhost:5199)
// --reset    borra el perfil antes de empezar
import { chromium } from '@playwright/test';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

const args = process.argv.slice(2);
const one = (name, fallback) => {
  const i = args.indexOf(`--${name}`);
  return i >= 0 ? args[i + 1] : fallback;
};
const has = (name) => args.includes(`--${name}`);

export function findChromium() {
  if (process.env.CHROMIUM_PATH) return process.env.CHROMIUM_PATH;
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (existsSync(cache)) {
    const builds = readdirSync(cache).filter((d) => /^chromium-\d+$/.test(d)).sort().reverse();
    for (const b of builds) {
      for (const sub of ['chrome-linux64', 'chrome-linux']) {
        const p = join(cache, b, sub, 'chrome');
        if (existsSync(p)) return p;
      }
    }
  }
  return undefined; // deja que Playwright busque el suyo
}

const PROFILE_NAMES = { colmado: 'Colmado', despacho: 'Estudio', personal: 'Mis finanzas', iglesia: 'Iglesia' };

/** Abre la app con un perfil persistente y carga los datos de ejemplo si la base está vacía. */
export async function openApp({ profile, size = '1440x900', scheme = 'light', base = 'http://localhost:5199', seed = true, reset = false, reduced = false } = {}) {
  const [width, height] = size.split('x').map(Number);
  const root = join(tmpdir(), 'cuadra-shots');
  mkdirSync(root, { recursive: true });
  const ephemeral = !profile;
  // Los temporales de una corrida cortada: la carpeta temporal suele estar en memoria.
  for (const name of readdirSync(root)) if (name.startsWith('tmp-') && Date.now() - statSync(join(root, name)).mtimeMs > 6 * 3_600_000) rmSync(join(root, name), { recursive: true, force: true });
  const dir = ephemeral ? mkdtempSync(join(root, 'tmp-')) : join(root, profile);
  if (reset) rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  const mobile = width < 600;
  const context = await chromium.launchPersistentContext(dir, {
    executablePath: findChromium(),
    headless: true,
    viewport: { width, height },
    colorScheme: scheme,
    reducedMotion: reduced ? 'reduce' : 'no-preference',
    deviceScaleFactor: mobile ? 2 : 1,
    hasTouch: mobile,
    isMobile: mobile,
    locale: 'es-DO',
    timezoneId: 'America/Santo_Domingo',
  });
  const page = context.pages()[0] ?? (await context.newPage());
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(`${base}/#/`);
  await page.waitForFunction(() => globalThis.__cuadra !== undefined, null, { timeout: 60_000 });
  let spaces = await page.evaluate(() => globalThis.__cuadra.workspaces.list());
  if (seed && spaces.length === 0) {
    await page.evaluate(() => globalThis.__cuadra.demo.seedAll({}), null);
    spaces = await page.evaluate(() => globalThis.__cuadra.workspaces.list());
  }
  const ids = {};
  for (const [key, prefix] of Object.entries(PROFILE_NAMES)) {
    const ws = spaces.find((s) => s.name.startsWith(prefix));
    if (ws) ids[key] = ws.id;
  }
  const go = async (path) => {
    const resolved = path.replace(/@(\w+)/g, (m, k) => ids[k] ?? m);
    await page.goto(`${base}/#${resolved.startsWith('/') ? resolved : `/${resolved}`}`);
    await page.waitForLoadState('networkidle').catch(() => {});
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(500);
  };
  /** Cierra el navegador y, si el perfil era temporal, lo borra. */
  const close = async () => {
    await context.close();
    if (ephemeral) rmSync(dir, { recursive: true, force: true });
  };
  return { context, page, ids, errors, go, close };
}

/** Los pasos de la línea de órdenes, en el orden en que se escribieron. */
function steps() {
  const actions = {
    eval: (js) => (page) => page.evaluate(js),
    click: (sel) => (page) => page.click(sel),
    fill: (arg) => (page) => {
      const cut = arg.lastIndexOf(' >> ');
      return page.fill(arg.slice(0, cut), arg.slice(cut + 4));
    },
  };
  return args.flatMap((a, i) => (Object.hasOwn(actions, a.replace(/^--/, '')) && a.startsWith('--') ? [actions[a.slice(2)](args[i + 1])] : []));
}

/** Doce veces más despacio: una captura tarda y a velocidad normal la animación ya habría pasado. */
const SLOW = 12;

/** Hace `last` a cámara lenta y junta en una sola imagen cómo se veía en cada instante. */
async function filmstrip(app, last, times, crop, out) {
  const { page, context } = app;
  const cdp = await context.newCDPSession(page);
  await cdp.send('Animation.enable');
  await cdp.send('Animation.setPlaybackRate', { playbackRate: 1 / SLOW });
  // Lo que se quita con un temporizador (una cifra que rueda, un aviso) también va despacio.
  await page.evaluate((slow) => {
    const real = window.setTimeout.bind(window);
    window.setTimeout = (fn, ms = 0, ...rest) => real(fn, ms * slow, ...rest);
  }, SLOW);
  const from = Date.now();
  await last(page);
  const shots = [];
  for (const ms of times) {
    const rest = ms * SLOW - (Date.now() - from);
    if (rest > 0) await page.waitForTimeout(rest);
    const at = Math.round((Date.now() - from) / SLOW);
    const target = crop === undefined ? page : page.locator(crop).first();
    const image = await target.screenshot({ animations: 'allow' }).catch(() => page.screenshot({ animations: 'allow' }));
    shots.push({ at, src: `data:image/png;base64,${image.toString('base64')}` });
  }
  const sheet = await context.newPage();
  await sheet.setViewportSize({ width: 1600, height: 900 });
  await sheet.setContent(
    `<style>body{margin:0;padding:12px;background:#888;font:14px system-ui;display:inline-flex;flex-wrap:wrap;gap:12px;max-width:1576px}figure{margin:0}img{display:block;max-width:${Math.max(240, Math.floor(1576 / shots.length) - 12)}px}figcaption{padding:2px 0}</style>` +
      shots.map((s) => `<figure><figcaption>${s.at} ms</figcaption><img src="${s.src}"></figure>`).join(''),
  );
  await sheet.locator('body').screenshot({ path: out });
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const out = one('out', 'shot.png');
  const app = await openApp({
    profile: one('profile', undefined),
    size: one('size', '1440x900'),
    scheme: one('scheme', 'light'),
    base: one('base', 'http://localhost:5199'),
    seed: !has('no-seed'),
    reset: has('reset'),
    reduced: has('reduced'),
  });
  try {
    await app.go(one('path', '/'));
    const frames = one('frames', undefined);
    const todo = steps();
    const last = frames === undefined ? undefined : todo.pop();
    for (const step of todo) await step(app.page);
    const wait = Number(one('wait', '0'));
    if (wait > 0) await app.page.waitForTimeout(wait);
    mkdirSync(dirname(out), { recursive: true });
    if (last === undefined) await app.page.screenshot({ path: out, fullPage: has('full') });
    else await filmstrip(app, last, frames.split(',').map(Number), one('crop', undefined), out);
    console.log(`captura: ${out}`);
    console.log(`espacios: ${JSON.stringify(app.ids)}`);
    if (app.errors.length > 0) console.log(`errores de consola (${app.errors.length}):\n${app.errors.slice(0, 15).join('\n')}`);
  } finally {
    await app.close();
  }
}
