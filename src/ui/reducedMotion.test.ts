import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

/** Lo que barre, crece, gira o se traza. Con movimiento reducido solo puede cambiar lo demás: opacidad y color. */
const MOVES = /^(translate|scale|rotate|transform|clip-path|stroke-dashoffset|background-(size|position)|offset.*|inset.*|(max-|min-)?(inline|block)-size|width|height|margin.*|all)$/;
/** Con movimiento reducido estas duraciones valen 0 o 1 ms (tokens.css). */
const STILL_TIMES = /--(motion|dur)-spatial|--dur-(count|stamp)/;

interface Block {
  /** Lo que envuelve a la regla: `@media …`, el selector… De fuera adentro. */
  path: readonly string[];
  name: string;
  body: string;
}

/** Reglas de una hoja con lo que las envuelve. Basta para nuestro CSS: sin llaves dentro de cadenas. */
function blocks(css: string): Block[] {
  const out: Block[] = [];
  const open: Array<{ name: string; from: number }> = [];
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  let start = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === '{') {
      open.push({ name: text.slice(start, i).trim().replace(/\s+/g, ' '), from: i + 1 });
      start = i + 1;
    } else if (ch === '}') {
      const top = open.pop();
      if (top !== undefined) out.push({ path: open.map((o) => o.name), name: top.name, body: text.slice(top.from, i) });
      start = i + 1;
    } else if (ch === ';') start = i + 1;
  }
  return out;
}

const root = fileURLToPath(new URL('../', import.meta.url));
const sheets = globSync('**/*.css', { cwd: root }).map((file) => ({ file, rules: blocks(readFileSync(root + file, 'utf8')) }));

const reduced = (path: readonly string[]) => path.some((p) => p.includes('prefers-reduced-motion: reduce'));
const accepted = (path: readonly string[]) => path.some((p) => p.includes('prefers-reduced-motion: no-preference'));
const properties = (body: string) => [...body.matchAll(/(?:^|[{;])\s*([a-z-]+)\s*:/g)].map((m) => m[1] ?? '');
/** Parte una lista de CSS por comas sin entrar en los paréntesis. */
const list = (value: string) => value.split(/,(?![^(]*\))/).map((v) => v.trim());

describe('movimiento reducido', () => {
  it('encuentra las hojas de estilo', () => {
    expect(sheets.length).toBeGreaterThan(10);
  });

  it('cada @keyframes que mueve algo tiene su versión quieta después, en la misma hoja', () => {
    const loose: string[] = [];
    for (const { file, rules } of sheets) {
      const frames = rules.filter((r) => r.name.startsWith('@keyframes'));
      for (const [i, frame] of frames.entries()) {
        if (reduced(frame.path) || accepted(frame.path)) continue;
        if (!properties(frame.body).some((p) => MOVES.test(p))) continue;
        const quiet = frames.slice(i + 1).some((other) => other.name === frame.name && reduced(other.path));
        if (!quiet) loose.push(`${file}: ${frame.name}`);
      }
    }
    expect(loose).toEqual([]);
  });

  it('la versión quieta no mueve nada', () => {
    const moving = sheets.flatMap(({ file, rules }) =>
      rules
        .filter((r) => r.name.startsWith('@keyframes') && reduced(r.path) && properties(r.body).some((p) => MOVES.test(p)))
        .map((r) => `${file}: ${r.name}`),
    );
    expect(moving).toEqual([]);
  });

  it('las transiciones que mueven algo usan las duraciones que se apagan', () => {
    const loose: string[] = [];
    for (const { file, rules } of sheets) {
      const off = rules.filter((r) => reduced(r.path) && /transition:\s*none/.test(r.body)).flatMap((r) => list(r.name));
      for (const rule of rules) {
        if (rule.path.some((p) => p.startsWith('@keyframes')) || reduced(rule.path) || accepted(rule.path)) continue;
        // Solo lo de la propia regla: lo anidado sale en su propio bloque.
        const own = rule.body.replace(/[^;{}]*\{[^{}]*\}/g, '');
        for (const [, value = ''] of own.matchAll(/(?:^|;)\s*transition\s*:\s*([^;]+)/g)) {
          for (const part of list(value)) {
            const property = part.split(/\s/)[0] ?? '';
            if (MOVES.test(property) && !STILL_TIMES.test(part) && !list(rule.name).every((s) => off.includes(s))) {
              loose.push(`${file}: ${rule.name} { ${part} }`);
            }
          }
        }
      }
    }
    expect(loose).toEqual([]);
  });
});
