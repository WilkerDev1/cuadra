// Busca los QR de una foto fuera del hilo de la pantalla. Una foto de teléfono son decenas de megas de puntos.
import { qrTexts } from './qr-engine';

/** Más grande no se lee mejor, y hay teléfonos que no dan la memoria. */
const MAX_PIXELS = 24_000_000;

export type QrAnswer = { texts: string[] } | { error: string };

self.onmessage = async ({ data }: MessageEvent<ImageBitmap>) => {
  let answer: QrAnswer;
  try {
    const scale = Math.min(1, Math.sqrt(MAX_PIXELS / (data.width * data.height)));
    const canvas = new OffscreenCanvas(Math.max(1, Math.floor(data.width * scale)), Math.max(1, Math.floor(data.height * scale)));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (context === null) throw new Error('sin lienzo');
    // Lo transparente se vería negro, y un QR negro sobre negro no se lee.
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(data, 0, 0, canvas.width, canvas.height);
    data.close();
    answer = { texts: await qrTexts(context.getImageData(0, 0, canvas.width, canvas.height)) };
  } catch (error) {
    answer = { error: String(error) };
  }
  self.postMessage(answer);
};
