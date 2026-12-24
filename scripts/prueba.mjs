#!/usr/bin/env node
// `pnpm prueba`: comprueba solo lo que toca un cambio, para usarlo mientras se trabaja. La batería completa la corre el CI
// de cada PR.
//
//   pnpm prueba                  desde la última vez que pasó aquí; si nunca pasó, desde la rama de la que sale esta
//   pnpm prueba --ver            dice qué correría, sin correrlo
//   pnpm prueba --desde REF      desde ese commit o rama
//   pnpm prueba --ambos          los recorridos, en teléfono y en escritorio (sin esto, los dos solo si cambió un estilo)
//   pnpm prueba --sin-navegador  tipos y unitarias
//
// Tipos: siempre. Unitarias: las que importan algo de lo que cambió. Recorridos (e2e/): los que pasan por una pantalla que
// usa algo de lo que cambió; si es algo que usan casi todas, uno por zona.
import { execFileSync, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { availableParallelism, loadavg } from 'node:os';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CACHE = join(ROOT, 'node_modules/.cache/prueba');
const BASE = ['origin/feat/cuadra-0.2', 'origin/main', 'main'];
/** Con más pantallas afectadas que esto, lo que cambió es de todas: una muestra. */
const SHARED = 0.4;
/** Más recorridos que estos ya son cosa del CI. */
const MOST = 24;
/** Lo que cambia la compilación o el arranque sin que nadie lo importe, y lo que comparten los recorridos. */
const EVERYWHERE = /^(index\.html|vite\.config\.ts|package\.json|pnpm-lock\.yaml|public\/|src\/i18n\/|src\/main\.tsx|e2e\/(?!.*\.spec\.ts$)|playwright\.config\.ts)/;
/** Leen el código entero, no lo importan: van siempre. */
const WATCHERS = ['src/test/architecture.test.ts', 'src/test/convergence.test.ts'];

const read = (file) => readFileSync(join(ROOT, file), 'utf8');
const sha = (text) => createHash('sha1').update(text).digest('hex');
const git = (...args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['ignore', 'pipe', 'ignore'] });

function walk(dir, out = []) {
  if (!existsSync(join(ROOT, dir))) return out;
  for (const e of readdirSync(join(ROOT, dir), { withFileTypes: true })) {
    if (e.isDirectory()) walk(`${dir}/${e.name}`, out);
    else out.push(`${dir}/${e.name}`);
  }
  return out;
}

// ── Qué pantalla usa cada archivo ────────────────────────────────────────────────────

/** `file` → los archivos del repositorio que importa. Lo que un índice de zona carga al abrir una pantalla no cuenta. */
export function importsOf(file, text, known) {
  const index = /^src\/features\/[^/]+\/index\.ts$/.test(file);
  const out = new Set();
  for (const m of text.matchAll(/(?:from\s*|import\s*(\(\s*)?|@import\s*)['"](\.{1,2}\/[^'"?]*)/g)) {
    if (index && m[1] !== undefined) continue;
    const to = join(dirname(file), m[2]).split(sep).join('/');
    const hit = [to, `${to}.ts`, `${to}.tsx`, `${to}/index.ts`, `${to}/index.tsx`].find((f) => known.has(f));
    if (hit !== undefined) out.add(hit);
  }
  return out;
}

/** Cada pantalla: su ruta y su archivo, como los declara el índice de su zona. */
export function routesOf(feature, text) {
  return [...text.matchAll(/path:\s*['"]([^'"]*)['"][^\n]*?import\(\s*['"]\.\/([^'"]+)['"]\s*\)/g)].map((m) => ({ feature, path: m[1], file: `src/features/${feature}/${m[2]}.tsx` }));
}

export function readApp() {
  const files = walk('src').filter((f) => /\.(tsx?|css|json)$/.test(f) && !/\.test\.tsx?$/.test(f));
  const known = new Set(files);
  const imports = new Map(files.map((f) => [f, /\.json$/.test(f) ? new Set() : importsOf(f, read(f), known)]));
  const routes = files.flatMap((f) => { const m = /^src\/features\/([^_/][^/]*)\/index\.ts$/.exec(f); return m === null ? [] : routesOf(m[1], read(f)); }).filter((r) => known.has(r.file));
  return { imports, routes };
}

/** Las pantallas que usan, directa o indirectamente, algo de `changed`. */
export function touchedRoutes({ imports, routes }, changed) {
  const users = new Map();
  for (const [file, deps] of imports) for (const d of deps) (users.get(d) ?? users.set(d, []).get(d)).push(file);
  const seen = new Set(changed);
  const queue = [...changed];
  while (queue.length > 0) for (const u of users.get(queue.pop()) ?? []) if (!seen.has(u)) { seen.add(u); queue.push(u); }
  // La zona entera cambia si cambia cómo se declara.
  return routes.filter((r) => seen.has(r.file) || changed.includes(`src/features/${r.feature}/index.ts`));
}

const isCode = (file) => file.startsWith('src/') && !/^src\/(test|features\/_gallery)\/|\.test\.tsx?$/.test(file);

/** Lo que cambia para todas las pantallas: lo de EVERYWHERE y el código que ninguna importa, que es el de debajo (el
 * arranque, el marco, la base y sus workers). */
export const isForAll = (app, file) => EVERYWHERE.test(file) || (isCode(file) && touchedRoutes(app, [file]).length === 0);

// ── Por dónde pasa cada recorrido ────────────────────────────────────────────────────

/** Rutas escritas en un trozo de prueba: `/e/${ws}/personas/nueva?x=1` → `personas/nueva`. */
function pathsIn(text) {
  const out = new Set();
  for (const m of text.matchAll(/[`'"]((?:\/[^`'"\n]*)|\/)[`'"]/g)) {
    const path = m[1].replace(/\$\{[^}]*\}/g, ':x').split('?')[0].replace(/^\/#?\/?/, '');
    out.add(path.replace(/^e\/[^/]+\/?/, ''));
  }
  // Como se espera una dirección: `/\/personas\/fiar/`.
  for (const m of text.matchAll(/\\\/([a-z][a-z-]*(?:\\\/[a-z][a-z-]*)*)/g)) out.add(m[1].replaceAll('\\/', '/'));
  return out;
}

/** Los recorridos de un archivo: título, línea, contenido y rutas, con las ayudas del archivo que usa. A lo que
 * se llega tocando, sin que salga la dirección, el archivo lo dice en una línea: `// Pasa por: conciliaciones/x`. */
export function testsIn(file, text) {
  const said = [...text.matchAll(/^\/\/ Pasa por: (.+)$/gm)].flatMap((m) => m[1].split(',').map((p) => p.trim()));
  // El archivo, por trozos: cada declaración empieza al margen y llega hasta la siguiente.
  const cuts = [...text.matchAll(/^(?=(?:export |async |function |const |let |type |interface |import |test[.(]|\/\*\*|\/\/))/gm)].map((m) => m.index);
  const parts = cuts.map((at, i) => ({ at, text: text.slice(at, cuts[i + 1]) }));
  const helpers = parts.flatMap((p) => { const m = /^(?:export )?(?:(?:async )?function|const|let) (\w+)/.exec(p.text); return m === null ? [] : [{ name: m[1], text: p.text }]; });
  // Lo que se prepara para todos: `test.beforeEach`, `test.use`…
  const shared = parts.filter((p) => /^test\./.test(p.text)).map((p) => p.text);
  return parts.flatMap((p) => {
    const title = /^test\(\s*(['"`])((?:\\.|(?!\1).)*)\1/.exec(p.text)?.[2];
    if (title === undefined) return [];
    // Con las ayudas que usa y las que usan ellas: si cambia una, el recorrido es otro.
    const used = [p.text, ...shared];
    for (let i = 0; i < used.length; i++) for (const h of helpers) if (!used.includes(h.text) && new RegExp(`\\b${h.name}\\b`).test(used[i])) used.push(h.text);
    return [{ file, title, line: text.slice(0, p.at).split('\n').length, hash: sha(used.join('\n')), paths: new Set([...pathsIn(used.join('\n')), ...said]) }];
  });
}

const matches = (route, path) => {
  const a = route.split('/');
  const b = path.split('/');
  return a.length === b.length && a.every((s, i) => s === b[i] || b[i] === ':x' || s.startsWith(':'));
};

const visits = (x, path) => [...x.paths].some((p) => matches(path, p));

/** Los recorridos que pasan por una pantalla. Si a esa se llega tocando y ninguno la nombra, los de la que cuelga. */
function through(tests, route) {
  for (let path = route.path; path !== ''; path = path.split('/').slice(0, -1).join('/')) {
    const found = tests.filter((x) => visits(x, path));
    if (found.length > 0) return found;
  }
  return route.path === '' ? tests.filter((x) => visits(x, '')) : [];
}

/** Los recorridos que tocan: los que cambiaron y los que pasan por esas pantallas. `left`: cuántos se dejan al CI. `bare`:
 * las pantallas por las que no pasa ninguno. */
export function pick({ tests, routes, touched, editedTests = new Set(), everywhere = false }) {
  const chosen = new Set(tests.filter((x) => editedTests.has(`${x.file}#${x.title}`)));
  const reached = (everywhere ? routes : touched).map((route) => ({ route, by: through(tests, route) }));
  const bare = reached.filter((r) => r.by.length === 0).map((r) => r.route);
  const shared = everywhere || touched.length > routes.length * SHARED;
  if (shared) {
    // Uno por zona, el más corto de los que pasan por ella.
    for (const zone of new Set(reached.map((r) => r.route.feature))) {
      const mine = reached.filter((r) => r.route.feature === zone).flatMap((r) => r.by);
      if (mine.length > 0 && !mine.some((x) => chosen.has(x))) chosen.add(mine.toSorted((a, b) => a.paths.size - b.paths.size)[0]);
    }
    return { chosen: [...chosen], shared, left: 0, bare };
  }
  const all = new Set(reached.flatMap((r) => r.by));
  // Primero uno de cada pantalla; luego, los demás hasta el tope.
  for (const x of [...reached.flatMap((r) => (r.by.some((x) => chosen.has(x)) ? [] : r.by.slice(0, 1))), ...all]) if (chosen.size < MOST) chosen.add(x);
  return { chosen: [...chosen], shared, left: [...all].filter((x) => !chosen.has(x)).length, bare };
}

// ── Qué cambió ───────────────────────────────────────────────────────────────────────

const MATTERS = /^(src|e2e|public|scripts)\/|^(index\.html|vite\.config\.ts|vitest\.config\.ts|playwright\.config\.ts|tsconfig[^/]*\.json|package\.json|pnpm-lock\.yaml)$/;
const listed = () => git('ls-files', '-co', '--exclude-standard').split('\n').filter((f) => MATTERS.test(f) && existsSync(join(ROOT, f)));

function snapshot() {
  const files = Object.fromEntries(listed().map((f) => [f, sha(readFileSync(join(ROOT, f)))]));
  const tests = Object.fromEntries(allTests().map((x) => [`${x.file}#${x.title}`, x.hash]));
  return { files, tests };
}
const allTests = () => walk('e2e').filter((f) => f.endsWith('.spec.ts')).flatMap((f) => testsIn(f, read(f)));

/** Cómo estaba todo la última vez que pasó aquí o, si no, en `ref`. */
function before(ref) {
  const saved = join(CACHE, 'paso.json');
  if (ref === undefined && existsSync(saved)) return { ...JSON.parse(readFileSync(saved, 'utf8')), said: 'la última vez que pasó' };
  const from = ref ?? BASE.find((b) => { try { git('rev-parse', '--verify', '-q', b); return true; } catch { return false; } });
  if (from === undefined) return { files: {}, tests: {}, said: 'el principio' };
  const at = git('merge-base', 'HEAD', from).trim();
  const changed = new Set([...git('diff', '--name-only', at).split('\n'), ...git('ls-files', '-o', '--exclude-standard').split('\n')]);
  // Lo que no cambió desde ese commit está como ahora.
  const files = Object.fromEntries(listed().filter((f) => !changed.has(f)).map((f) => [f, sha(readFileSync(join(ROOT, f)))]));
  const tests = {};
  for (const f of git('ls-tree', '-r', '--name-only', at, 'e2e').split('\n')) {
    if (f.endsWith('.spec.ts')) for (const x of testsIn(f, git('show', `${at}:${f}`))) tests[`${x.file}#${x.title}`] = x.hash;
  }
  return { files, tests, said: `${from} (${at.slice(0, 8)})` };
}

// ── Correr ───────────────────────────────────────────────────────────────────────────

/** Se llaman con Node, no por `node_modules/.bin`: en Windows eso pide una consola. */
const TOOLS = { tsc: 'typescript/bin/tsc', vitest: 'vitest/vitest.mjs', vite: 'vite/bin/vite.js', playwright: '@playwright/test/cli.js' };
const tool = (name) => join(ROOT, 'node_modules', TOOLS[name]);

/** Corre una herramienta y, si falla, enseña lo que dijo. */
function step(name, command, args, env = {}) {
  const t = performance.now();
  return new Promise((done) => {
    const child = spawn(process.execPath, [tool(command), ...args], { cwd: ROOT, env: { ...process.env, ...env } });
    let said = '';
    child.stdout.on('data', (d) => { said += d; });
    child.stderr.on('data', (d) => { said += d; });
    child.on('close', (code) => {
      const s = `${((performance.now() - t) / 1000).toFixed(0)} s`;
      const sum = said.match(/^\s*(?:Tests\s+.*|\d+ (?:passed|failed|flaky|skipped).*)$/gm)?.map((l) => l.trim()).join(', ');
      console.log(`${code === 0 ? '✓' : '✗'} ${name} · ${s}${sum === undefined ? '' : ` · ${sum}`}`);
      if (code !== 0) console.log(said.trimEnd().split('\n').slice(-120).join('\n'));
      done(code === 0);
    });
  });
}

const freePort = () => new Promise((done) => { const s = createServer(); s.listen(0, '127.0.0.1', () => { const { port } = s.address(); s.close(() => done(port)); }); });

async function main() {
  const args = process.argv.slice(2);
  const has = (name) => args.includes(`--${name}`);
  const from = has('desde') ? args[args.indexOf('--desde') + 1] : undefined;
  const t = performance.now();
  const was = before(from);
  const now = snapshot();
  const changed = [...new Set([...Object.keys(now.files), ...Object.keys(was.files)])].filter((f) => now.files[f] !== was.files[f]);
  if (changed.length === 0) return console.log(`Nada cambió desde ${was.said}.`);

  const app = readApp();
  const touched = touchedRoutes(app, changed.filter(isCode));
  const { chosen, shared, left, bare } = pick({
    tests: allTests(),
    routes: app.routes,
    touched,
    editedTests: new Set(Object.keys(now.tests).filter((k) => now.tests[k] !== was.tests[k])),
    everywhere: changed.some((f) => isForAll(app, f)),
  });
  const both = has('ambos') || changed.some((f) => f.endsWith('.css'));
  const units = [...changed.filter((f) => /^(src|scripts)\//.test(f) && !f.endsWith('.css') && existsSync(join(ROOT, f))), ...WATCHERS];

  console.log(`${changed.length} ${changed.length === 1 ? 'archivo cambió' : 'archivos cambiaron'} desde ${was.said}.`);
  if (chosen.length > 0) console.log(`Recorridos: ${chosen.length}${shared ? ', uno por zona: lo que cambió lo usan casi todas' : ''}, ${both ? 'en teléfono y escritorio' : 'en teléfono'}${left > 0 ? `; otros ${left} que pasan por ahí quedan para el CI` : ''}.`);
  if (bare.length > 0) console.log(`Sin recorrido, míralas tú: ${bare.map((r) => r.path).join(', ')}.`);
  if (has('ver')) {
    for (const x of chosen) console.log(`  ${x.file}:${x.line}  ${x.title}`);
    return;
  }
  mkdirSync(CACHE, { recursive: true });
  const busy = loadavg()[0] > availableParallelism();
  const web = chosen.length > 0 && !has('sin-navegador');
  // Se compila solo si cambió algo de lo que entra en la app.
  const built = sha(Object.entries(now.files).filter(([f]) => /^(src|public)\/|^(index\.html|vite\.config\.ts|package\.json|pnpm-lock\.yaml)$/.test(f) && !/\.test\.tsx?$/.test(f)).join('\n'));
  const mark = join(CACHE, 'compilado');
  const fresh = existsSync(mark) && readFileSync(mark, 'utf8') === built && existsSync(join(ROOT, 'dist/index.html'));

  const jobs = [
    () => step('Tipos', 'tsc', ['-b']),
    () => step('Unitarias', 'vitest', ['related', '--run', '--project', 'unit', '--passWithNoTests', ...units]),
    ...(web && !fresh ? [async () => { const ok = await step('Compilar', 'vite', ['build']); if (ok) writeFileSync(mark, built); return ok; }] : []),
  ];
  let ok = true;
  // Con la máquina cargada, de uno en uno: a la vez tardan más y fallan por tiempo.
  if (busy) for (const job of jobs) ok = (await job()) && ok;
  else ok = (await Promise.all(jobs.map((job) => job()))).every(Boolean);

  if (ok && web) {
    const port = process.env.CUADRA_PORT ?? String(await freePort());
    const server = spawn(process.execPath, [tool('vite'), 'preview', '--port', port, '--strictPort', '--host', '127.0.0.1'], { cwd: ROOT, stdio: 'ignore' });
    try {
      for (let i = 0; i < 100 && !(await fetch(`http://127.0.0.1:${port}/`).then((r) => r.ok, () => false)); i++) await new Promise((r) => setTimeout(r, 100));
      ok = await step('Recorridos', 'playwright', ['test', ...chosen.map((x) => `${x.file}:${x.line}`), ...(both ? [] : ['--project=movil']), `--workers=${busy ? 2 : 4}`, `--output=${relative(ROOT, join(CACHE, 'recorridos'))}`], { CUADRA_PORT: port });
    } finally {
      server.kill();
    }
  }
  // Solo cuenta como pasado lo que se comprobó entero: ni sin navegador ni desde un commit elegido a mano.
  if (ok && from === undefined && (web || chosen.length === 0)) writeFileSync(join(CACHE, 'paso.json'), JSON.stringify(now));
  console.log(`${ok ? 'Listo' : 'Hay fallos'} en ${((performance.now() - t) / 1000).toFixed(0)} s.${ok ? '' : ' Las trazas: node_modules/.cache/prueba/recorridos.'}`);
  process.exitCode = ok ? 0 : 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
