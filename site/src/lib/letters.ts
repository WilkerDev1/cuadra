import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as fontkit from 'fontkit';

const file = resolve(process.cwd(), '../node_modules/@fontsource-variable/radio-canada/files/radio-canada-latin-wdth-normal.woff2');

export interface Outline {
  /** Cada letra con su avance. Unidades de la fuente, con la Y hacia arriba. */
  glyphs: { x: number; d: string }[];
  width: number;
  /** Lo que ocupa la tinta, sin los márgenes de la primera y la última letra. */
  ink: { left: number; right: number; top: number; bottom: number };
  em: number;
}

/** Texto en trazos, con la letra de la app: sale igual en cualquier máquina y se puede medir por la tinta. */
export function outline(text: string, wght: number, wdth: number, tracking = 0): Outline {
  const font = fontkit.create(readFileSync(file));
  if (!('getVariation' in font)) throw new Error('La letra del sitio no es variable');
  const face = font.getVariation({ wght, wdth });
  const run = face.layout(text);
  const ink = { left: Infinity, right: -Infinity, top: -Infinity, bottom: Infinity };
  let width = 0;
  const glyphs = run.glyphs.map((glyph, i) => {
    const x = Math.round(width + (run.positions[i]?.xOffset ?? 0));
    width += (run.positions[i]?.xAdvance ?? 0) + tracking * face.unitsPerEm;
    const { minX, maxX, minY, maxY } = glyph.path.bbox;
    if (Number.isFinite(minX)) {
      ink.left = Math.min(ink.left, x + minX);
      ink.right = Math.max(ink.right, x + maxX);
      ink.top = Math.max(ink.top, maxY);
      ink.bottom = Math.min(ink.bottom, minY);
    }
    return { x, d: glyph.path.toSVG().replace(/-?\d+\.\d+/g, (n) => String(Math.round(Number(n)))) };
  });
  return { glyphs, width, ink, em: face.unitsPerEm };
}
