// Reglas de dependencia de ARCHITECTURE.md §1.3, comprobadas leyendo los `import` de src/**.
// Tolera carpetas que aún no existen: solo recorre lo que hay.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '..');

type Layer =
  | 'core'
  | 'data'
  | 'data-node'
  | 'templates'
  | 'i18n'
  | 'ui'
  | 'registry'
  | 'app-data'
  | 'app-state'
  | 'app-shell'
  | 'feature'
  | 'test'
  | 'other';

interface Node {
  layer: Layer;
  /** Ruta relativa a src sin extensión, con `/`. */
  path: string;
  /** Nombre de la feature, si aplica. */
  feature?: string;
}

const stripExt = (p: string) => p.replace(/\.(d\.ts|tsx?|css|sql|json)$/, '');

export function classify(relPath: string): Node {
  const path = stripExt(relPath.split(sep).join('/'));
  const [top = '', second = ''] = path.split('/');
  if (/\.test(kit)?$/.test(path) || top === 'test') return { layer: 'test', path };
  if (top === 'core') return { layer: 'core', path };
  if (top === 'data') return { layer: second === 'node' ? 'data-node' : 'data', path };
  if (top === 'templates') return { layer: 'templates', path };
  if (top === 'i18n') return { layer: 'i18n', path };
  if (top === 'ui') return { layer: 'ui', path };
  if (top === 'features') return { layer: 'feature', path, feature: second };
  if (top === 'app') {
    // `app/settings` es el marco de Ajustes que comparten las features: mismas reglas que el registro.
    // `app/record`, lo que comparten la ficha de una cosa y el formulario que la anota.
    // `app/proposals`, lo que propone o hace otra IA: lo pintan Pendientes, su hoja, Conexiones y el marco.
    if (second === 'registry' || second === 'settings' || second === 'record' || second === 'proposals') return { layer: 'registry', path };
    if (second === 'data') return { layer: 'app-data', path };
    // `app/paper` dibuja, imprime y guarda en PDF cualquier documento: lo comparten las features.
    if (second === 'state' || second === 'moments' || second === 'paper') return { layer: 'app-state', path };
    return { layer: 'app-shell', path };
  }
  if (path === 'main') return { layer: 'app-shell', path };
  return { layer: 'other', path };
}

/** Módulos puros de core que la UI puede importar (todo menos servicios, libros, SQL y unidad de trabajo). */
const isPureCore = (path: string) => path.startsWith('core/') && !/^core\/(services|books|sql|uow|ports)(\/|$)/.test(path);
const isCoreFacade = (path: string) => path === 'core/index';

type Verdict = string | null;

/** Devuelve el motivo de la violación o null si el import está permitido. */
export function checkInternal(from: Node, to: Node): Verdict {
  const deny = (why: string) => `${from.path} no puede importar ${to.path} (${why})`;
  switch (from.layer) {
    case 'test':
    case 'other':
      return null;
    case 'core':
      if (to.layer === 'core') return null;
      if (to.path === 'templates/schema') return null;
      return deny('core solo importa core y templates/schema');
    case 'data':
      if (to.layer === 'data') return null;
      if (['core/ports', 'core/errors', 'core/mutex', 'core/sha256'].includes(to.path)) return null;
      if (to.layer === 'data-node') return deny('data/node es solo para pruebas');
      return deny('data solo importa core/ports, core/errors, core/mutex y core/sha256');
    case 'data-node':
      if (to.layer === 'data-node' || to.layer === 'data') return null;
      if (to.path === 'core/ports' || to.path === 'core/errors') return null;
      return deny('data/node solo importa data y core/ports|errors');
    case 'templates':
      if (to.layer === 'templates' || to.path === 'core/types') return null;
      return deny('templates solo importa core/types');
    case 'i18n':
      if (to.layer === 'i18n') return null;
      if (['core/money', 'core/dates', 'core/types'].includes(to.path)) return null;
      return deny('i18n solo importa core/money, core/dates y core/types');
    case 'ui':
      if (to.layer === 'ui' || to.layer === 'i18n') return null;
      if (['core/types', 'core/money', 'core/dates', 'core/fiscal/tax-id'].includes(to.path)) return null;
      return deny('ui solo importa módulos puros de core, i18n y ui');
    case 'registry':
    case 'app-data':
    case 'app-state':
      if (to.layer === 'registry' || to.layer === 'app-data' || to.layer === 'app-state') return null;
      if (to.layer === 'ui' || to.layer === 'i18n') return null;
      if (isCoreFacade(to.path) || isPureCore(to.path)) return null;
      return deny('app/registry|data|state no importa features, shell, data ni servicios de core');
    case 'app-shell':
      if (to.layer === 'app-shell' || to.layer === 'registry' || to.layer === 'app-data') return null;
      if (to.layer === 'app-state' || to.layer === 'ui' || to.layer === 'i18n') return null;
      if (isCoreFacade(to.path) || isPureCore(to.path) || to.path === 'data/index') return null;
      if (to.layer === 'feature') {
        return /^features\/[^/]+\/index$/.test(to.path) ? null : deny('el shell solo puede tocar features/*/index');
      }
      return deny('el shell no importa servicios de core ni adaptadores salvo data/index');
    case 'feature':
      if (to.layer === 'feature') return to.feature === from.feature ? null : deny('las features no se importan entre sí');
      if (to.layer === 'ui' || to.layer === 'i18n' || to.layer === 'registry') return null;
      if (to.layer === 'app-data' || to.layer === 'app-state') return null;
      if (isCoreFacade(to.path) || isPureCore(to.path)) return null;
      return deny('una feature no importa shell, data ni servicios de core');
  }
}

const NODE_BUILTIN = /^node:/;
const matches = (spec: string, names: readonly string[]) =>
  names.some((n) => spec === n || spec.startsWith(`${n}/`));

/** Paquetes externos permitidos por capa (`null` = sin restricción salvo la lista negra común). */
export function checkExternal(from: Node, spec: string): Verdict {
  const deny = (why: string) => `${from.path} no puede importar el paquete "${spec}" (${why})`;
  if (from.layer === 'test' || from.layer === 'other') return null;
  if (NODE_BUILTIN.test(spec) && from.layer !== 'data-node') return deny('node:* solo en data/node y pruebas');
  if (from.layer === 'core') {
    const allowed = ['date-fns'];
    if (from.path === 'core/tabular/csv') allowed.push('papaparse');
    return matches(spec, allowed) ? null : deny('core solo usa date-fns (y papaparse en tabular/csv)');
  }
  if (from.layer === 'templates') return deny('templates no importa paquetes');
  if (from.layer === 'data' || from.layer === 'data-node') {
    return matches(spec, ['@sqlite.org/sqlite-wasm', '@tauri-apps/api']) || from.layer === 'data-node' ? null : deny('data solo usa sqlite-wasm y tauri api');
  }
  if (from.layer === 'i18n') {
    return matches(spec, ['react', 'date-fns']) ? null : deny('i18n solo usa react y date-fns');
  }
  if (matches(spec, ['@sqlite.org/sqlite-wasm', '@tauri-apps/api'])) {
    return from.path === 'app/boot' ? null : deny('los adaptadores de datos solo los toca data/');
  }
  return null;
}

/** Quita comentarios para no leer imports dentro de ejemplos de documentación. */
function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

const IMPORT_RE =
  /(?:import|export)\s+(?:type\s+)?(?:[^'";]*?\s+from\s+)?['"]([^'"]+)['"]|import\(\s*['"]([^'"]+)['"]\s*\)/g;

export function extractSpecifiers(code: string): string[] {
  const specs: string[] = [];
  for (const m of stripComments(code).matchAll(IMPORT_RE)) specs.push((m[1] ?? m[2]) as string);
  return specs;
}

function walk(dir: string, out: string[] = []): string[] {
  let entries: string[];
  try {
    entries = readdirSync(dir);
  } catch {
    return out;
  }
  for (const name of entries) {
    const full = join(dir, name);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(ts|tsx)$/.test(name) && !name.endsWith('.d.ts')) out.push(full);
  }
  return out;
}

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Ruta relativa a src del módulo importado. `'../core'` (carpeta) resuelve a `core/index`, la fachada. */
export function resolveTarget(file: string, spec: string): string {
  const abs = resolve(dirname(file), spec.split('?')[0] as string);
  return relative(SRC, isDirectory(abs) ? join(abs, 'index') : abs);
}

export function findViolations(files: string[]): string[] {
  const violations: string[] = [];
  for (const file of files) {
    const rel = relative(SRC, file);
    const from = classify(rel);
    for (const spec of extractSpecifiers(readFileSync(file, 'utf8'))) {
      let verdict: Verdict;
      if (spec.startsWith('.')) {
        verdict = checkInternal(from, classify(resolveTarget(file, spec)));
      } else if (spec.startsWith('virtual:') || spec.startsWith('/')) {
        verdict = null;
      } else {
        verdict = checkExternal(from, spec);
      }
      if (verdict !== null) violations.push(`${rel}: ${verdict}`);
    }
  }
  return violations;
}

const CLAUSE_RE = /(?:import|export)\s+(?:type\s+)?(\*(?:\s+as\s+\w+)?|\{[^}]*\})\s+from\s+['"](\.[^'"]*)['"]/g;

/**
 * Las herramientas del asistente (core/agent) solo reciben el `cuadra` que les da `compose`: con el de fuera, lo que
 * pidieran sin esperarlo se guardaría sin haberse enseñado (ARCHITECTURE.md 3.18).
 */
export function takesOutsideCuadra(file: string, code: string): boolean {
  return [...stripComments(code).matchAll(CLAUSE_RE)].some(([, clause, spec]) => resolveTarget(file, spec!) === join('core', 'index') && /\*|\b(createCuadra|Cuadra)\b/.test(clause!));
}

/**
 * Navegar desde una feature es `useGo` (transición, relevo de la fila). `onboarding` está en obras en otra rama: su
 * nombre sale de aquí cuando termine.
 */
const NAVIGATES_ON_ITS_OWN = ['features/onboarding/'];

export function findLooseNavigation(files: string[]): string[] {
  return files.flatMap((file) => {
    const rel = relative(SRC, file).split(sep).join('/');
    if (classify(rel).layer !== 'feature' || NAVIGATES_ON_ITS_OWN.some((p) => rel.startsWith(p))) return [];
    return /\buseNavigate\b/.test(stripComments(readFileSync(file, 'utf8'))) ? [`${rel}: usa useGo de app/registry/navigation, no useNavigate`] : [];
  });
}

describe('archivos', () => {
  it('guardar y compartir archivos vive en un solo sitio', () => {
    const owners = walk(SRC).filter((f) => classify(relative(SRC, f)).layer !== 'test' && /navigator\.share|showSaveFilePicker|createObjectURL\(blob\)/.test(stripComments(readFileSync(f, 'utf8'))));
    expect(owners.map((f) => relative(SRC, f))).toEqual([join('app', 'data', 'download.ts')]);
  });

  // El que se toca es el botón. Si el campo de archivo también tiene nombre, el lector de pantalla anuncia dos iguales.
  it('el campo de archivo no se anuncia: ya lo hace su botón', () => {
    const loud = walk(SRC).flatMap((f) =>
      (readFileSync(f, 'utf8').match(/<input\b(?:=>|[^>])*?type="file"(?:=>|[^>])*>/g) ?? [])
        .filter((tag) => !/\shidden\s|aria-hidden="true"/.test(tag))
        .map(() => relative(SRC, f)),
    );
    expect(loud).toEqual([]);
  });
});

describe('navegación', () => {
  it('ninguna feature navega con useNavigate suelto', () => {
    expect(findLooseNavigation(walk(SRC))).toEqual([]);
  });
});

describe('reglas de dependencia (ARCHITECTURE.md 1.3)', () => {
  it('el árbol actual no viola ninguna regla', () => {
    expect(findViolations(walk(SRC))).toEqual([]);
  });

  it('las herramientas del asistente no toman el cuadra de fuera', () => {
    // `coverage.ts` lo nombra, y nada más: es quien decide qué puede hacer una herramienta con cada método.
    const coverage = join(SRC, 'core', 'agent', 'coverage.ts');
    expect(walk(join(SRC, 'core', 'agent')).filter((f) => classify(relative(SRC, f)).layer !== 'test' && takesOutsideCuadra(f, readFileSync(f, 'utf8')))).toEqual([coverage]);
    expect(stripComments(readFileSync(coverage, 'utf8')).match(/^import .*$/gm)).toEqual(["import type { ComposedCuadra, Cuadra } from '../index';"]);
    const tool = join(SRC, 'core', 'agent', 'tools.ts');
    for (const bad of ["import { createCuadra } from '..';", "import type { Cuadra, Services } from '../index';", "import * as core from '..';"]) expect(takesOutsideCuadra(tool, bad)).toBe(true);
    expect(takesOutsideCuadra(tool, "import type { ComposedCuadra } from '..';\nimport { x } from './cuadra';")).toBe(false);
  });

  it('una herramienta no puede dar por propio un texto que viene del libro', () => {
    // `Said` solo se construye en `out.ts`, que marca lo que escribió alguien. `fixed` se salta la marca: es para nombres
    // que ya son del programa, y ninguna herramienta lo necesita.
    const using = (what: RegExp) =>
      walk(join(SRC, 'core', 'agent'))
        .filter((f) => classify(relative(SRC, f)).layer !== 'test' && what.test(stripComments(readFileSync(f, 'utf8'))))
        .map((f) => relative(join(SRC, 'core', 'agent'), f))
        .sort();
    expect(using(/\bfixed\(/)).toEqual(['names.ts', 'schema.ts', 'session.ts']);
    expect(using(/\bas (unknown as )?(Said|Count|Out|OutObject)\b(?!\])/)).toEqual(['out.ts', 'refs.ts']);
  });

  describe('las reglas detectan violaciones (para que la prueba no sea vacía)', () => {
    const n = (p: string) => classify(p);
    it('core no importa UI ni datos', () => {
      expect(checkInternal(n('core/money.ts'), n('ui/index.ts'))).not.toBeNull();
      expect(checkInternal(n('core/money.ts'), n('data/index.ts'))).not.toBeNull();
      expect(checkInternal(n('core/money.ts'), n('core/dates.ts'))).toBeNull();
      expect(checkExternal(n('core/money.ts'), 'react')).not.toBeNull();
      expect(checkExternal(n('core/money.ts'), 'node:fs')).not.toBeNull();
      expect(checkExternal(n('core/dates.ts'), 'date-fns')).toBeNull();
      expect(checkExternal(n('core/tabular/csv.ts'), 'papaparse')).toBeNull();
      expect(checkExternal(n('core/services/queries.ts'), 'papaparse')).not.toBeNull();
    });
    it('data solo ve ports y errors, y data/node es solo de pruebas', () => {
      expect(checkInternal(n('data/index.ts'), n('core/services/queries.ts'))).not.toBeNull();
      expect(checkInternal(n('data/wasm/wasmDriver.ts'), n('core/ports.ts'))).toBeNull();
      expect(checkInternal(n('app/boot.ts'), n('data/node/nodeDriver.ts'))).not.toBeNull();
      expect(checkInternal(n('test/harness.ts'), n('data/node/nodeDriver.ts'))).toBeNull();
      expect(checkExternal(n('data/node/nodeDriver.ts'), 'node:sqlite')).toBeNull();
      expect(checkExternal(n('data/index.ts'), 'node:fs')).not.toBeNull();
    });
    it('ui no importa app, features ni servicios', () => {
      expect(checkInternal(n('ui/primitives/Button.tsx'), n('app/registry/types.ts'))).not.toBeNull();
      expect(checkInternal(n('ui/domain/AmountText.tsx'), n('core/index.ts'))).not.toBeNull();
      expect(checkInternal(n('ui/domain/AmountText.tsx'), n('core/money.ts'))).toBeNull();
    });
    it('las features no se importan entre sí ni tocan shell/data/servicios', () => {
      expect(checkInternal(n('features/ledger/hooks.ts'), n('features/capture/index.ts'))).not.toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('features/ledger/routes/List.tsx'))).toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('app/shell/AppShell.tsx'))).not.toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('data/index.ts'))).not.toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('core/services/queries.ts'))).not.toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('core/index.ts'))).toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('app/data/hooks.ts'))).toBeNull();
      expect(checkInternal(n('features/ledger/hooks.ts'), n('app/moments/index.ts'))).toBeNull();
      expect(checkInternal(n('features/people/routes/Invoice.tsx'), n('app/paper/PaperView.tsx'))).toBeNull();
    });
    it('los momentos no conocen a quien los enseña', () => {
      expect(checkInternal(n('app/moments/MomentProvider.tsx'), n('features/import/index.ts'))).not.toBeNull();
      expect(checkInternal(n('app/moments/MomentProvider.tsx'), n('app/shell/ToastHost.tsx'))).not.toBeNull();
      expect(checkInternal(n('app/data/useCuadraMutation.ts'), n('app/moments/index.ts'))).toBeNull();
    });
    it('el shell solo toca features/*/index', () => {
      expect(checkInternal(n('app/router.tsx'), n('features/home/index.ts'))).toBeNull();
      expect(checkInternal(n('app/router.tsx'), n('features/home/routes/Home.tsx'))).not.toBeNull();
      expect(checkInternal(n('app/registry/collect.ts'), n('features/home/index.ts'))).not.toBeNull();
    });
    it('importar la carpeta core cuenta como la fachada core/index', () => {
      const target = resolveTarget(join(SRC, 'app', 'boot.ts'), '../core');
      expect(target).toBe(join('core', 'index'));
      expect(checkInternal(n('app/boot.ts'), n(target))).toBeNull();
      expect(checkInternal(n('ui/index.ts'), n(resolveTarget(join(SRC, 'ui', 'index.ts'), '../core')))).not.toBeNull();
    });
    it('extractSpecifiers lee import, export from e import()', () => {
      const code = `import a from './a';\nimport type { B } from "../b";\nexport * from './c';\nconst d = import('./d');\nimport './e.css';\n// import x from './comentado'`;
      expect(extractSpecifiers(code)).toEqual(['./a', '../b', './c', './d', './e.css']);
    });
  });
});
