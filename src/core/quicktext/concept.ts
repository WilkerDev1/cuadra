// El concepto es lo que queda del texto al quitar lo ya entendido, sin conectores sueltos.
import { MAX_DESCRIPTION_LENGTH } from '../services/validation';
import { fold } from './text';
import type { Span } from './types';

const TRAILING = /(?:^|[\s,.;:(])(?:de|del|con|en|por|para|a|al|el|la|los|las|un|una|y|e|desde|hacia|son|es|fue|fueron|eran|total|monto|importe|valor|que|como|unos|unas|=)$/;
const LEADING = /^(?:de|del|por|en|para|a|al|con|y|el|la|los|las|un|una|unos|unas|que|fue|son|=)(?=\s|$)\s*/;
const FILLER = /^(?:(?:por favor|favor(?: de)?|oye|hola|anota(?:r|me)?|apunta(?:r|me)?|registra(?:r|me)?|agrega(?:r|me)?|nota)(?![a-z])[\s,:]*)+(?:que\s+)?/;
const EDGE_START = /^[\s,.;:|/\\=>+)\]*•–—-]+/;
const EDGE_END = /[\s,.;:|/\\=<+([*•–—-]+$/;

interface Piece {
  text: string;
  folded: string;
}

function cut(p: Piece, from: number, to = p.text.length): Piece {
  return { text: p.text.slice(from, to), folded: p.folded.slice(from, to) };
}

function tidy(p: Piece, first: boolean, beforeGap: boolean): Piece {
  let out = p;
  for (let changed = true; changed; ) {
    const size = out.text.length;
    const a = EDGE_START.exec(out.folded);
    if (a !== null) out = cut(out, a[0].length);
    const b = EDGE_END.exec(out.folded);
    if (b !== null) out = cut(out, 0, out.text.length - b[0].length);
    if (first) {
      const lead = FILLER.exec(out.folded) ?? LEADING.exec(out.folded);
      if (lead !== null) out = cut(out, lead[0].length);
    }
    if (beforeGap) {
      const t = TRAILING.exec(out.folded);
      if (t !== null) out = cut(out, 0, out.text.length - t[0].length);
    }
    changed = out.text.length !== size;
  }
  return out;
}

/** Primera letra en mayúscula; el resto, como se escribió. */
export const sentence = (s: string): string => s.replace(/^\p{L}/u, (c) => c.toUpperCase());

/** `text` y `folded` van a la par (misma longitud). Devuelve el concepto y los trozos que lo forman. */
export function buildConcept(text: string, folded: string, within: Span, consumed: readonly Span[]): { value: string; spans: Span[] } | null {
  const gaps = [...consumed].filter((s) => s.end > within.start && s.start < within.end).sort((a, b) => a.start - b.start);
  const pieces: Span[] = [];
  let at = within.start;
  for (const g of gaps) {
    if (g.start > at) pieces.push({ start: at, end: g.start });
    at = Math.max(at, g.end);
  }
  if (at < within.end) pieces.push({ start: at, end: within.end });

  const words: string[] = [];
  const spans: Span[] = [];
  for (const [i, s] of pieces.entries()) {
    const raw: Piece = { text: text.slice(s.start, s.end), folded: folded.slice(s.start, s.end) };
    const p = tidy(raw, words.length === 0, i < pieces.length - 1 || s.end < within.end);
    if (!/[\p{L}\d]/u.test(p.text)) continue;
    const start = s.start + raw.text.indexOf(p.text);
    words.push(p.text);
    spans.push({ start, end: start + p.text.length });
  }
  const value = sentence(words.join(' ').replace(/\s+/g, ' ').trim()).slice(0, MAX_DESCRIPTION_LENGTH).trim();
  return value === '' || !/\p{L}/u.test(value) ? null : { value, spans };
}

/** Palabras que cuentan al comparar conceptos. */
export function conceptWords(description: string): string[] {
  return fold(description.normalize('NFC')).match(/[a-z0-9]+/g)?.filter((w) => w.length > 2 && !/^(?:del|los|las|para|por|con|una|uno)$/.test(w)).map((w) => (w.length > 3 && w.endsWith('s') ? w.slice(0, -1) : w)) ?? [];
}
