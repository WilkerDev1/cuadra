// Texto plegado: minúsculas y sin tildes, con LAS MISMAS posiciones que el original, para que cada dato señale el
// trozo exacto de donde salió.
import type { Span } from './types';

/** Minúsculas sin tildes, unidad a unidad (misma longitud). Los espacios raros pasan a espacio y «−» a «-». */
export function fold(nfc: string): string {
  let out = '';
  for (const ch of nfc.split('')) {
    if (ch === '\n') out += '\n';
    else if (/\s/.test(ch)) out += ' ';
    else if (ch === '−') out += '-';
    else out += (ch.normalize('NFD')[0] ?? ch).toLowerCase()[0] ?? ch;
  }
  return out;
}

export const overlaps = (a: Span, b: Span): boolean => a.start < b.end && b.start < a.end;
export const touchesAny = (s: Span, list: readonly Span[]): boolean => list.some((x) => overlaps(s, x));
export const spanOf = (m: RegExpMatchArray, base = 0): Span => ({ start: base + (m.index ?? 0), end: base + (m.index ?? 0) + m[0].length });

/** Alarga un trozo hacia atrás con lo que case `re` (que debe terminar en `$`) justo antes. */
export function extendBack(text: string, s: Span, re: RegExp, from = 0): Span {
  const m = re.exec(text.slice(Math.max(from, s.start - 48), s.start));
  return m === null || m[0] === '' ? s : { start: s.start - m[0].length, end: s.end };
}

export interface Token extends Span {
  text: string;
}

export function tokenize(folded: string, within: Span = { start: 0, end: folded.length }): Token[] {
  return [...folded.slice(within.start, within.end).matchAll(/[a-z0-9]+/g)].map((m) => ({ ...spanOf(m, within.start), text: m[0] }));
}
