// La cabecera no se desmonta cuando llegan los datos: quien va con teclado perdería el foco. React solo la conserva si
// cargando, vacío y lleno la pintan en el mismo sitio del árbol: las mismas etiquetas y la misma posición desde la raíz.
// Se lee el JSX de todo src/features; una pantalla nueva entra sola.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';

const SRC = resolve(import.meta.dirname, '..');

/** Un nodo del árbol de sintaxis (ESTree), mirado solo por lo que hace falta. */
type Node = { type: string; [key: string]: any };

interface Fn {
  returns: Node[];
  consts: Map<string, Node>;
}

interface Module {
  fns: Map<string, Fn>;
  /** Nombre local → de qué archivo y con qué nombre se importó. */
  imports: Map<string, { file: string; name: string }>;
}

const isFunction = (n: Node) => n.type === 'FunctionDeclaration' || n.type === 'FunctionExpression' || n.type === 'ArrowFunctionExpression';

/** Los `return` y las constantes de una función, sin entrar en las funciones de dentro. */
function bodyOf(fn: Node): Fn {
  const out: Fn = { returns: [], consts: new Map() };
  if (fn.body.type !== 'BlockStatement') return { ...out, returns: [fn.body] };
  const walk = (n: unknown): void => {
    if (Array.isArray(n)) return n.forEach(walk);
    if (n === null || typeof n !== 'object' || typeof (n as Node).type !== 'string') return;
    const node = n as Node;
    if (isFunction(node)) return;
    if (node.type === 'ReturnStatement' && node.argument) out.returns.push(node.argument);
    if (node.type === 'VariableDeclarator' && node.id.type === 'Identifier' && node.init) out.consts.set(node.id.name, node.init);
    Object.values(node).forEach(walk);
  };
  walk(fn.body);
  return out;
}

function readModule(file: string, code: string): Module {
  const module: Module = { fns: new Map(), imports: new Map() };
  for (const top of parseSync(file, code).program.body as unknown as Node[]) {
    if (top.type === 'ImportDeclaration') {
      const from = top.source.value as string;
      if (!from.startsWith('.')) continue;
      const target = resolve(dirname(file), from);
      for (const s of top.specifiers as Node[]) {
        if (s.type === 'ImportSpecifier') module.imports.set(s.local.name, { file: `${target}.tsx`, name: s.imported.name });
      }
      continue;
    }
    const decl: Node | null = top.type === 'ExportNamedDeclaration' || top.type === 'ExportDefaultDeclaration' ? top.declaration : top;
    if (decl?.type === 'FunctionDeclaration') module.fns.set(decl.id.name, bodyOf(decl));
    if (decl?.type === 'VariableDeclaration') {
      for (const d of decl.declarations as Node[]) if (d.init && isFunction(d.init)) module.fns.set(d.id.name, bodyOf(d.init));
    }
  }
  return module;
}

const unwrap = (e: Node): Node => (e.type === 'ParenthesizedExpression' || e.type === 'TSAsExpression' || e.type === 'TSNonNullExpression' ? unwrap(e.expression) : e);

/** Lo que devuelve un `return`, rama por rama: `a ? b : c` son dos. `null` no pinta nada y no cuenta. */
function branches(e: Node): Node[] {
  const x = unwrap(e);
  if (x.type === 'ConditionalExpression') return [...branches(x.consequent), ...branches(x.alternate)];
  return x.type === 'Literal' && x.value === null ? [] : [x];
}

/** Los hijos que React cuenta: sin el blanco de sangrar ni los comentarios. */
const slots = (children: Node[]) =>
  children.filter((c) => !(c.type === 'JSXText' && c.value.trim() === '' && c.value.includes('\n')) && !(c.type === 'JSXExpressionContainer' && c.expression.type === 'JSXEmptyExpression'));

/** Dónde queda la cabecera dentro de lo que se devuelve (`div[0] PageHeader`), o null si no está. */
function place(e: Node, fn: Fn, isHeader: (name: string) => boolean): string | null {
  const x = unwrap(e);
  if (x.type === 'JSXExpressionContainer') return place(x.expression, fn, isHeader);
  if (x.type === 'Identifier') {
    const init = fn.consts.get(x.name);
    return init === undefined ? null : place(init, { ...fn, consts: new Map([...fn.consts].filter(([k]) => k !== x.name)) }, isHeader);
  }
  if (x.type === 'LogicalExpression') return place(x.right, fn, isHeader);
  if (x.type === 'ConditionalExpression') {
    const found = [...new Set([x.consequent, x.alternate].map((b: Node) => place(b, fn, isHeader)).filter((p) => p !== null))];
    return found.length === 0 ? null : found.join(' o ');
  }
  if (x.type !== 'JSXElement' && x.type !== 'JSXFragment') return null;
  const name: string = x.type === 'JSXFragment' ? '<>' : (x.openingElement.name.name ?? '?');
  if (isHeader(name)) return name;
  for (const [i, child] of slots(x.children as Node[]).entries()) {
    const found = place(child, fn, isHeader);
    if (found !== null) return `${name}[${i}] ${found}`;
  }
  return null;
}

/** Los componentes que pintan la cabecera en un sitio distinto según el estado, con los sitios que usan. */
function movingHeaders(modules: Map<string, Module>): Map<string, string[]> {
  const carriers = new Set<Fn>();
  const headerIn = (module: Module) => (name: string) => {
    if (name === 'PageHeader') return true;
    const imported = module.imports.get(name);
    const fn = module.fns.get(name) ?? (imported && modules.get(imported.file)?.fns.get(imported.name));
    return fn !== undefined && carriers.has(fn);
  };
  // Quien pinta un componente que la lleva, también la lleva: hasta que no aparezca ninguno más.
  for (let before = -1; before !== carriers.size; ) {
    before = carriers.size;
    for (const module of modules.values()) {
      for (const fn of module.fns.values()) {
        if (fn.returns.some((r) => branches(r).some((b) => place(b, fn, headerIn(module)) !== null))) carriers.add(fn);
      }
    }
  }
  const moving = new Map<string, string[]>();
  for (const [file, module] of modules) {
    for (const [name, fn] of module.fns) {
      // Solo los componentes: una función que devuelve texto no tiene árbol.
      if (!/^[A-Z]/.test(name) || !carriers.has(fn)) continue;
      const places = [...new Set(fn.returns.flatMap(branches).map((b) => place(b, fn, headerIn(module)) ?? 'sin cabecera'))];
      if (places.length > 1 || places[0]!.includes(' o ')) moving.set(`${relative(SRC, file)} ${name}`, places);
    }
  }
  return moving;
}

const tsxUnder = (dir: string): string[] =>
  readdirSync(dir).flatMap((entry) => {
    const path = join(dir, entry);
    if (statSync(path).isDirectory()) return tsxUnder(path);
    return path.endsWith('.tsx') && !path.endsWith('.test.tsx') ? [path] : [];
  });

const read = (files: Record<string, string>) => new Map(Object.entries(files).map(([file, code]) => [file, readModule(file, code)]));

describe('cabecera estable', () => {
  it('ve la que cambia de sitio al llegar los datos, también a través de otro componente', () => {
    const found = movingHeaders(
      read({
        [join(SRC, 'features/x/A.tsx')]: `
          import { Head } from './B';
          export function Fragmento() { if (a) return <><PageHeader /><Skeleton /></>; return <div><PageHeader /></div>; }
          export function Falta() { if (a) return <Skeleton />; return <div><PageHeader /></div>; }
          export function Otra() { return <div>{a ? <PageHeader /> : <Head />}</div>; }
          export function Delega() { if (a) return <div><PageHeader /></div>; return <Full />; }
          function Full() { return <div><PageHeader /></div>; }
          export function Quieta() { const header = <PageHeader />; if (a) return <div>{header}<Skeleton /></div>; if (b) return null; return <div className="x">{header}{c ? null : <Hero />}</div>; }
        `,
        [join(SRC, 'features/x/B.tsx')]: `export function Head() { return <PageHeader />; }`,
      }),
    );
    expect([...found.keys()].map((k) => k.split(' ')[1]).sort()).toEqual(['Delega', 'Falta', 'Fragmento', 'Otra']);
  });

  /** Las que aún la mueven. La lista es exacta: al arreglar una, se quita de aquí. */
  const PENDING = [
    'features/books/components/Deliver.tsx Deliver',
    'features/books/routes/Books.tsx Component',
    'features/books/routes/Books.tsx Journal',
    'features/books/routes/Books.tsx Ledger',
    'features/books/routes/Books.tsx Statement',
    'features/books/routes/Books.tsx Trial',
    'features/capture/routes/TableCapture.tsx Component',
    'features/closing/routes/Closings.tsx Component',
    'features/ledger/routes/Movements.tsx Component',
  ];

  it('en todo src/features se queda donde está', () => {
    const files = [...tsxUnder(join(SRC, 'features')), ...tsxUnder(join(SRC, 'app'))];
    const modules = read(Object.fromEntries(files.map((f) => [f, readFileSync(f, 'utf8')])));
    const found = [...movingHeaders(modules).keys()].filter((k) => k.startsWith('features/'));
    expect(found.sort()).toEqual(PENDING);
  });
});
