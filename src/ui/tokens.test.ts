import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MORPHS, SPRINGS, colorTokens, renderTokens, springAt, springDuration } from '../../scripts/gen-tokens';

const read = (path: string) => readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
const css = read('./tokens.css');

/** Contraste WCAG 2 entre dos `#rrggbb`. */
function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const [r, g, bl] = [1, 3, 5].map((i) => {
      const c = parseInt(hex.slice(i, i + 2), 16) / 255;
      return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
    });
    return 0.2126 * r! + 0.7152 * g! + 0.0722 * bl!;
  };
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi! + 0.05) / (lo! + 0.05);
}

const SURFACES = ['surface', 'surface-dim', 'surface-container-lowest', 'surface-container-low', 'surface-container', 'surface-container-high', 'surface-container-highest'];
const FAMILIES = ['primary', 'secondary', 'tertiary', 'in', 'out', 'transfer', 'warn'];

describe('tokens.css', () => {
  it('coincide con lo que genera scripts/gen-tokens.ts (si falla: pnpm tokens)', () => {
    expect(renderTokens(css)).toBe(css);
  });

  it('no usa negro ni blanco puros', () => {
    expect(css).not.toMatch(/#000\b|#fff\b|#ffffff|#000000/i);
  });

  it('todo var(--x) apunta a un token definido', () => {
    const defined = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]));
    const used = [...css.matchAll(/var\((--[\w-]*\w)(?=[\s,)])/g)].map((m) => m[1]);
    expect(used.filter((name) => !defined.has(name))).toEqual([]);
  });

  it('el color de la barra del navegador es el de la página', () => {
    const page = colorTokens().find((t) => t.name === '--c-surface')!;
    const html = read('../../index.html');
    expect(html).toContain(`media="(prefers-color-scheme: light)" content="${page.light}"`);
    expect(html).toContain(`media="(prefers-color-scheme: dark)" content="${page.dark}"`);
    expect(read('../app/state/theme.ts')).toContain(`light: '${page.light}', dark: '${page.dark}'`);
    expect(read('../../vite.config.ts')).toContain(`theme_color: '${page.light}'`);
  });

  it('src/ui y el shell no usan nombres obsoletos', () => {
    const obsolete = css.slice(css.indexOf('OBSOLETOS'));
    const names = [...obsolete.matchAll(/(--[\w-]+)\s*:/g)].map((m) => m[1]!);
    expect(names.length).toBeGreaterThan(60);
    const sheets = ['./base.css', './primitives/primitives.css', './domain/domain.css', './charts/charts.css', '../app/shell/shell.css'];
    for (const sheet of sheets) {
      const used = new Set([...read(sheet).matchAll(/var\((--[\w-]*\w)(?=[\s,)])/g)].map((m) => m[1]!));
      expect(names.filter((n) => used.has(n)), sheet).toEqual([]);
    }
  });
});

describe('contraste', () => {
  const tokens = new Map(colorTokens().map((t) => [t.name.replace('--c-', ''), t]));
  for (const theme of ['light', 'dark'] as const) {
    const ratio = (fg: string, bg: string) => contrast(tokens.get(fg)![theme], tokens.get(bg)![theme]);
    const min = (value: number, pairs: ReadonlyArray<readonly [string, string]>) => {
      const bad = pairs.map(([fg, bg]) => `${fg} sobre ${bg}: ${ratio(fg, bg).toFixed(2)}`).filter((line) => Number(line.split(': ')[1]) < value);
      expect(bad).toEqual([]);
    };

    it(`texto ≥ 4,5:1 (${theme})`, () => {
      min(4.5, [
        ...['on-surface', 'on-surface-variant', ...FAMILIES].flatMap((fg) => SURFACES.map((bg) => [fg, bg] as const)),
        ...FAMILIES.flatMap((f) => [[`on-${f}`, f], [`on-${f}-container`, `${f}-container`]] as const),
        ['inverse-on-surface', 'inverse-surface'],
        ['inverse-primary', 'inverse-surface'],
        ['on-highlight', 'highlight'],
        ['on-highlight', 'highlight-press'],
        ['on-forest', 'forest'],
        ['on-forest', 'forest-high'],
        ['on-forest-variant', 'forest'],
        ['on-forest-variant', 'forest-high'],
      ]);
    });

    it(`con el color del espacio también se lee (${theme})`, () => {
      const of = (name: string) => tokens.get(name)![theme];
      const mix = (a: string, b: string, share: number) =>
        `#${[1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * share + parseInt(b.slice(i, i + 2), 16) * (1 - share)).toString(16).padStart(2, '0')).join('')}`;
      const bad: string[] = [];
      for (let n = 1; n <= 8; n += 1) {
        const primary = mix(of(`--tint-${n}`), of('on-surface'), 0.8);
        const pairs = [
          ...SURFACES.map((bg) => [primary, of(bg), bg] as const),
          [of('surface-container-lowest'), primary, 'botón'] as const,
          [of('on-surface'), of(`--tint-${n}-container`), 'elegido'] as const,
        ];
        for (const [fg, bg, what] of pairs) if (contrast(fg, bg) < 4.5) bad.push(`tinta ${n}, ${what}: ${contrast(fg, bg).toFixed(2)}`);
      }
      expect(bad).toEqual([]);
    });

    it(`contornos y gráficos ≥ 3:1 (${theme})`, () => {
      min(3, [
        ...SURFACES.map((bg) => ['outline', bg] as const),
        ...Array.from({ length: 8 }, (_, i) => [`--tint-${i + 1}`, 'surface-container'] as const),
        ['highlight', 'forest'],
      ]);
    });
  }
});

describe('resortes', () => {
  it('los espaciales rebotan un poco y los de efectos nunca se pasan', () => {
    for (const [name, [damping, stiffness]] of Object.entries(SPRINGS)) {
      const values = Array.from({ length: 400 }, (_, i) => springAt(damping, stiffness, i / 400));
      const peak = Math.max(...values);
      if (name.startsWith('spatial')) expect(peak).toBeGreaterThan(1.005);
      else expect(peak).toBeLessThanOrEqual(1);
      expect(Math.abs(1 - springAt(damping, stiffness, springDuration(damping, stiffness) / 1000))).toBeLessThan(0.006);
    }
  });

  it('rápido < normal < lento', () => {
    for (const kind of ['spatial', 'effects'] as const) {
      const [fast, normal, slow] = [`${kind}-fast`, kind, `${kind}-slow`].map((k) => springDuration(...(SPRINGS[k as keyof typeof SPRINGS] as unknown as [number, number])));
      expect(fast!).toBeLessThan(normal!);
      expect(normal!).toBeLessThan(slow!);
    }
  });
});

it('las figuras del indicador tienen los mismos puntos', () => {
  const counts = Object.values(MORPHS).map((p) => p.split(',').length);
  expect(new Set(counts).size).toBe(1);
});
