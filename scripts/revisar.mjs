#!/usr/bin/env node
// `pnpm revisar`: comprueba que este equipo puede ejecutar el proyecto y dice qué hacer si algo falta.
// Sin dependencias y con sintaxis que entiende un Node viejo, porque también debe avisar de eso.
// También se puede llamar con `node scripts/revisar.mjs`, antes de tener pnpm.
import { execSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, realpathSync } from 'node:fs';
import { createRequire } from 'node:module';
import { connect } from 'node:net';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

/** `nivel`: ok, aviso (se puede seguir) o falta (hay que arreglarlo antes). */
const result = (nivel, titulo, hacer) => ({ nivel, titulo, ...(hacer ? { hacer } : {}) });

/** «v26.1.0», «12.21.0», «>=26» → [mayor, menor, parche]. */
export function parseVersion(text) {
  const m = /(\d+)(?:\.(\d+))?(?:\.(\d+))?/.exec(String(text));
  return m ? [Number(m[1]), Number(m[2] ?? 0), Number(m[3] ?? 0)] : null;
}

/** ¿`version` llega a `minimum`? Solo mayor o igual: es lo único que usa `engines` en este repositorio. */
export function atLeast(version, minimum) {
  const a = parseVersion(version);
  const b = parseVersion(minimum);
  if (!a || !b) return false;
  for (let i = 0; i < 3; i += 1) if (a[i] !== b[i]) return a[i] > b[i];
  return true;
}

export function checkNode(version, range) {
  const major = parseVersion(range)?.[0];
  if (atLeast(version, range)) return result('ok', `Node ${version}`);
  return result('falta', `Node ${version} es antiguo: hace falta ${major} o posterior`, `Instala Node ${major} desde https://nodejs.org y abre una terminal nueva.`);
}

/** `found` es la versión que responde `pnpm -v`, o null si no hay pnpm. */
export function checkPnpm(found, packageManager) {
  const wanted = String(packageManager).split('@')[1]?.split('+')[0] ?? '';
  const install = `npm install -g --allow-scripts=pnpm pnpm@${wanted}`;
  if (!found) return result('falta', 'No se encontró pnpm', `Ejecuta: ${install}`);
  if (found === wanted) return result('ok', `pnpm ${found}`);
  return result('aviso', `pnpm ${found}; el proyecto fija ${wanted}`, `pnpm suele cambiar solo a la versión fijada. Si no, ejecuta: ${install}`);
}

/** `installed(nombre)` devuelve la versión en node_modules, o null. Las versiones están fijadas: deben coincidir. */
export function checkDependencies(pkg, installed) {
  const all = { ...pkg.dependencies, ...pkg.devDependencies };
  const bad = Object.entries(all).filter(([name, version]) => installed(name) !== version);
  if (bad.length === 0) return result('ok', 'Dependencias instaladas y al día');
  const total = Object.keys(all).length;
  const titulo =
    bad.length === total
      ? 'Faltan las dependencias'
      : `Dependencias desactualizadas: ${bad.slice(0, 3).map(([name]) => name).join(', ')}${bad.length > 3 ? ` y ${bad.length - 3} más` : ''}`;
  return result('falta', titulo, 'Ejecuta: pnpm install');
}

/** ¿Hay alguien escuchando en el puerto? Se prueba por IPv4 e IPv6, porque `localhost` puede ser cualquiera. */
export async function portBusy(port) {
  const tries = ['127.0.0.1', '::1'].map(
    (host) =>
      new Promise((done) => {
        const socket = connect({ port, host });
        const end = (busy) => {
          socket.destroy();
          done(busy);
        };
        socket.setTimeout(800, () => end(false));
        socket.once('connect', () => end(true));
        socket.once('error', () => end(false));
      }),
  );
  return (await Promise.all(tries)).some(Boolean);
}

/** Puerto de las pruebas E2E: el mismo cálculo que playwright.config.ts. */
export function e2ePort(env) {
  return Number(env.CUADRA_PORT ?? 4173);
}

export function checkPort(port, busy, use, hacer) {
  return busy ? result('aviso', `El puerto ${port} (${use}) está ocupado`, hacer) : result('ok', `Puerto ${port} libre (${use})`);
}

/** Cómo ver quién ocupa un puerto en cada sistema. */
export function whoUses(port, platform) {
  return platform === 'win32' ? `netstat -ano | findstr :${port}` : `lsof -i :${port}`;
}

/**
 * Navegador de las pruebas E2E. Vale el que indique CHROMIUM_PATH, el que espera la versión instalada de Playwright
 * o, en Linux, cualquier Chromium de su caché (la misma regla que e2e/fixtures.ts).
 */
export function checkBrowser({ platform, env, expected, cached, exists }) {
  const install = `pnpm exec playwright install${platform === 'linux' ? ' --with-deps' : ''} chromium`;
  if (env.CHROMIUM_PATH) {
    return exists(env.CHROMIUM_PATH)
      ? result('ok', 'Navegador de pruebas (CHROMIUM_PATH)')
      : result('aviso', 'CHROMIUM_PATH apunta a un archivo que no existe', 'Corrige la variable o bórrala.');
  }
  if ((expected && exists(expected)) || (platform === 'linux' && cached)) return result('ok', 'Navegador de pruebas (Chromium de Playwright)');
  return result('aviso', 'Falta el navegador de las pruebas E2E', `Solo hace falta para «pnpm e2e». Ejecuta: ${install}`);
}

/** Ajustes de Git que evitan los tropiezos típicos. `config(clave)` devuelve el valor o ''. */
export function checkGit({ platform, version, config, cwd }) {
  if (!version) return [result('falta', 'No se encontró Git', 'Instálalo desde https://git-scm.com y abre una terminal nueva.')];
  const list = [result('ok', version)];
  if (!config('user.name') || !config('user.email')) {
    list.push(result('aviso', 'Git no sabe quién eres', 'Antes del primer commit: git config --global user.name "Tu nombre" y git config --global user.email "tu@correo"'));
  }
  if (platform === 'win32') {
    if (config('core.longpaths') !== 'true') {
      list.push(result('aviso', 'Git no admite rutas largas', 'Ejecuta: git config --global core.longpaths true'));
    }
    if (/onedrive/i.test(cwd)) {
      list.push(result('aviso', 'El proyecto está dentro de OneDrive', 'La sincronización bloquea archivos de node_modules. Clónalo fuera, por ejemplo en C:\\dev\\cuadra.'));
    }
  }
  return list;
}

export function summarize(results) {
  const mark = { ok: 'OK   ', aviso: 'AVISO', falta: 'FALTA' };
  const lines = results.flatMap((r) => [`  ${mark[r.nivel]}  ${r.titulo}`, ...(r.hacer ? [`         ${r.hacer}`] : [])]);
  const missing = results.filter((r) => r.nivel === 'falta').length;
  const warnings = results.filter((r) => r.nivel === 'aviso').length;
  const end =
    missing > 0
      ? `Hay ${missing} ${missing === 1 ? 'cosa' : 'cosas'} que arreglar antes de seguir.`
      : `Listo para trabajar: pnpm dev${warnings > 0 ? ' (revisa los avisos)' : ''}`;
  return { text: [...lines, '', end].join('\n'), code: missing > 0 ? 1 : 0 };
}

// ── Lectura del equipo ──────────────────────────────────────────────────────────────────────────────────────────

/** Salida de un comando fijo, o '' si falla. Con shell: en Windows pnpm puede ser un .cmd. */
function run(command, cwd) {
  try {
    return execSync(command, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 60_000 }).trim();
  } catch {
    return '';
  }
}

function installedVersion(root, name) {
  try {
    return JSON.parse(readFileSync(join(root, 'node_modules', name, 'package.json'), 'utf8')).version;
  } catch {
    return null;
  }
}

/** Ruta del Chromium que espera el Playwright del proyecto; null si aún no está instalado. */
function expectedChromium(root) {
  try {
    return createRequire(join(root, 'package.json'))('@playwright/test').chromium.executablePath();
  } catch {
    return null;
  }
}

function cachedChromium() {
  const cache = join(homedir(), '.cache', 'ms-playwright');
  if (!existsSync(cache)) return false;
  return readdirSync(cache).some((d) => /^chromium-\d+$/.test(d) && ['chrome-linux64', 'chrome-linux'].some((s) => existsSync(join(cache, d, s, 'chrome'))));
}

export async function inspect(root, env = process.env, platform = process.platform) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
  const e2e = e2ePort(env);
  const [devBusy, e2eBusy] = await Promise.all([portBusy(5173), portBusy(e2e)]);
  // `pnpm revisar` ya dice su versión en el entorno; llamado con node, se pregunta al pnpm del sistema.
  const pnpm = /^pnpm\/(\S+)/.exec(env.npm_config_user_agent ?? '')?.[1] ?? run('pnpm -v', root).split('\n').pop();
  return [
    checkNode(process.versions.node, pkg.engines.node),
    checkPnpm(pnpm || null, pkg.packageManager),
    ...checkGit({ platform, version: run('git --version', root), config: (key) => run(`git config --get ${key}`, root), cwd: root }),
    checkDependencies(pkg, (name) => installedVersion(root, name)),
    checkPort(5173, devBusy, 'pnpm dev', `Cierra la otra terminal que tenga «pnpm dev». Para ver qué lo ocupa: ${whoUses(5173, platform)}`),
    checkPort(e2e, e2eBusy, 'pnpm e2e', `Las pruebas usarían lo que ya está ahí, quizá una versión vieja. Para ver qué lo ocupa: ${whoUses(e2e, platform)}`),
    checkBrowser({ platform, env, expected: expectedChromium(root), cached: platform === 'linux' && cachedChromium(), exists: existsSync }),
  ];
}

if (process.argv[1] && import.meta.url === pathToFileURL(realpathSync(process.argv[1])).href) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const { text, code } = summarize(await inspect(root));
  console.log(`\nRevisión del equipo para Cuadra (Rust no hace falta para la app web)\n\n${text}\n`);
  process.exitCode = code;
}
