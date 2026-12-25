// Un PDF pequeño, sin biblioteca: letra Helvetica (la trae todo lector), rayas, cajas y fotos JPEG. El texto queda como
// texto: se busca, se copia y no pesa. Puro; las imágenes llegan ya en JPEG (`images.ts`).
import { textWidth, winAnsi } from './metrics';
import { INK, PAGE, type Ink, type Mark, type Paper } from './paper';

export interface JpegImage {
  bytes: Uint8Array;
  width: number;
  height: number;
}

const n = (value: number): string => String(Math.round(value * 100) / 100);
const hex = (bytes: readonly number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
/** Texto de los datos del archivo: UTF-16 con su marca. */
const utf16 = (value: string): string => `<feff${[...Array(value.length).keys()].map((i) => value.charCodeAt(i).toString(16).padStart(4, '0')).join('')}>`;
const rgb = (ink: Ink): string => [1, 3, 5].map((i) => n(Number.parseInt(INK[ink].slice(i, i + 2), 16) / 255)).join(' ');

/** En el PDF la vertical crece hacia arriba. */
const up = (y: number): number => PAGE.height - y;

function draw(mark: Mark, imageName: (src: string) => string | null): string {
  switch (mark.type) {
    case 'text': {
      if (mark.text === '') return '';
      const x = mark.align === 'end' ? mark.x - textWidth(mark.text, mark.size, mark.bold) : mark.x;
      return `BT /${mark.bold ? 'B' : 'R'} ${n(mark.size)} Tf ${rgb(mark.ink)} rg ${n(x)} ${n(up(mark.y))} Td <${hex(winAnsi(mark.text))}> Tj ET\n`;
    }
    case 'rule':
      return `${rgb(mark.ink)} RG ${n(mark.weight)} w ${n(mark.x1)} ${n(up(mark.y))} m ${n(mark.x2)} ${n(up(mark.y))} l S\n`;
    case 'box':
      return `${rgb(mark.ink)} rg ${n(mark.x)} ${n(up(mark.y + mark.height))} ${n(mark.width)} ${n(mark.height)} re f\n`;
    case 'image': {
      const name = imageName(mark.src);
      return name === null ? '' : `q ${n(mark.width)} 0 0 ${n(mark.height)} ${n(mark.x)} ${n(up(mark.y + mark.height))} cm /${name} Do Q\n`;
    }
  }
}

export function paperPdf(paper: Paper, images: ReadonlyMap<string, JpegImage> = new Map()): Uint8Array<ArrayBuffer> {
  const chunks: Uint8Array[] = [];
  const offsets: number[] = [];
  let length = 0;
  const put = (part: string | Uint8Array) => {
    const bytes = typeof part === 'string' ? Uint8Array.from(part, (c) => c.charCodeAt(0) & 0xff) : part;
    chunks.push(bytes);
    length += bytes.length;
  };
  const object = (id: number, dict: string, stream?: string | Uint8Array) => {
    offsets[id] = length;
    put(`${id} 0 obj\n${dict}\n`);
    if (stream !== undefined) {
      put('stream\n');
      put(stream);
      put('\nendstream\n');
    }
    put('endobj\n');
  };

  // 1 catálogo, 2 hojas, 3 y 4 letras, 5 datos; luego las fotos y, por hoja, la hoja y lo que lleva.
  const photos = [...images];
  const firstPage = 6 + photos.length;
  const pageId = (i: number) => firstPage + i * 2;
  const nameOf = (src: string) => {
    const at = photos.findIndex(([key]) => key === src);
    return at < 0 ? null : `I${at}`;
  };
  const xobjects = photos.length === 0 ? '' : ` /XObject << ${photos.map((_, i) => `/I${i} ${6 + i} 0 R`).join(' ')} >>`;

  put('%PDF-1.4\n%\xe2\xe3\xcf\xd3\n');
  object(1, '<< /Type /Catalog /Pages 2 0 R /Lang (es-DO) /ViewerPreferences << /DisplayDocTitle true >> >>');
  object(2, `<< /Type /Pages /Count ${paper.pages.length} /Kids [${paper.pages.map((_, i) => `${pageId(i)} 0 R`).join(' ')}] >>`);
  object(3, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>');
  object(4, '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>');
  object(5, `<< /Title ${utf16(paper.title)} /Creator ${utf16('Cuadra')} >>`);
  photos.forEach(([, p], i) =>
    object(6 + i, `<< /Type /XObject /Subtype /Image /Width ${p.width} /Height ${p.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${p.bytes.length} >>`, p.bytes),
  );
  paper.pages.forEach((marks, i) => {
    const content = marks.map((m) => draw(m, nameOf)).join('');
    object(pageId(i), `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${PAGE.width} ${PAGE.height}] /Resources << /Font << /R 3 0 R /B 4 0 R >>${xobjects} >> /Contents ${pageId(i) + 1} 0 R >>`);
    object(pageId(i) + 1, `<< /Length ${content.length} >>`, content);
  });

  const count = firstPage + paper.pages.length * 2;
  const table = length;
  put(`xref\n0 ${count}\n0000000000 65535 f \n`);
  for (let id = 1; id < count; id += 1) put(`${String(offsets[id]).padStart(10, '0')} 00000 n \n`);
  put(`trailer\n<< /Size ${count} /Root 1 0 R /Info 5 0 R >>\nstartxref\n${table}\n%%EOF\n`);

  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}
