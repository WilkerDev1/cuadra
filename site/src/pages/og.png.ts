import type { APIRoute } from 'astro';
import sharp from 'sharp';
import { outline } from '../lib/letters';

// Imagen para compartir: el hero ya cuadrado. Se dibuja al compilar con la letra de la app, y el texto se convierte en
// trazos para que salga igual en cualquier máquina, tenga o no la fuente instalada.
const FOREST = '#00391e';
const RULE = '#1a5a38';
const LIME = '#c6fc50';
const PAPER = '#f0f5ee';
const INK = '#002612';
const CELL = 70;

interface Line {
  svg: (x: number, y: number, fill: string) => string;
  width: number;
}

function line(text: string, size: number, wght: number, wdth: number, tracking = 0): Line {
  const { glyphs, width, em } = outline(text, wght, wdth, tracking);
  const scale = size / em;
  const paths = glyphs.map(({ x, d }) => `<path transform="translate(${x} 0)" d="${d}"/>`).join('');
  return {
    svg: (x, y, fill) => `<g transform="translate(${x} ${y}) scale(${scale} ${-scale})" fill="${fill}">${paths}</g>`,
    width: width * scale,
  };
}

export const GET: APIRoute = async () => {
  const rules = [
    ...Array.from({ length: 17 }, (_, i) => `M${i * CELL + 5} 0V630`),
    ...Array.from({ length: 9 }, (_, i) => `M0 ${i * CELL + 35}H1200`),
  ].join('');
  const first = line('Que todo', 168, 700, 100, -0.035);
  const second = line('cuadre.', 210, 700, 100, -0.035);
  const what = line('La libreta de tu dinero.', 54, 700, 100, -0.02);
  const seal = line('Cuadra', 53, 700, 80, -0.01);
  // El sello ocupa cuatro cuadros exactos de la cuadrícula.
  const [sealX, sealY, side] = [CELL * 12 + 5, CELL * 5 + 35, CELL * 3];
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1200" height="630">
    <rect width="1200" height="630" fill="${FOREST}"/>
    <path d="${rules}" stroke="${RULE}" stroke-width="2"/>
    ${first.svg(72, 208, PAPER)}
    <rect x="75" y="403" width="${second.width - 8}" height="25" fill="${LIME}"/>
    ${second.svg(72, 388, PAPER)}
    ${what.svg(76, 530, PAPER)}
    <rect x="${sealX}" y="${sealY}" width="${side}" height="${side}" fill="${LIME}" stroke="${INK}" stroke-width="16"/>
    ${seal.svg(sealX + (side - seal.width) / 2, sealY + side / 2 + 17, INK)}
  </svg>`;
  const png = await sharp(Buffer.from(svg)).png({ palette: true }).toBuffer();
  return new Response(new Uint8Array(png), { headers: { 'Content-Type': 'image/png' } });
};
