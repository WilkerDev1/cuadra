import type { APIRoute } from 'astro';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import * as fontkit from 'fontkit';
import sharp from 'sharp';

// Imagen para compartir, dibujada al compilar con la letra y la marca de la app. El texto se convierte en trazos para
// que salga igual en cualquier máquina, tenga o no la fuente instalada.
const FOREST = '#123d27';
const LIME = '#cdee3f';
const PAPER = '#f1f6e6';

const file = resolve(process.cwd(), '../node_modules/@fontsource-variable/archivo/files/archivo-latin-wdth-normal.woff2');

function line(text: string, x: number, y: number, size: number, wght: number, wdth: number, fill: string): string {
  const font = fontkit.create(readFileSync(file));
  if (!('getVariation' in font)) throw new Error('La letra del sitio no es variable');
  const face = font.getVariation({ wght, wdth });
  const run = face.layout(text);
  let advance = 0;
  const glyphs = run.glyphs.map((glyph, i) => {
    const d = glyph.path.toSVG();
    const at = advance + (run.positions[i]?.xOffset ?? 0);
    advance += run.positions[i]?.xAdvance ?? 0;
    return `<path transform="translate(${at} 0)" d="${d}"/>`;
  });
  const scale = size / face.unitsPerEm;
  return `<g transform="translate(${x} ${y}) scale(${scale} ${-scale})" fill="${fill}">${glyphs.join('')}</g>`;
}

export const GET: APIRoute = async () => {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="${FOREST}"/>
    <rect x="96" y="104" width="112" height="112" fill="${LIME}" stroke="${PAPER}" stroke-width="15"/>
    ${line('Cuadra', 84, 392, 188, 820, 112, PAPER)}
    ${line('Tu libro de caja,', 92, 484, 58, 560, 100, PAPER)}
    ${line('al día y sin enredos.', 92, 554, 58, 560, 100, PAPER)}
  </svg>`;
  const png = await sharp(Buffer.from(svg)).png({ palette: true }).toBuffer();
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
