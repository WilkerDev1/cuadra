// `:has()` y «cualquier cosa» en el mismo selector (`.a:has(…) > *`, `.a:has(…) > :last-child`) se paga con cada elemento
// que entra en la página, esté donde esté: al bajar por Movimientos, dos reglas así gastaban el 40 % del estilo de cada
// cuadro (docs/RENDIMIENTO.md). Con `:has` de por medio, lo que se pinta lleva nombre: una clase, un atributo o una etiqueta.
import { globSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const root = fileURLToPath(new URL('../', import.meta.url));

/** Parte por los separadores que no están dentro de paréntesis ni corchetes. */
function split(text: string, separator: RegExp): string[] {
  const out: string[] = [];
  let depth = 0;
  let from = 0;
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]!;
    if (ch === '(' || ch === '[') depth += 1;
    else if (ch === ')' || ch === ']') depth -= 1;
    else if (depth === 0 && separator.test(ch)) {
      out.push(text.slice(from, i));
      from = i + 1;
    }
  }
  out.push(text.slice(from));
  return out.map((s) => s.trim()).filter((s) => s !== '');
}

/** Lo que va entre los paréntesis que se abren en `at`. */
function inside(text: string, at: number): string {
  let depth = 0;
  for (let i = at; i < text.length; i += 1) {
    if (text[i] === '(') depth += 1;
    else if (text[i] === ')' && (depth -= 1) === 0) return text.slice(at + 1, i);
  }
  return text.slice(at + 1);
}

/** ¿El navegador sabe a qué elementos mirar solo por este tramo? */
function named(compound: string): boolean {
  for (let i = 0; i < compound.length; i += 1) {
    const ch = compound[i]!;
    if (ch === '.' || ch === '#' || ch === '[') return true;
    if (ch === ':') {
      const [, pseudo = '', opens] = /^::?([\w-]+)(\()?/.exec(compound.slice(i)) ?? [];
      if (pseudo === 'root') return true;
      if (opens === undefined) {
        i += compound.slice(i).match(/^::?[\w-]+/)![0].length - 1;
        continue;
      }
      const open = compound.indexOf('(', i);
      const args = inside(compound, open);
      if ((pseudo === 'is' || pseudo === 'where') && split(args, /,/).every((one) => named(split(one, /[\s>+~]/).at(-1)!))) return true;
      i = open + args.length + 1;
      continue;
    }
    if (/[a-z]/i.test(ch)) return true;
  }
  return false;
}

/** Selectores de una hoja, uno a uno (sin las reglas-at ni los pasos de un `@keyframes`). */
function selectors(css: string): string[] {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  return [...text.matchAll(/([^{};]+)\{/g)].map((m) => m[1]!.trim()).filter((s) => s !== '' && !s.startsWith('@')).flatMap((s) => split(s, /,/));
}

/**
 * Las que ya había y no se notan: medidas una a una al bajar por Movimientos (2026-12-24). La lista solo encoge: para
 * una nueva, ponle nombre a lo que pinta.
 */
const KNOWN = [
  'app/settings/settings.css: .shell-main--root > :is(.ajustes, :has(> .ajustes))',
  'features/capture/batch/many.css: .ui-sheet__body :has(> .bt)',
  'features/capture/capture.css: .cap-entry--keypad:has(.cap-photo) [data-shelf="category"] .ui-shelf__grid:has(> [aria-pressed="true"]:nth-child(n+4):not(.ui-shelf__item--more)) > :nth-child(3)',
  'features/capture/capture.css: .cap-entry--keypad:has(.cap-photo__note) [data-shelf="category"] .ui-shelf__grid:has(> [aria-pressed="true"]:nth-child(n+4):not(.ui-shelf__item--more)) > :nth-child(3)',
  'features/capture/capture.css: .cap-start ~ .cap-shelf .ui-shelf__grid:has(> :nth-child(n + 4)[aria-pressed="true"]) > :nth-child(3)',
  'features/reconcile/reconcile.css: .rec-line .ui-row__control > .rec-cat:has(.rec-cat__open) ~ *',
  'features/upcoming/upcoming.css: .up-gauge__say > :first-child:has(+ .up-gauge__day)',
  'features/upcoming/upcoming.css: .up-part:not(.up-card) .up-under .up-gauge__say > :first-child:not(.up-warn):has(+ .up-gauge__day)',
  'ui/primitives/fields.css: .ui-field__head + :not([data-bare], :has([data-bare]))',
];

const loose = (selector: string) => selector.includes(':has(') && !named(split(selector, /[\s>+~]/).at(-1) ?? '');

describe(':has() en las hojas de estilo', () => {
  it('reconoce lo que tiene nombre y lo que no', () => {
    expect(['.a:has(b) > *', '.a:has(b) > :last-child:nth-child(odd)', '.a + :not([x], :has([x]))', '.a:has(b) > :is(.c, :first-child)'].filter(loose)).toHaveLength(4);
    expect(['.a:has(b) > .c', '.a:has(b) > li:last-child', '.a:has(b) [data-x]', ':root:has(.a)', '.a:has(b)::after', '.a:has(b) > :is(.c, .d > em)'].filter(loose)).toEqual([]);
  });

  it('no hay ninguna nueva que deje sin nombre lo que pinta', () => {
    const found = globSync('**/*.css', { cwd: root }).flatMap((file) => selectors(readFileSync(root + file, 'utf8')).filter(loose).map((s) => `${file}: ${s}`));
    expect(found.sort()).toEqual(KNOWN);
  });
});
