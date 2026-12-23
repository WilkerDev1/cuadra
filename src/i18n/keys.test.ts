// Toda clave que el código pide está en el diccionario. En producción una que falta se ve tal cual («backup.tpl.title»),
// así que se lee el código fuente: `t('…')` con el prefijo de su `useT('…')`, y las que viajan en `labelKey`, `message`…
import { readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { parseSync } from 'vite';
import { describe, expect, it } from 'vitest';
import { dictionary } from './es/index';

const SRC = resolve(import.meta.dirname, '..');
const KEYS = Object.keys(dictionary);
const NAMESPACES = [...new Set(KEYS.map((k) => k.slice(0, k.indexOf('.'))))];
const looksLikeKey = new RegExp(`^(${NAMESPACES.join('|')})\\.`);

type Node = { type: string } & Record<string, unknown>;
const isNode = (x: unknown): x is Node => typeof x === 'object' && x !== null && typeof (x as Node).type === 'string';
const nodes = (x: unknown): Node[] => (Array.isArray(x) ? x : [x]).filter(isNode);
const nameOf = (x: unknown): string | undefined => (isNode(x) ? ((x['name'] ?? x['value']) as string | undefined) : undefined);

/** Con qué prefijo busca un `t`. `null`: llegó de fuera y no se sabe; vale el de cualquiera. */
type Scope = { get: (name: string) => string | null | undefined };

/** `useT('ns')` y `scoped('ns')` → `ns`; sin nada, `''`; con algo que no es un texto, `null`. */
function prefixOf(init: unknown): string | null | undefined {
  if (!isNode(init) || init.type !== 'CallExpression' || !['useT', 'scoped'].includes(nameOf(init['callee']) ?? '')) return undefined;
  const [arg] = nodes(init['arguments']);
  return arg === undefined ? '' : arg.type === 'Literal' ? String(arg['value']) : null;
}

function declare(node: Node, up: Scope): Scope {
  const own = new Map<string, string | null>();
  for (const s of nodes(node['body']).flatMap((b) => (b.type === 'ExportNamedDeclaration' ? nodes(b['declaration']) : [b]))) {
    if (s.type === 'ImportDeclaration') for (const i of nodes(s['specifiers'])) if (nameOf(i['imported']) === 't') own.set(nameOf(i['local'])!, '');
    if (s.type === 'VariableDeclaration') {
      for (const d of nodes(s['declarations'])) {
        const prefix = prefixOf(d['init']);
        if (prefix !== undefined) own.set(nameOf(d['id'])!, prefix);
      }
    }
  }
  for (const p of nodes(node['params'])) {
    const names = p.type === 'ObjectPattern' ? nodes(p['properties']).map((x) => nameOf(x['value'])) : [nameOf(p)];
    if (names.includes('t')) own.set('t', null);
  }
  return own.size === 0 ? up : { get: (name) => (own.has(name) ? own.get(name) : up.get(name)) };
}

/** Los textos que puede valer una expresión; `*` es lo que no se sabe leyendo. Vacío: no es un texto. */
function texts(e: unknown): string[] {
  if (!isNode(e)) return [];
  switch (e.type) {
    case 'Literal':
      return typeof e['value'] === 'string' ? [e['value']] : [];
    case 'ConditionalExpression':
      return [...texts(e['consequent']), ...texts(e['alternate'])];
    case 'ParenthesizedExpression':
    case 'TSAsExpression':
    case 'TSNonNullExpression':
      return texts(e['expression']);
    case 'TemplateLiteral': {
      const parts = nodes(e['quasis']).map((q) => (q['value'] as { cooked: string }).cooked);
      return nodes(e['expressions']).reduce<string[]>(
        (all, x, i) => {
          const some = texts(x);
          return all.flatMap((a) => (some.length === 0 ? ['*'] : some).map((s) => `${a}${s}${parts[i + 1]}`));
        },
        [parts[0] ?? ''],
      );
    }
    default:
      return [];
  }
}

const escaped = (s: string) => s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
const memo = new Map<string, boolean>();
/** ¿Está? Con un trozo que no se sabe, basta con que haya alguna de esa forma. */
function known(key: string): boolean {
  if (!key.includes('*')) return dictionary[key] !== undefined;
  if (!memo.has(key)) memo.set(key, KEYS.some((k) => new RegExp(`^${key.split('*').map(escaped).join('.+')}$`).test(k)));
  return memo.get(key)!;
}

/** Las claves que pide un archivo y no están. */
export function missingKeys(file: string, code: string): string[] {
  const missing = new Set<string>();
  let asked = 0;
  const ask = (key: string, prefix: string | null) => {
    asked += 1;
    // Todo desconocido («t(clave)»): no hay nada que comprobar.
    if (/^\**$/.test(key)) return;
    const full = prefix === null ? [key, ...NAMESPACES.map((ns) => `${ns}.${key}`)] : prefix === '' ? [key] : [`${prefix}.${key}`, key];
    if (!full.some(known)) missing.add(prefix === null || prefix === '' || looksLikeKey.test(key) ? key : `${prefix}.${key}`);
  };
  const walk = (node: Node, up: Scope): void => {
    const scope = declare(node, up);
    if (node.type === 'CallExpression') {
      const prefix = scope.get(nameOf(node['callee']) ?? '');
      if (prefix !== undefined) for (const key of texts(nodes(node['arguments'])[0])) ask(key, prefix);
    } else if (node.type === 'Property' || node.type === 'JSXAttribute') {
      const name = nameOf(node.type === 'Property' ? node['key'] : node['name']) ?? '';
      const value = isNode(node['value']) && node['value'].type === 'JSXExpressionContainer' ? node['value']['expression'] : node['value'];
      if (/Key$|^message$/.test(name) || (name === 'key' && node.type === 'Property')) for (const key of texts(value)) if (looksLikeKey.test(key)) ask(key, '');
    }
    for (const [field, child] of Object.entries(node)) if (field !== 'type') for (const n of nodes(child)) walk(n, scope);
  };
  const { program, errors } = parseSync(file, code);
  if (errors.length > 0) throw new Error(`${file}: ${errors[0]!.message}`);
  walk(program as unknown as Node, { get: () => undefined });
  counted += asked;
  return [...missing];
}
let counted = 0;

describe('las claves que pide el código', () => {
  it('están todas en el diccionario', () => {
    counted = 0;
    const files = readdirSync(SRC, { recursive: true, encoding: 'utf8' }).filter((f) => /^(app|features|ui|core)[\\/].*\.tsx?$/.test(f) && !/\.(test|testkit|d)\.tsx?$/.test(f));
    const missing = files.flatMap((f) => missingKeys(f, readFileSync(join(SRC, f), 'utf8')).map((key) => `${f}: ${key}`));
    expect(missing).toEqual([]);
    // Si el lector dejara de reconocer `t(…)`, esto pasaría sin mirar nada.
    expect(counted).toBeGreaterThan(1_500);
  });

  it('el lector encuentra la que falta, venga como venga', () => {
    const at = (code: string) => missingKeys('x.tsx', code);
    expect(at("const t = useT(); t('no.existe'); t('common.appName');")).toEqual(['no.existe']);
    expect(at("function A() { const t = useT('backup'); return <p>{t('nav')}{t('no.existe')}</p>; }")).toEqual(['backup.no.existe']);
    expect(at("import { t } from '../i18n'; t(on ? 'common.appName' : 'common.noExiste');")).toEqual(['common.noExiste']);
    expect(at("const t = useT('settings'); t(`mod.stored.${id}`); t(`mod.noExiste.${id}`); t(`merge.${a ? 'kept' : 'nada'}`);")).toEqual(['settings.mod.noExiste.*', 'settings.merge.nada']);
    expect(at("pushToast({ message: 'backup.noExiste' }); const d = { labelKey: 'home.noExiste', key: ['backup.lista'] };")).toEqual(['backup.noExiste', 'home.noExiste']);
    expect(at("const f = (t: TFunction) => t('tpl.nav') + t('noExiste');")).toEqual(['noExiste']);
  });
});
