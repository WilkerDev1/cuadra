#!/usr/bin/env node
// Medidor de rendimiento (docs/RENDIMIENTO.md). Genera un libro ficticio grande y mide:
//   nucleo     servicios del núcleo sobre el SQLite de Node
//   arranque   compilación de producción: de abrir la dirección a ver el saldo, con CPU y red limitadas
//   navegador  los mismos servicios en Chromium con el worker WASM y OPFS reales
//
//   pnpm bench                        todo
//   pnpm bench --solo arranque        una parte (repetible)
//   pnpm bench --json salida.json     además, guarda las cifras
//   pnpm bench --contra base.json     compara con una medición guardada
//   --filas 100000   --filas-respaldo 20000   --sin-respaldo   --sin-compilar (usa dist/ tal cual)
//   --asistente      solo ensayar, guardar y deshacer lo de un asistente (lo demás no se mide)
import { chromium } from '@playwright/test';
import { createReadStream, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { cpus } from 'node:os';
import { extname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { gzipSync } from 'node:zlib';
import { build } from 'vite';
import { findChromium } from './shot.mjs';

const args = process.argv.slice(2);
const one = (name, fallback) => (args.includes(`--${name}`) ? args[args.indexOf(`--${name}`) + 1] : fallback);
const has = (name) => args.includes(`--${name}`);
const only = args.flatMap((a, i) => (a === '--solo' ? [args[i + 1]] : []));
const wants = (part) => only.length === 0 || only.includes(part);

const COUNT = Number(one('filas', '100000'));
/** El respaldo y la restauración se miden con un libro menor: son lo más lento y no cabrían en un minuto. */
const BACKUP_COUNT = has('sin-respaldo') || has('asistente') ? 0 : Number(one('filas-respaldo', '20000'));
const IMPORT_ROWS = 5_000;
const CPU_RATE = 4;
/** Red móvil lenta: 1,6 Mbit/s de bajada y 150 ms de ida y vuelta. */
const NET = { bytesPerSecond: (1.6 * 1024 * 1024) / 8, rttMs: 150 };
const REPS = { cold: 3, warm: 3 };

const root = resolve(import.meta.dirname, '..');
const work = join(root, 'node_modules', '.cache', 'cuadra-bench', String(process.pid));
const t0 = performance.now();
const say = (text) => console.log(`[${((performance.now() - t0) / 1000).toFixed(1).padStart(5)} s] ${text}`);
const median = (xs) => [...xs].sort((a, b) => a - b)[Math.floor(xs.length / 2)];

// ── Compilaciones ────────────────────────────────────────────────────────────────────

const quiet = { configFile: false, logLevel: 'error', root };

async function buildNodePart() {
  await build({ ...quiet, build: { ssr: 'scripts/bench/node.ts', outDir: join(work, 'node'), emptyOutDir: true, target: 'node22' } });
  const file = readdirSync(join(work, 'node')).find((f) => /^node\.m?js$/.test(f));
  return import(pathToFileURL(join(work, 'node', file)).href);
}

const buildPage = () =>
  build({
    ...quiet,
    root: join(root, 'scripts', 'bench'),
    base: './',
    worker: { format: 'es' },
    build: { outDir: join(work, 'page'), emptyOutDir: true, target: 'es2023', rolldownOptions: { input: join(root, 'scripts', 'bench', 'page.html') } },
  });

const buildApp = () => build({ root, logLevel: 'error' });

// ── Servidor con red limitada ────────────────────────────────────────────────────────

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.wasm': 'application/wasm', '.svg': 'image/svg+xml', '.png': 'image/png', '.ico': 'image/x-icon', '.woff2': 'font/woff2', '.webmanifest': 'application/manifest+json', '.json': 'application/json' };
const COMPRESSED = new Set(['.html', '.js', '.css', '.wasm', '.svg', '.webmanifest', '.json']);

/**
 * Sirve dist/ como un hosting estático (gzip, caché de 10 minutos) y la página de medición en /__bench/. La red se
 * limita aquí y no con las herramientas del navegador, para que alcance también al worker y al service worker.
 */
function startServer(dist) {
  const state = { limited: false, bytes: 0, requests: 0, free: 0, log: [] };
  const cache = new Map();
  const body = (file) => {
    if (!cache.has(file)) {
      const raw = readFileSync(file);
      cache.set(file, COMPRESSED.has(extname(file)) ? { data: gzipSync(raw, { level: 6 }), gzip: true } : { data: raw, gzip: false });
    }
    return cache.get(file);
  };
  const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
  const server = createServer(async (req, res) => {
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    const bench = path.startsWith('/__bench/');
    const base = bench ? work : dist;
    const file = join(base, bench ? path.slice(9) : path === '/' ? 'index.html' : path);
    if (!file.startsWith(base) || !existsSync(file) || !statSync(file).isFile()) {
      res.writeHead(404).end();
      return;
    }
    const type = TYPES[extname(file)] ?? 'application/octet-stream';
    if (bench) {
      res.writeHead(200, { 'content-type': type, 'cache-control': 'no-store' });
      createReadStream(file).pipe(res);
      return;
    }
    const { data, gzip } = body(file);
    state.requests += 1;
    state.log.push(`${Math.round(performance.now() - t0)} ms  ${Math.round(data.length / 1024)} KB  ${path}`);
    if (state.limited) await sleep(NET.rttMs);
    res.writeHead(200, { 'content-type': type, 'content-length': data.length, 'cache-control': 'max-age=600', ...(gzip ? { 'content-encoding': 'gzip' } : {}) });
    const CHUNK = 8 * 1024;
    for (let at = 0; at < data.length; at += CHUNK) {
      const part = data.subarray(at, at + CHUNK);
      if (state.limited) {
        // Un solo tubo para todas las conexiones: cada trozo reserva su turno.
        const now = performance.now();
        state.free = Math.max(state.free, now) + (part.length / NET.bytesPerSecond) * 1000;
        await sleep(state.free - now);
      }
      state.bytes += part.length;
      if (res.destroyed) return;
      res.write(part);
    }
    res.end();
  });
  return new Promise((ok) => {
    server.listen(Number(one('puerto', process.env.CUADRA_PORT ?? 0)), '127.0.0.1', () => ok({ state, url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } }));
  });
}

// ── Navegador ────────────────────────────────────────────────────────────────────────

const launch = () =>
  chromium.launchPersistentContext(join(work, 'profile'), {
    executablePath: findChromium(),
    headless: true,
    viewport: { width: 390, height: 844 },
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
    locale: 'es-DO',
    timezoneId: 'America/Santo_Domingo',
  });

/** Memoria propia (PSS) del mayor proceso de página de este perfil, en MB. Solo en Linux. */
function rendererMemory() {
  try {
    let best = 0;
    for (const pid of readdirSync('/proc').filter((d) => /^\d+$/.test(d))) {
      try {
        const cmd = readFileSync(`/proc/${pid}/cmdline`, 'utf8');
        if (!cmd.includes('--type=renderer') || !cmd.includes(work)) continue;
        best = Math.max(best, Number(/^Pss:\s+(\d+)/m.exec(readFileSync(`/proc/${pid}/smaps_rollup`, 'utf8'))?.[1] ?? 0));
      } catch {
        // el proceso terminó mientras se leía
      }
    }
    return best === 0 ? null : Math.round(best / 1024);
  } catch {
    return null;
  }
}

/** Abre la app en una pestaña nueva con la CPU limitada y espera al primer importe del Inicio. */
async function openApp(context, server, ws) {
  const page = await context.newPage();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Emulation.setCPUThrottlingRate', { rate: CPU_RATE });
  await page.addInitScript(() => {
    const seen = () => {
      const el = document.querySelector('#main [data-amount]');
      if (el === null || !/\d/.test(el.textContent ?? '')) return requestAnimationFrame(seen);
      globalThis.__visible = performance.now();
      return undefined;
    };
    requestAnimationFrame(seen);
  });
  const bytes = server.state.bytes;
  const requests = server.state.requests;
  await page.goto(`${server.url}/#/e/${ws}`, { waitUntil: 'commit' });
  const ms = await page.waitForFunction(() => globalThis.__visible, null, { timeout: 90_000, polling: 50 }).then((h) => h.jsonValue());
  const result = { ms, bytes: server.state.bytes - bytes, requests: server.state.requests - requests };
  return { page, cdp, result };
}

async function measureStartup(context, server, ws) {
  const cold = [];
  const warm = [];
  let memory = null;
  server.state.limited = true;
  for (let i = 0; i < REPS.cold; i++) {
    const blank = await context.newPage();
    const cdp = await context.newCDPSession(blank);
    await cdp.send('Network.clearBrowserCache');
    await cdp.send('Storage.clearDataForOrigin', { origin: server.url, storageTypes: 'service_workers,cache_storage' });
    await blank.close();
    const { page, result } = await openApp(context, server, ws);
    cold.push(result);
    if (has('ver') && i === 0) console.log(server.state.log.slice(-result.requests).join('\n'));
    await page.close();
  }
  // En caliente: con el service worker ya instalado (la descarga de la instalación no se limita).
  server.state.limited = false;
  const install = await openApp(context, server, ws);
  await install.page.evaluate(() => navigator.serviceWorker.ready.then(() => undefined));
  await install.page.waitForTimeout(300);
  await install.page.close();
  server.state.limited = true;
  for (let i = 0; i < REPS.warm; i++) {
    const { page, cdp, result } = await openApp(context, server, ws);
    warm.push(result);
    if (i === REPS.warm - 1) {
      await cdp.send('Emulation.setCPUThrottlingRate', { rate: 1 });
      await page.waitForTimeout(500);
      memory = rendererMemory();
    }
    await page.close();
  }
  server.state.limited = false;
  const mid = (xs, key) => median(xs.map((x) => x[key]));
  return {
    'Arranque en frío hasta ver el saldo (s)': round(mid(cold, 'ms') / 1000, 2),
    'Arranque en caliente hasta ver el saldo (s)': round(mid(warm, 'ms') / 1000, 2),
    'Descargado hasta ver el saldo (KB, gzip)': Math.round(mid(cold, 'bytes') / 1024),
    'Peticiones hasta ver el saldo': mid(cold, 'requests'),
    ...(memory === null ? {} : { 'Memoria de la pestaña en Inicio (MB)': memory }),
  };
}

const round = (n, digits) => Number(n.toFixed(digits));

/** Lo que pesa la compilación: primera pantalla según index.html y precache del service worker. */
function measureBuild(dist) {
  const html = readFileSync(join(dist, 'index.html'), 'utf8');
  const linked = [...html.matchAll(/(?:src|href)="\.\/(assets\/[^"]+)"/g)].map((m) => m[1]);
  const gz = (f) => gzipSync(readFileSync(join(dist, f))).length;
  const sum = (ext) => Math.round(linked.filter((f) => f.endsWith(ext)).reduce((s, f) => s + gz(f), 0) / 1024);
  const sw = readFileSync(join(dist, 'sw.js'), 'utf8');
  const precached = [...new Set([...sw.matchAll(/url:\s*"([^"]+)"/g)].map((m) => m[1]))].filter((f) => existsSync(join(dist, f)));
  return {
    'JS enlazado en index.html (KB, gzip)': sum('.js'),
    'CSS enlazado en index.html (KB, gzip)': sum('.css'),
    'Archivos que guarda el service worker': precached.length,
    'Peso que guarda el service worker (KB)': Math.round(precached.reduce((s, f) => s + statSync(join(dist, f)).size, 0) / 1024),
  };
}

// ── Principal ────────────────────────────────────────────────────────────────────────

const result = { filas: COUNT, equipo: { nucleos: cpus().length }, nucleo: {}, navegador: {}, arranque: {}, compilacion: {} };
const table = (ops) => Object.fromEntries(ops.map((o) => [o.name, { ms: o.ms, ...(o.cpu === undefined ? {} : { cpu: o.cpu }), ...(o.parado === undefined ? {} : { parado: o.parado }), viajes: o.trips }]));
let server = null;
let context = null;
try {
  mkdirSync(work, { recursive: true });
  const browser = wants('arranque') || wants('navegador');
  const [node] = await Promise.all([buildNodePart(), browser ? buildPage() : null, browser && !has('sin-compilar') ? buildApp() : null]);
  say('compilado');
  const file = join(work, 'libro.sqlite3');
  const { bytes, book } = await node.createBook(COUNT);
  writeFileSync(file, bytes);
  say(`libro de ${COUNT} movimientos (${Math.round(bytes.length / 1048576)} MB)`);
  const small = BACKUP_COUNT > 0 && (wants('navegador') || wants('nucleo')) ? await node.createBook(BACKUP_COUNT) : null;
  const smallFile = join(work, 'respaldo.sqlite3');
  if (small !== null) writeFileSync(smallFile, small.bytes);
  const opts = { importRows: IMPORT_ROWS, ...(has('asistente') ? { assistantOnly: true } : {}) };
  const parts = [[book, opts, ''], ...(small === null ? [] : [[small.book, { ...opts, backupOnly: true }, ` (${BACKUP_COUNT} movimientos)`]])];
  const merge = (tables) => Object.assign({}, ...tables.map(([suffix, t]) => Object.fromEntries(Object.entries(t).map(([k, v]) => [k + suffix, v]))));

  if (browser) {
    const dist = join(root, 'dist');
    server = await startServer(dist);
    context = await launch();
    const page = context.pages()[0] ?? (await context.newPage());
    if (has('ver')) page.on('console', (m) => say(m.text()));
    const openBench = async () => {
      await page.goto(`${server.url}/__bench/page/page.html`);
      await page.waitForFunction(() => globalThis.bench !== undefined);
    };
    await openBench();
    await page.evaluate(() => globalThis.bench.seed('/__bench/libro.sqlite3'));
    say('libro copiado al navegador');
    if (wants('arranque')) {
      await page.goto('about:blank');
      result.compilacion = measureBuild(dist);
      result.arranque = await measureStartup(context, server, book.ws);
      say('arranque medido');
    }
    if (wants('navegador')) {
      const done = [];
      for (const [b, o, suffix] of parts) {
        await openBench();
        if (o.backupOnly === true) {
          await page.evaluate(() => globalThis.bench.seed('/__bench/respaldo.sqlite3'));
          await openBench();
        }
        const { kind, ops } = await page.evaluate(([x, y]) => globalThis.bench.run(x, y), [b, o]);
        if (kind !== 'wasm-opfs') throw new Error(`se esperaba OPFS y se usó ${kind}`);
        done.push([suffix, table(ops)]);
      }
      result.navegador = merge(done);
      say('navegador medido');
    }
    await context.close();
    context = null;
  }
  if (wants('nucleo')) {
    const done = [];
    for (const [b, o, suffix] of parts) done.push([suffix, table(await node.runNode(o.backupOnly === true ? smallFile : file, b, o))]);
    result.nucleo = merge(done);
    say('núcleo medido');
  }

  const base = one('contra', null) === null ? null : JSON.parse(readFileSync(one('contra'), 'utf8'));
  const show = (title, values, before) => {
    if (Object.keys(values).length === 0) return;
    console.log(`\n${title}`);
    console.table(
      Object.fromEntries(
        Object.entries(values).map(([k, v]) => {
          const flat = typeof v === 'object' ? v : { valor: v };
          const old = before?.[k];
          return [k, { ...(old === undefined ? {} : { antes: typeof old === 'object' ? (old.cpu ?? old.ms) : old }), ...flat }];
        }),
      ),
    );
  };
  show('Compilación', result.compilacion, base?.compilacion);
  show(`Arranque (CPU ÷${CPU_RATE}, 1,6 Mbit/s, 150 ms)`, result.arranque, base?.arranque);
  show('Navegador (WASM + OPFS)', result.navegador, base?.navegador);
  show('Núcleo (SQLite de Node)', result.nucleo, base?.nucleo);
  if (one('json', null) !== null) writeFileSync(one('json'), `${JSON.stringify(result, null, 2)}\n`);
  say('fin');
} finally {
  await context?.close();
  server?.close();
  rmSync(work, { recursive: true, force: true });
}
