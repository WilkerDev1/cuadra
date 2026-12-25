// Genera las secciones calculadas de src/ui/tokens.css: colores (HCT), resortes (linear()) y formas del indicador.
// Uso: pnpm tokens        (reescribe el archivo)
// La prueba src/ui/tokens.test.ts falla si el archivo no coincide con lo que sale de aquí.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
// Fijada en 0.3.0: la 0.4.0 no se resuelve en Node (imports internos sin extensión).
import { Hct, TonalPalette, argbFromHex, hexFromArgb } from '@material/material-color-utilities';

// ── Color ──────────────────────────────────────────────────────────────────────────────

/** Semillas de la marca. Cambiar una y ejecutar `pnpm tokens` recalcula todo. */
export const SEEDS = {
  forest: '#0b3a21',
  lime: '#c6fc50',
  in: '#006e4c',
  out: '#bb2620',
  transfer: '#2c5fa8',
  warn: '#7d5200',
} as const;

const hueOf = (hex: string) => Hct.fromInt(argbFromHex(hex)).hue;
const palette = (hex: string, chroma: number) => TonalPalette.fromHueAndChroma(hueOf(hex), chroma);
const lime = Hct.fromInt(argbFromHex(SEEDS.lime));

const P = {
  primary: palette(SEEDS.forest, 40),
  secondary: palette(SEEDS.forest, 18),
  tertiary: palette(SEEDS.lime, 44),
  neutral: palette(SEEDS.forest, 6),
  neutralVariant: palette(SEEDS.forest, 9),
  highlight: palette(SEEDS.lime, lime.chroma),
  in: palette(SEEDS.in, 46),
  out: palette(SEEDS.out, 74),
  transfer: palette(SEEDS.transfer, 50),
  warn: palette(SEEDS.warn, 56),
};

type Role = readonly [name: string, pal: TonalPalette, light: number, dark: number];

/** color, sobre el color, contenedor y sobre el contenedor: los cuatro papeles de M3. El contenedor va más apagado. */
const family = (name: string, pal: TonalPalette, light: number, containerChroma = pal.chroma): Role[] => {
  const container = TonalPalette.fromHueAndChroma(pal.hue, containerChroma);
  return [
    [name, pal, light, 80],
    [`on-${name}`, pal, 99, 18],
    [`${name}-container`, container, 90, 28],
    [`on-${name}-container`, container, 18, 90],
  ];
};

export const ROLES: ReadonlyArray<readonly [title: string, roles: readonly Role[]]> = [
  ['Marca', [
    ...family('primary', P.primary, 28, 26),
    ...family('secondary', P.secondary, 36),
    ...family('tertiary', P.tertiary, 36, 40),
  ]],
  ['Superficies: `surface` es la página', [
    ['surface', P.neutral, 95.5, 6],
    ['surface-dim', P.neutral, 87, 4],
    ['surface-bright', P.neutral, 99, 23],
    ['surface-container-lowest', P.neutral, 99.4, 3.5],
    ['surface-container-low', P.neutral, 97.4, 10],
    ['surface-container', P.neutral, 93.5, 13],
    ['surface-container-high', P.neutral, 91.5, 17],
    ['surface-container-highest', P.neutral, 89, 22],
    ['on-surface', P.neutral, 10, 92],
    ['on-surface-variant', P.neutralVariant, 34, 78],
    ['outline', P.neutralVariant, 50, 60],
    ['outline-variant', P.neutralVariant, 82, 29],
    ['inverse-surface', P.neutral, 18, 91],
    ['inverse-on-surface', P.neutral, 95, 14],
    ['inverse-primary', P.primary, 82, 32],
  ]],
  ['Resaltador: solo relleno, igual en los dos temas', [
    ['highlight', P.highlight, lime.tone, lime.tone],
    ['highlight-press', P.highlight, lime.tone - 7, lime.tone - 7],
    ['on-highlight', P.primary, 12, 12],
  ]],
  ['Bosque: la pieza protagonista', [
    ['forest', P.primary, 20, 21],
    ['forest-high', P.primary, 28, 30],
    ['on-forest', P.neutral, 96, 96],
    ['on-forest-variant', P.secondary, 78, 78],
  ]],
  ['Dinero y avisos', [
    ...family('in', P.in, 37, 28),
    ...family('out', P.out, 40, 42),
    ...family('transfer', P.transfer, 40, 34),
    ...family('warn', P.warn, 38, 44),
  ]],
];

/** Ocho tintas de espacio y de opciones de lista: mismo tono, distinto matiz. */
const TINT_HUES: ReadonlyArray<readonly [hue: number, chroma: number]> = [
  [152, 34], [195, 32], [252, 38], [300, 38], [350, 38], [32, 44], [78, 40], [150, 8],
];

export interface ColorToken { name: string; light: string; dark: string }

const tone = (pal: TonalPalette, t: number) => hexFromArgb(Hct.from(pal.hue, pal.chroma, t).toInt());

export function colorTokens(): ColorToken[] {
  const roles = ROLES.flatMap(([, list]) => list.map(([name, pal, l, d]) => ({ name: `--c-${name}`, light: tone(pal, l), dark: tone(pal, d) })));
  const tints = TINT_HUES.flatMap(([hue, chroma], i) => {
    const pal = TonalPalette.fromHueAndChroma(hue, chroma);
    return [
      { name: `--tint-${i + 1}`, light: tone(pal, 46), dark: tone(pal, 74) },
      { name: `--tint-${i + 1}-container`, light: tone(pal, 90), dark: tone(pal, 29) },
    ];
  });
  return [...roles, ...tints];
}

const declare = ({ name, light, dark }: ColorToken) => `  ${name}: ${light === dark ? light : `light-dark(${light}, ${dark})`};`;

function colorBlock(): string {
  const all = new Map(colorTokens().map((t) => [t.name, t]));
  const out: string[] = [];
  for (const [title, roles] of ROLES) {
    out.push(`  /* ${title} */`, ...roles.map(([name]) => declare(all.get(`--c-${name}`)!)));
  }
  out.push('  /* Tintas de espacio y de opciones de lista */');
  for (const [name, t] of all) if (name.startsWith('--tint-')) out.push(declare(t));
  return `:root {\n${out.join('\n')}\n}`;
}

// ── Resortes ───────────────────────────────────────────────────────────────────────────

/** Esquema expresivo de Compose Material 3 (ExpressiveMotionTokens, Apache-2.0): amortiguación y rigidez, masa 1. */
export const SPRINGS = {
  'spatial-fast': [0.6, 800],
  spatial: [0.8, 380],
  'spatial-slow': [0.8, 200],
  'effects-fast': [1, 3800],
  effects: [1, 1600],
  'effects-slow': [1, 800],
} as const;

/** Posición del resorte (0 → 1) a los `t` segundos, desde el reposo. */
export function springAt(damping: number, stiffness: number, t: number): number {
  const w = Math.sqrt(stiffness);
  if (damping >= 1) return 1 - Math.exp(-w * t) * (1 + w * t);
  const wd = w * Math.sqrt(1 - damping * damping);
  return 1 - Math.exp(-damping * w * t) * (Math.cos(wd * t) + ((damping * w) / wd) * Math.sin(wd * t));
}

/** Milisegundos hasta que la distancia al destino ya no se ve (0,5 %), redondeados a decenas. */
export function springDuration(damping: number, stiffness: number): number {
  let last = 0;
  for (let ms = 0; ms <= 2000; ms += 1) if (Math.abs(1 - springAt(damping, stiffness, ms / 1000)) > 0.005) last = ms;
  return Math.ceil((last + 1) / 10) * 10;
}

const short = (n: number, digits: number) => String(Number(n.toFixed(digits))).replace(/^0\./, '.').replace(/^-0\./, '-.');

/** Puntos de `linear()`: los mínimos para que la curva no se aparte más de 0,4 % del resorte. */
function linearStops(damping: number, stiffness: number, ms: number): string {
  const f = (p: number) => (p >= 1 ? 1 : springAt(damping, stiffness, (p * ms) / 1000));
  const N = 200;
  const keep = new Set([0, N]);
  const split = (a: number, b: number): void => {
    let worst = 0;
    let at = -1;
    for (let i = a + 1; i < b; i += 1) {
      const line = f(a / N) + ((f(b / N) - f(a / N)) * (i - a)) / (b - a);
      const err = Math.abs(line - f(i / N));
      if (err > worst) [worst, at] = [err, i];
    }
    if (worst > 0.004 && at > 0) {
      keep.add(at);
      split(a, at);
      split(at, b);
    }
  };
  split(0, N);
  return [...keep]
    .sort((a, b) => a - b)
    .map((i) => (i === 0 || i === N ? short(f(i / N), 3) : `${short(f(i / N), 3)} ${short((i / N) * 100, 1)}%`))
    .join(', ');
}

/** Curva Bézier más parecida al resorte: respaldo para navegadores sin `linear()`. */
function bezierFit(damping: number, stiffness: number, ms: number): string {
  const target = (p: number) => springAt(damping, stiffness, (p * ms) / 1000);
  const bez = (a: number, b: number, u: number) => 3 * (1 - u) ** 2 * u * a + 3 * (1 - u) * u * u * b + u ** 3;
  const cost = ([x1, y1, x2, y2]: number[]) => {
    let sum = 0;
    for (let i = 1; i < 40; i += 1) {
      const u = i / 40;
      sum += (bez(y1!, y2!, u) - target(bez(x1!, x2!, u))) ** 2;
    }
    return sum;
  };
  let best = [0.3, 1, 0.3, 1];
  let bestCost = cost(best);
  for (let step = 0.32; step > 0.004; step /= 2) {
    for (let moved = true; moved; ) {
      moved = false;
      for (let k = 0; k < 4; k += 1) {
        for (const dir of [-step, step]) {
          const next = [...best];
          next[k] = next[k]! + dir;
          if ((k % 2 === 0 || damping >= 1) && (next[k]! < 0 || next[k]! > 1)) continue;
          const c = cost(next);
          if (c < bestCost - 1e-9) [best, bestCost, moved] = [next, c, true];
        }
      }
    }
  }
  return `cubic-bezier(${best.map((n) => short(n, 2)).join(', ')})`;
}

function springBlock(): string {
  const rows = Object.entries(SPRINGS).map(([name, [damping, stiffness]]) => {
    const ms = springDuration(damping, stiffness);
    return { name, ms, damping, stiffness, linear: linearStops(damping, stiffness, ms), bezier: bezierFit(damping, stiffness, ms) };
  });
  const lines = [
    ':root {',
    ...rows.flatMap((r) => [
      `  --dur-${r.name}: ${r.ms}ms;  /* amortiguación ${r.damping}, rigidez ${r.stiffness} */`,
      `  --ease-${r.name}: ${r.bezier};`,
      `  --motion-${r.name}: var(--dur-${r.name}) var(--ease-${r.name});`,
    ]),
    '}',
    '@supports (transition-timing-function: linear(0, 1)) {',
    '  :root {',
    ...rows.map((r) => `    --ease-${r.name}: linear(${r.linear});`),
    '  }',
    '}',
  ];
  return lines.join('\n');
}

// ── Formas del indicador de carga ──────────────────────────────────────────────────────

const POINTS = 48;

/** Contorno de una forma en polares: radio (0–1) según el ángulo. Todas tienen los mismos puntos, así se transforman. */
function outline(radius: (a: number) => number, turn = 0): string {
  const pts = Array.from({ length: POINTS }, (_, i) => {
    const a = (i / POINTS) * 2 * Math.PI;
    const r = radius(a + turn) * 50;
    return `${short(50 + r * Math.cos(a), 1)}% ${short(50 + r * Math.sin(a), 1)}%`;
  });
  return `polygon(${pts.join(', ')})`;
}

const superellipse = (n: number, scale: number) => (a: number) => scale * (Math.abs(Math.cos(a)) ** n + Math.abs(Math.sin(a)) ** n) ** (-1 / n);
const petals = (count: number, depth: number, scale: number) => (a: number) => scale * (1 - depth + depth * Math.cos(count * a));

/** El sello (cuadrado), y las figuras por las que pasa antes de volver a cuadrar. */
export const MORPHS: Record<string, string> = {
  square: outline(superellipse(7, 0.8)),
  clover: outline(petals(4, 0.11, 0.98), Math.PI / 4),
  cookie: outline(petals(8, 0.06, 0.96)),
  pill: outline((a) => 0.62 / Math.sqrt((Math.cos(a) / 1.5) ** 2 + (Math.sin(a) / 1) ** 2)),
};

function morphBlock(): string {
  return `:root {\n${Object.entries(MORPHS).map(([k, v]) => `  --morph-${k}: ${v};`).join('\n')}\n}`;
}

// ── Escritura ──────────────────────────────────────────────────────────────────────────

const SECTIONS: Record<string, () => string> = { color: colorBlock, resortes: springBlock, formas: morphBlock };

/** Sustituye lo que hay entre `gen:inicio x` y `gen:fin x` en la hoja de tokens. */
export function renderTokens(css: string): string {
  let out = css;
  for (const [name, build] of Object.entries(SECTIONS)) {
    const re = new RegExp(`(/\\* gen:inicio ${name}\\b[^*]*\\*/\\n)[\\s\\S]*?(/\\* gen:fin ${name} \\*/)`);
    if (!re.test(out)) throw new Error(`Falta la sección «${name}» en tokens.css`);
    out = out.replace(re, (_, open: string, close: string) => `${open}${build()}\n${close}`);
  }
  return out;
}

export const TOKENS_FILE = fileURLToPath(new URL('../src/ui/tokens.css', import.meta.url));

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(TOKENS_FILE, renderTokens(readFileSync(TOKENS_FILE, 'utf8')));
  console.log('tokens.css al día');
}
