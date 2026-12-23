// Un papel es una lista de marcas en puntos (1/72 de pulgada) sobre hojas de tamaño carta. Lo mismo se pinta en la pantalla
// (`PaperView`), sale por la impresora y se guarda en PDF (`paperPdf`): no hay tres maquetaciones que puedan discrepar.
import { printable } from './metrics';

/** Carta, la hoja que se usa en el país. */
export const PAGE = { width: 612, height: 792 } as const;

/** Tinta sobre papel blanco: no sigue el tema de la pantalla. */
export const INK = { ink: '#191c18', soft: '#5a5f57', line: '#c9cdc4', wash: '#f2f4ee' } as const;
export type Ink = keyof typeof INK;

export type Mark =
  /** `y` es la línea de base. */
  | { type: 'text'; x: number; y: number; text: string; size: number; bold: boolean; align: 'start' | 'end'; ink: Ink }
  | { type: 'rule'; x1: number; x2: number; y: number; weight: number; ink: Ink }
  | { type: 'box'; x: number; y: number; width: number; height: number; ink: Ink }
  | { type: 'image'; x: number; y: number; width: number; height: number; src: string };

export interface Paper {
  /** El título del archivo: «Factura 43». */
  title: string;
  pages: Mark[][];
}

export interface TextStyle {
  size?: number;
  bold?: boolean;
  align?: 'start' | 'end';
  ink?: Ink;
}

/** Un texto, ya con las letras que se pueden imprimir. */
export const text = (x: number, y: number, value: string, { size = 9.5, bold = false, align = 'start', ink = 'ink' }: TextStyle = {}): Mark => ({ type: 'text', x, y, text: printable(value), size, bold, align, ink });
export const rule = (x1: number, x2: number, y: number, weight = 0.6, ink: Ink = 'line'): Mark => ({ type: 'rule', x1, x2, y, weight, ink });

/** Ancho y alto de una imagen PNG o JPEG que viene en un `data:`. null: no se sabe leer. */
export function imageSize(dataUrl: string): { width: number; height: number } | null {
  const m = /^data:image\/[\w+.-]+;base64,(.+)$/.exec(dataUrl);
  if (m === null) return null;
  let b: Uint8Array;
  try {
    b = Uint8Array.from(atob(m[1]!), (c) => c.charCodeAt(0));
  } catch {
    return null;
  }
  const u16 = (i: number) => (b[i]! << 8) | b[i + 1]!;
  if (b[0] === 0x89 && b[1] === 0x50 && b.length > 24) return { width: u16(18), height: u16(22) };
  if (b[0] !== 0xff || b[1] !== 0xd8) return null;
  for (let i = 2; i + 9 < b.length; ) {
    if (b[i] !== 0xff) return null;
    const marker = b[i + 1]!;
    // SOF0 a SOF15, menos DHT, JPG y DAC.
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) return { width: u16(i + 7), height: u16(i + 5) };
    i += 2 + u16(i + 2);
  }
  return null;
}
