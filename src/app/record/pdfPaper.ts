// Un PDF que puede ser una factura electrónica. Primero su texto, que es barato; solo si puede serlo (una o dos hojas, y lo
// dice o casi no trae letras) se dibuja y se busca el QR en el dibujo. Cada archivo se mira una vez: lo que vio «Traer
// datos» le sirve a «Nuevo» sin volver a dibujar ni a pedir la contraseña.
import { isEcfLink, MAX_INVOICE_PAGES, mightBeEcf, type IsoDate, type PdfText } from '../../core';
import { withPdf } from '../data/pdf';
import { readQrIn } from '../data/qr';

/** Lo que se sabe de un PDF después de mirarlo. */
export interface PdfLook {
  /** El texto de sus hojas, solo si es corto. */
  pages: PdfText[][];
  /** Los QR de sus hojas, solo si podía ser una factura. */
  codes: readonly string[];
  /** Cómo se ve: sus dos hojas, o la primera de un papel largo. null si no se pudo dibujar. */
  picture: Blob | null;
  /** El lector de QR no llegó a cargarse: la primera vez sin conexión en el navegador. */
  qrMissing: boolean;
}

export const isPdf = (file: { type: string; name?: string }): boolean =>
  file.type === 'application/pdf' || ((file.type === '' || file.type === 'application/octet-stream') && /\.pdf$/i.test(file.name ?? ''));

const looks = new WeakMap<File, Promise<PdfLook>>();

const bytesOf = async (file: Blob): Promise<Uint8Array> => new Uint8Array(await file.arrayBuffer());

/** Una hoja debajo de otra, en un solo dibujo. */
function stacked(sheets: readonly HTMLCanvasElement[]): HTMLCanvasElement {
  if (sheets.length === 1) return sheets[0]!;
  const width = Math.max(...sheets.map((sheet) => sheet.width));
  const canvas = Object.assign(document.createElement('canvas'), { width, height: sheets.reduce((n, sheet) => n + sheet.height, 0) });
  const context = canvas.getContext('2d')!;
  context.fillStyle = '#fff';
  context.fillRect(0, 0, canvas.width, canvas.height);
  let top = 0;
  for (const sheet of sheets) {
    context.drawImage(sheet, (width - sheet.width) / 2, top);
    top += sheet.height;
    sheet.width = sheet.height = 0;
  }
  return canvas;
}

/** Dibuja el papel y, si puede ser una factura, busca los QR en el dibujo. */
async function seen(bytes: Uint8Array, password: string | undefined, maybe: boolean): Promise<Pick<PdfLook, 'codes' | 'picture' | 'qrMissing'>> {
  const sheet = await withPdf(bytes, password, true, async (doc) => {
    const sheets: HTMLCanvasElement[] = [];
    const count = doc.pageCount > MAX_INVOICE_PAGES ? 1 : doc.pageCount;
    for (let n = 1; n <= count; n++) sheets.push(await doc.draw(n));
    return stacked(sheets);
  });
  let codes: string[] = [];
  let qrMissing = false;
  if (maybe) {
    try {
      codes = await readQrIn(await createImageBitmap(sheet));
    } catch {
      qrMissing = true;
    }
  }
  const picture = await new Promise<Blob | null>((resolve) => sheet.toBlob(resolve, 'image/webp', 0.85));
  // Un lienzo suelto retiene su memoria hasta que pasa el recolector.
  sheet.width = sheet.height = 0;
  return { codes, picture, qrMissing };
}

/** Si el dibujo falla el papel sigue valiendo: se queda sin imagen. */
const drawn = (bytes: Uint8Array, password: string | undefined, maybe: boolean) =>
  seen(bytes, password, maybe).catch(() => ({ codes: [] as string[], picture: null, qrMissing: maybe }));

function remember(file: File, look: Promise<PdfLook>): Promise<PdfLook> {
  looks.set(file, look);
  look.catch(() => looks.delete(file));
  return look;
}

/** Cuánto tardó cada parte, para medirlo desde fuera (`performance.getEntriesByName`). */
const took = (step: 'decide' | 'read', start: number): void => void performance.measure(`cuadra:pdf:${step}`, { start });

/**
 * Lo que hay en el PDF. Falla si pide contraseña, no es esa o está dañado; en ese caso se puede volver a llamar con la
 * contraseña, que no se guarda.
 */
export function lookAtPdf(file: File, today: IsoDate, password?: string): Promise<PdfLook> {
  return looks.get(file) ?? remember(file, (async () => {
    const start = performance.now();
    const bytes = await bytesOf(file);
    // Solo el texto, sin fuentes ni hilo de dibujo. De un papel largo no hace falta ninguno.
    const pages = await withPdf(bytes, password, false, async (doc) => {
      const out: PdfText[][] = [];
      if (doc.pageCount <= MAX_INVOICE_PAGES) for (let n = 1; n <= doc.pageCount; n++) out.push(await doc.text(n));
      return out;
    });
    const maybe = mightBeEcf(pages, today);
    took('decide', start);
    const read = performance.now();
    const rest = await drawn(bytes, password, maybe);
    took('read', read);
    return { pages, ...rest };
  })());
}

/**
 * Para «Traer datos», que ya leyó el texto: ¿es la factura de un gasto y no un estado de cuenta? Un papel largo sale de
 * aquí sin haber costado nada.
 */
export async function invoiceInPages(file: File, bytes: Uint8Array, pages: PdfText[][], today: IsoDate, password?: string): Promise<boolean> {
  const start = performance.now();
  const maybe = mightBeEcf(pages, today);
  took('decide', start);
  if (!maybe) return false;
  const look = await remember(file, drawn(bytes, password, true).then((rest) => ({ pages, ...rest })));
  took('read', start);
  return look.codes.some(isEcfLink);
}

const pictures = new WeakMap<Blob, Promise<Blob | null>>();

/** Cómo se ve un PDF ya adjunto. null si no se puede dibujar (pide contraseña o está dañado). */
export function pdfPicture(file: Blob): Promise<Blob | null> {
  let picture = pictures.get(file);
  if (picture === undefined) {
    picture = bytesOf(file)
      .then((bytes) => seen(bytes, undefined, false))
      .then((look) => look.picture, () => null);
    pictures.set(file, picture);
  }
  return picture;
}
