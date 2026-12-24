// Pruebas de `pnpm prueba` (scripts/prueba.mjs): qué recorridos elige para cada cambio. Si deja fuera el que tocaba, un
// fallo no se ve hasta el CI.
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describe, expect, it } from 'vitest';

interface Route {
  feature: string;
  path: string;
  file: string;
}
interface Journey {
  file: string;
  title: string;
  line: number;
  hash: string;
  paths: Set<string>;
}
interface Picked {
  chosen: Journey[];
  shared: boolean;
  left: number;
  bare: Route[];
}

const ROOT = resolve(import.meta.dirname, '../..');
// JavaScript sin tipos: se importa por URL y se usa tal cual.
const prueba = await import(/* @vite-ignore */ pathToFileURL(join(ROOT, 'scripts/prueba.mjs')).href);

const app: { routes: Route[] } = prueba.readApp();
const tests: Journey[] = readdirSync(join(ROOT, 'e2e'))
  .filter((f) => f.endsWith('.spec.ts'))
  .flatMap((f) => prueba.testsIn(`e2e/${f}`, readFileSync(join(ROOT, 'e2e', f), 'utf8')));
const touchedBy = (file: string): Route[] => prueba.touchedRoutes(app, [file]);
const pickFor = (file: string): Picked => prueba.pick({ tests, routes: app.routes, touched: touchedBy(file) });

describe('la app de verdad', () => {
  it('encuentra las pantallas de cada zona y los recorridos', () => {
    const zones = readdirSync(join(ROOT, 'src/features')).filter((d) => {
      // `_gallery` es la muestra de piezas: no entra en la app.
      if (d.startsWith('_')) return false;
      try {
        return /path:\s*['"]/.test(readFileSync(join(ROOT, 'src/features', d, 'index.ts'), 'utf8'));
      } catch {
        return false;
      }
    });
    expect(zones.filter((z) => !app.routes.some((r) => r.feature === z))).toEqual([]);
    expect(tests.length).toBeGreaterThan(100);
  });

  it('por cada pantalla, o por aquella de la que cuelga, pasa algún recorrido', () => {
    const r: Picked = prueba.pick({ tests, routes: app.routes, touched: app.routes });
    expect(r.bare.map((x) => x.path)).toEqual([]);
  });

  it('una pieza de una sola zona toca pocas pantallas; una de todas, una muestra por zona', () => {
    expect(new Set(touchedBy('src/features/upcoming/components/budgetPieces.tsx').map((r) => r.feature))).toEqual(new Set(['upcoming']));
    expect(pickFor('src/features/upcoming/components/budgetPieces.tsx').shared).toBe(false);
    const all = pickFor('src/ui/primitives/Button.tsx');
    expect(all.shared).toBe(true);
    expect(all.chosen.length).toBeLessThanOrEqual(new Set(app.routes.map((r) => r.feature)).size);
  });
});

describe('lo que está debajo de todas las pantallas', () => {
  it('el arranque, la base, una migración o el marco piden un recorrido por zona', () => {
    for (const file of ['src/app/boot.ts', 'src/data/wasm/workerHost.ts', 'src/main.tsx', 'package.json']) expect(prueba.isForAll(app, file), file).toBe(true);
    const sql = readdirSync(join(ROOT, 'src/data/migrations')).findLast((f) => f.endsWith('.sql'));
    expect(prueba.isForAll(app, `src/data/migrations/${sql}`)).toBe(true);
  });

  it('lo que comparten los recorridos, también; un recorrido suelto, no', () => {
    for (const f of readdirSync(join(ROOT, 'e2e'))) expect(prueba.isForAll(app, `e2e/${f}`), f).toBe(!f.endsWith('.spec.ts'));
  });

  it('una pieza de una pantalla, una prueba y sus ayudas, no', () => {
    for (const file of ['src/features/upcoming/components/budgetPieces.tsx', 'src/core/money.test.ts', 'src/test/harness.ts', 'src/features/_gallery/routes/Gallery.tsx']) expect(prueba.isForAll(app, file), file).toBe(false);
  });
});

describe('elegir', () => {
  const routes: Route[] = ['a', 'b', 'c'].map((feature) => ({ feature, path: `${feature}/:id`, file: `src/features/${feature}/routes/X.tsx` }));
  const journeys: Journey[] = prueba.testsIn(
    'e2e/x.spec.ts',
    [
      "import { test } from './fixtures';",
      'function openB(page, ws) {',
      '  return page.goto(`/#/e/${ws}/b/1`);',
      '}',
      "test('pasa por a', async ({ page }) => {",
      '  await go(page, `/e/${ws}/a/nueva?x=1`);',
      '});',
      "test('pasa por b', async ({ page }) => {",
      '  await openB(page, ws);',
      '});',
    ].join('\n'),
  );
  const pick = (over: object): string[] => prueba.pick({ tests: journeys, routes, touched: [], ...over }).chosen.map((x: Journey) => x.title);

  it('por la dirección que abre, aunque la abra una función del archivo', () => {
    expect(journeys.map((x) => x.line)).toEqual([5, 8]);
    expect(pick({ touched: [routes[0]] })).toEqual(['pasa por a']);
    expect(pick({ touched: [routes[1]] })).toEqual(['pasa por b']);
  });

  it('a lo que cuelga de otra pantalla, por los de esa; y si no hay ninguno, lo dice', () => {
    const under: Route = { feature: 'a', path: 'a/:id/editar', file: 'src/features/a/routes/E.tsx' };
    const r: Picked = prueba.pick({ tests: journeys, routes: [...routes, under], touched: [under, routes[2]] });
    expect(r.chosen.map((x) => x.title)).toEqual(['pasa por a']);
    expect(r.bare).toEqual([routes[2]]);
  });

  it('por lo que el archivo dice que toca', () => {
    const said: Journey[] = prueba.testsIn('e2e/y.spec.ts', "// Pasa por: a/x, c/x\ntest('tocando', async () => {});");
    expect(prueba.pick({ tests: said, routes, touched: [routes[2]] }).chosen).toHaveLength(1);
    expect(prueba.pick({ tests: said, routes, touched: [routes[1]] }).chosen).toHaveLength(0);
  });

  it('cambia con las ayudas que usa, también las que usan ellas, y no con las de otro', () => {
    const spec = (inner: string): string =>
      [`const wait = (page) => page.${inner}();`, 'async function lock(page) {', '  await wait(page);', '}', "test('bloquea', async ({ page }) => {", '  await lock(page);', '});', "test('otra cosa', async () => {});"].join('\n');
    const hashes = (inner: string): string[] => prueba.testsIn('e2e/z.spec.ts', spec(inner)).map((x: Journey) => x.hash);
    const [was, now] = [hashes('reload'), hashes('close')];
    expect(now[0]).not.toBe(was[0]);
    expect(now[1]).toBe(was[1]);
  });

  it('un recorrido que cambió corre siempre', () => {
    expect(pick({ editedTests: new Set(['e2e/x.spec.ts#pasa por b']) })).toEqual(['pasa por b']);
  });

  it('dice cuántos deja al CI', () => {
    const many = Array.from({ length: 40 }, (_, i) => ({ ...journeys[0]!, title: `t${i}` }));
    const r: Picked = prueba.pick({ tests: many, routes, touched: [routes[0]] });
    expect(r.chosen.length + r.left).toBe(40);
    expect(r.left).toBeGreaterThan(0);
  });
});

describe('qué usa cada archivo', () => {
  it('sigue los imports del repositorio y no lo que el índice de una zona carga al abrirse', () => {
    const known = new Set(['src/a/B.tsx', 'src/a/b.css', 'src/features/z/routes/R.tsx']);
    expect(prueba.importsOf('src/a/A.tsx', "import { B } from './B';\nimport './b.css';\nimport x from 'react';", known)).toEqual(new Set(['src/a/B.tsx', 'src/a/b.css']));
    expect(prueba.importsOf('src/features/z/index.ts', "load: () => import('./routes/R')", known)).toEqual(new Set());
    expect(prueba.importsOf('src/a/A.tsx', "lazy(() => import('../features/z/routes/R'))", known)).toEqual(new Set(['src/features/z/routes/R.tsx']));
  });
});
