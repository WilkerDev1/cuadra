// Pruebas de `pnpm revisar` (scripts/revisar.mjs): las reglas son funciones puras; aquí no se toca el equipo real.
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { createServer } from 'node:net';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Check {
  nivel: 'ok' | 'aviso' | 'falta';
  titulo: string;
  hacer?: string;
}

const ROOT = resolve(import.meta.dirname, '../..');
const SCRIPT = join(ROOT, 'scripts/revisar.mjs');
const pkg = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as {
  packageManager: string;
  engines: { node: string };
  scripts: Record<string, string>;
};
// El módulo es JavaScript sin tipos (debe correr con un Node viejo): se importa por URL y se usa tal cual.
const revisar = await import(/* @vite-ignore */ pathToFileURL(SCRIPT).href);

describe('versiones', () => {
  it('compara por números, no por texto', () => {
    expect(revisar.atLeast('26.0.0', '>=26')).toBe(true);
    expect(revisar.atLeast('v100.1.0', '>=26')).toBe(true);
    expect(revisar.atLeast('9.9.9', '>=26')).toBe(false);
    expect(revisar.atLeast('nada', '>=26')).toBe(false);
  });

  it('un Node antiguo es un fallo y dice cuál instalar', () => {
    const c: Check = revisar.checkNode('22.14.0', '>=26');
    expect(c.nivel).toBe('falta');
    expect(c.hacer).toContain('Node 26');
  });

  it('pnpm ausente es un fallo; otra versión, un aviso', () => {
    expect(revisar.checkPnpm(null, 'pnpm@12.21.0')).toMatchObject({ nivel: 'falta', hacer: expect.stringContaining('pnpm@12.21.0') });
    expect(revisar.checkPnpm('11.0.0', 'pnpm@12.21.0').nivel).toBe('aviso');
    expect(revisar.checkPnpm('12.21.0', 'pnpm@12.21.0+sha512.abc').nivel).toBe('ok');
  });

  it('el CI usa el Node que pide package.json', () => {
    const ci = readFileSync(join(ROOT, '.github/workflows/ci.yml'), 'utf8');
    const used = [...ci.matchAll(/node-version:\s*(\d+)/g)].map((m) => m[1]!);
    expect(used.length).toBeGreaterThan(0);
    for (const v of used) expect(revisar.atLeast(v, pkg.engines.node)).toBe(true);
  });
});

describe('dependencias', () => {
  const sample = { dependencies: { a: '1.0.0' }, devDependencies: { b: '2.0.0' } };

  it('pide instalar si falta todo o si una versión no coincide', () => {
    expect(revisar.checkDependencies(sample, () => null)).toMatchObject({ nivel: 'falta', titulo: 'Faltan las dependencias' });
    const stale: Check = revisar.checkDependencies(sample, (n: string) => (n === 'a' ? '1.0.0' : '1.9.0'));
    expect(stale.titulo).toContain('b');
    expect(stale.hacer).toContain('pnpm install');
  });

  it('da por buenas las versiones exactas', () => {
    expect(revisar.checkDependencies(sample, (n: string) => (n === 'a' ? '1.0.0' : '2.0.0')).nivel).toBe('ok');
  });
});

describe('puertos', () => {
  it('distingue un puerto ocupado de uno libre', async () => {
    const server = createServer();
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    const { port } = server.address() as { port: number };
    expect(await revisar.portBusy(port)).toBe(true);
    await new Promise<void>((done) => server.close(() => done()));
    expect(await revisar.portBusy(port)).toBe(false);
  });

  it('usa CUADRA_PORT como playwright.config.ts', () => {
    expect(revisar.e2ePort({})).toBe(4173);
    expect(revisar.e2ePort({ CUADRA_PORT: '4300' })).toBe(4300);
  });

  it('el comando para ver quién ocupa el puerto depende del sistema', () => {
    expect(revisar.whoUses(5173, 'win32')).toContain('netstat');
    expect(revisar.whoUses(5173, 'darwin')).toContain('lsof');
  });
});

describe('navegador de pruebas', () => {
  const base = { env: {}, expected: '/x/chrome', cached: false, exists: () => false };

  it('si falta, avisa sin bloquear y en Linux pide las dependencias del sistema', () => {
    const linux: Check = revisar.checkBrowser({ ...base, platform: 'linux' });
    expect(linux.nivel).toBe('aviso');
    expect(linux.hacer).toContain('--with-deps');
    expect(revisar.checkBrowser({ ...base, platform: 'win32' }).hacer).not.toContain('--with-deps');
  });

  it('acepta el esperado, el de la caché en Linux y CHROMIUM_PATH', () => {
    expect(revisar.checkBrowser({ ...base, platform: 'darwin', exists: () => true }).nivel).toBe('ok');
    expect(revisar.checkBrowser({ ...base, platform: 'linux', cached: true }).nivel).toBe('ok');
    expect(revisar.checkBrowser({ ...base, platform: 'win32', env: { CHROMIUM_PATH: 'c' }, exists: () => true }).nivel).toBe('ok');
  });
});

describe('git', () => {
  const config = (values: Record<string, string>) => (key: string) => values[key] ?? '';
  const me = { 'user.name': 'Ana', 'user.email': 'ana@ejemplo.test' };

  it('sin Git no sigue', () => {
    expect(revisar.checkGit({ platform: 'linux', version: '', config: config({}), cwd: '/p' })).toEqual([expect.objectContaining({ nivel: 'falta' })]);
  });

  it('en Windows avisa de rutas largas y de OneDrive', () => {
    const list: Check[] = revisar.checkGit({ platform: 'win32', version: 'git version 2', config: config(me), cwd: 'C:\\Users\\a\\OneDrive\\cuadra' });
    expect(list.filter((c) => c.nivel === 'aviso')).toHaveLength(2);
  });

  it('en Linux con nombre y correo no avisa de nada', () => {
    const list: Check[] = revisar.checkGit({ platform: 'linux', version: 'git version 2', config: config(me), cwd: '/p' });
    expect(list.every((c) => c.nivel === 'ok')).toBe(true);
  });
});

describe('resumen', () => {
  it('sale con 1 solo si falta algo', () => {
    expect(revisar.summarize([{ nivel: 'aviso', titulo: 't', hacer: 'h' }]).code).toBe(0);
    const bad = revisar.summarize([{ nivel: 'falta', titulo: 't', hacer: 'h' }]);
    expect(bad.code).toBe(1);
    expect(bad.text).toContain('FALTA');
  });

  it('el comando corre de verdad en este equipo', () => {
    expect(pkg.scripts['revisar']).toBe('node scripts/revisar.mjs');
    const out = execFileSync(process.execPath, [SCRIPT], { cwd: ROOT, encoding: 'utf8' });
    expect(out).toContain('Dependencias instaladas y al día');
  });
});
