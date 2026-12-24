// Los QR de una foto. Se busca en la original, antes de encogerla para guardarla: el código de una factura entera ocupa
// muy poco y se perdería. Todo pasa en el aparato, en otro hilo, y el lector no se descarga hasta la primera foto.
import wasmUrl from 'zxing-wasm/reader/zxing_reader.wasm?url';
import type { QrAnswer } from './qr.worker';
import workerUrl from './qr.worker.ts?worker&url';
import { decodePhoto } from './photo';
import { keepForLater } from './readers';

/** Un teléfono lento tarda dos o tres segundos con una foto grande. Más es que algo se quedó colgado. */
const PATIENCE_MS = 20_000;

/** Deja el lector en el aparato, para que la primera foto se lea también sin conexión. */
export const keepQrReader = (): void => keepForLater('qr', async () => {
  await Promise.all([fetch(workerUrl), fetch(wasmUrl)]);
});

/**
 * El texto de cada QR. `[]` si no hay ninguno o la foto no se deja abrir. Falla solo si el lector no llegó a cargarse:
 * es lo que pasa la primera vez sin conexión en el navegador.
 */
export async function readQr(file: Blob): Promise<string[]> {
  if (typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined') return [];
  let bitmap: ImageBitmap;
  try {
    const photo = await decodePhoto(file);
    try {
      bitmap = photo.source instanceof ImageBitmap ? photo.source : await createImageBitmap(photo.source as ImageBitmapSource);
    } finally {
      if (!(photo.source instanceof ImageBitmap)) photo.close();
    }
  } catch {
    return [];
  }
  return readQrIn(bitmap);
}

/** Lo mismo sobre algo ya dibujado (una hoja de un PDF). Se queda con la imagen. */
export async function readQrIn(bitmap: ImageBitmap): Promise<string[]> {
  const worker = new Worker(workerUrl, { type: 'module' });
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const answer = await new Promise<QrAnswer>((resolve, reject) => {
      timer = setTimeout(() => resolve({ texts: [] }), PATIENCE_MS);
      worker.onmessage = ({ data }: MessageEvent<QrAnswer>) => resolve(data);
      worker.onerror = (event) => reject(new Error(event.message || 'el lector de QR no cargó'));
      worker.postMessage(bitmap, [bitmap]);
    });
    if ('error' in answer) throw new Error(answer.error);
    return answer.texts;
  } finally {
    clearTimeout(timer);
    worker.terminate();
  }
}
