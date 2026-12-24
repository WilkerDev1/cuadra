// Abre un PDF y saca su texto con el sitio de cada trozo. pdf.js se descarga la primera vez que hace falta y trabaja en
// su propio hilo: nada sale del aparato y la pantalla no se para. Qué dice el papel lo entiende core/statements/pdf.ts.
//
// La compilación «legacy» no es por navegadores viejos: la moderna usa funciones que el WebView de Android aún no trae.
import { fileInvalid, hasText, type PdfText } from '../../core';
import type { PDFDocumentLoadingTask, PDFWorker } from 'pdfjs-dist';
import workerUrl from './pdf.worker.ts?worker&url';
import { keepForLater } from './readers';

/** Un extracto de un año no llega; más es un libro escaneado o un archivo hecho para colgar. */
export const MAX_PDF_PAGES = 400;
export const MAX_PDF_BYTES = 25 * 1024 * 1024;

type PdfJs = typeof import('pdfjs-dist');

/** Deja el lector en el aparato, para que el primer PDF se abra también sin conexión. */
export const keepPdfReader = (): void => keepForLater('pdf', async () => {
  await Promise.all([import('pdfjs-dist/legacy/build/pdf.mjs'), fetch(workerUrl)]);
});

async function openWorker(lib: PdfJs): Promise<{ worker: PDFWorker; port: Worker } | null> {
  if (typeof Worker === 'undefined') return null;
  // Un `Worker` nuestro y no el que pdf.js haría de un blob: la CSP solo admite los archivos de la propia app.
  const port = new Worker(workerUrl, { type: 'module' });
  return { worker: lib.PDFWorker.create({ port }), port };
}

/**
 * El texto de cada página. Falla con el motivo: hace falta contraseña, no es esa, está dañado o es un papel escaneado.
 * La contraseña se usa aquí y se olvida.
 */
export async function readPdf(bytes: Uint8Array, password?: string): Promise<PdfText[][]> {
  if (bytes.length > MAX_PDF_BYTES) throw fileInvalid('too_large', { max: MAX_PDF_BYTES });
  const lib: PdfJs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const own = await openWorker(lib);
  let task: PDFDocumentLoadingTask | null = null;
  try {
    task = lib.getDocument({
      data: bytes.slice(),
      ...(own === null ? {} : { worker: own.worker }),
      ...(password === undefined ? {} : { password }),
      // Solo se lee texto: ni fuentes que instalar, ni formularios, ni nada que pedir fuera.
      disableFontFace: true,
      useSystemFonts: false,
      useWorkerFetch: false,
      useWasm: false,
      isImageDecoderSupported: false,
      stopAtErrors: false,
      verbosity: 0,
    });
    const doc = await task.promise;
    if (doc.numPages > MAX_PDF_PAGES) throw fileInvalid('too_large', { pages: doc.numPages, maxPages: MAX_PDF_PAGES });
    const pages: PdfText[][] = [];
    for (let n = 1; n <= doc.numPages; n++) {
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
      pages.push(items);
      page.cleanup();
    }
    if (!hasText(pages)) throw fileInvalid('scanned');
    return pages;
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
