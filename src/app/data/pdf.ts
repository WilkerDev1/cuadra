// Abre un PDF, saca su texto con el sitio de cada trozo y, si hace falta verlo, dibuja sus hojas. pdf.js se descarga la
// primera vez que hace falta y trabaja en sus propios hilos: nada sale del aparato y la pantalla no se para. Qué dice el
// papel lo entienden core/statements/pdf.ts y core/fiscal/do/ecf/paper.ts.
//
// La compilación «legacy» no es por navegadores viejos: la moderna usa funciones que el WebView de Android aún no trae.
import { fileInvalid, hasText, type PdfText } from '../../core';
import type { PDFDocumentLoadingTask, PDFWorker } from 'pdfjs-dist';
import openjpegUrl from 'pdfjs-dist/wasm/openjpeg.wasm?url';
import jbig2Url from 'pdfjs-dist/wasm/jbig2.wasm?url';
import rendererUrl from './pdf.renderer.worker.ts?worker&url';
import workerUrl from './pdf.worker.ts?worker&url';
import { keepForLater } from './readers';

/** Un extracto de un año no llega; más es un libro escaneado o un archivo hecho para colgar. */
export const MAX_PDF_PAGES = 400;
export const MAX_PDF_BYTES = 25 * 1024 * 1024;
/** Ancho al que se dibuja una hoja: el QR de una factura queda con puntos de sobra y la letra se lee. */
const DRAW_WIDTH = 1_700;
/** Una tira de caja estrecha no se agranda sin fin, ni un cartel ocupa toda la memoria. */
const DRAW_PIXELS = 6_000_000;

/**
 * Lo que pdf.js pide para dibujar la imagen de un escáner (CCITT, JBIG2 y JPEG 2000). Sin ello, la hoja sale en blanco.
 * Sale de la propia app: nada se pide fuera.
 */
const DECODERS: Readonly<Record<string, string>> = { 'jbig2.wasm': jbig2Url, 'openjpeg.wasm': openjpegUrl };
class OwnDecoders {
  async fetch({ filename }: { filename: string }): Promise<Uint8Array> {
    const url = DECODERS[filename];
    const answer = url === undefined ? null : await fetch(url);
    if (answer?.ok !== true) throw new Error(`sin ${filename}`);
    return new Uint8Array(await answer.arrayBuffer());
  }
}

type PdfJs = typeof import('pdfjs-dist');

/** Deja el lector en el aparato, para que el primer PDF se abra también sin conexión. */
export const keepPdfReader = (): void => keepForLater('pdf', async () => {
  await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), ...[workerUrl, rendererUrl, jbig2Url, openjpegUrl].map((url) => fetch(url))]);
});

async function openWorker(lib: PdfJs): Promise<{ worker: PDFWorker; port: Worker } | null> {
  if (typeof Worker === 'undefined') return null;
  // Un `Worker` nuestro y no el que pdf.js haría de un blob: la CSP solo admite los archivos de la propia app.
  const port = new Worker(workerUrl, { type: 'module' });
  return { worker: lib.PDFWorker.create({ port }), port };
}

export interface PdfDoc {
  pageCount: number;
  /** El texto de la hoja `n`, desde 1, tal como se ve. */
  text(n: number): Promise<PdfText[]>;
  /** La hoja `n` dibujada, derecha. Solo si se abrió para dibujar. */
  draw(n: number): Promise<HTMLCanvasElement>;
}

/**
 * Abre el PDF, hace `work` con él y lo cierra. Falla con el motivo: hace falta contraseña, no es esa o está dañado. La
 * contraseña se usa aquí y se olvida. `draws`: además del texto se van a dibujar hojas.
 */
export async function withPdf<T>(bytes: Uint8Array, password: string | undefined, draws: boolean, work: (doc: PdfDoc) => Promise<T>): Promise<T> {
  if (bytes.length > MAX_PDF_BYTES) throw fileInvalid('too_large', { max: MAX_PDF_BYTES });
  const lib: PdfJs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  if (draws) lib.GlobalWorkerOptions.rendererSrc = rendererUrl;
  const own = await openWorker(lib);
  let task: PDFDocumentLoadingTask | null = null;
  try {
    task = lib.getDocument({
      data: bytes.slice(),
      ...(own === null ? {} : { worker: own.worker }),
      ...(password === undefined ? {} : { password }),
      // Nada de formularios ni de nada que pedir fuera. Para leer el texto, tampoco fuentes ni hilo de dibujo; para
      // dibujar, las del papel y, si no las trae dentro, las del aparato.
      ...(draws
        ? { disableFontFace: false, useSystemFonts: true, maxImageSize: 40_000_000, useWasm: true, BinaryDataFactory: OwnDecoders }
        : { disableFontFace: true, useSystemFonts: false, disableWorkerRendering: true, useWasm: false }),
      useWorkerFetch: false,
      isImageDecoderSupported: false,
      stopAtErrors: false,
      verbosity: 0,
    });
    const doc = await task.promise;
    if (doc.numPages > MAX_PDF_PAGES) throw fileInvalid('too_large', { pages: doc.numPages, maxPages: MAX_PDF_PAGES });
    return await work({
      pageCount: doc.numPages,
      async text(n) {
        const page = await doc.getPage(n);
        const { transform } = page.getViewport({ scale: 1 });
        const content = await page.getTextContent();
        const items: PdfText[] = [];
        for (const item of content.items) {
          if (!('str' in item) || item.str.trim() === '') continue;
          // De las coordenadas del texto a las de la hoja tal como se ve, también si la página está girada.
          const [a, b, , , e, f] = lib.Util.transform(transform, item.transform) as [number, number, number, number, number, number];
          // Lo que va de lado (un sello en el margen) no es parte de ninguna tabla.
          if (Math.abs(b) > Math.abs(a)) continue;
          items.push({ text: item.str, x: e, y: f, width: item.width, height: item.height });
        }
        page.cleanup();
        return items;
      },
      async draw(n) {
        const page = await doc.getPage(n);
        const size = page.getViewport({ scale: 1 });
        const viewport = page.getViewport({ scale: Math.min(4, DRAW_WIDTH / size.width, Math.sqrt(DRAW_PIXELS / (size.width * size.height))) });
        const canvas = Object.assign(document.createElement('canvas'), { width: Math.max(1, Math.floor(viewport.width)), height: Math.max(1, Math.floor(viewport.height)) });
        // Como para imprimir: no espera cuadros de la pantalla, que con la app en segundo plano no llegan.
        await page.render({ canvas, viewport, intent: 'print', background: '#fff' }).promise;
        page.cleanup();
        return canvas;
      },
    });
  } catch (error) {
    const { name, code } = error as { name?: string; code?: number };
    if (name === 'PasswordException') throw fileInvalid(code === 2 ? 'wrong_password' : 'password');
    if (name === 'InvalidPDFException' || name === 'FormatError' || name === 'UnknownErrorException') throw fileInvalid('broken');
    throw error;
  } finally {
    await task?.destroy().catch(() => undefined);
    own?.worker.destroy();
    own?.port.terminate();
  }
}

/** El texto de cada página, haya o no. */
export const pdfText = (bytes: Uint8Array, password?: string): Promise<PdfText[][]> =>
  withPdf(bytes, password, false, async (doc) => {
    const pages: PdfText[][] = [];
    for (let n = 1; n <= doc.pageCount; n++) pages.push(await doc.text(n));
    return pages;
  });

/** El texto de cada página de un papel que tiene que traerlo: uno escaneado no lo trae y falla diciéndolo. */
export async function readPdf(bytes: Uint8Array, password?: string): Promise<PdfText[][]> {
  const pages = await pdfText(bytes, password);
  if (!hasText(pages)) throw fileInvalid('scanned');
  return pages;
}
