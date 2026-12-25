// Prepara una foto o un PDF en el dispositivo antes de adjuntarlo (ARCHITECTURE.md 3.13).
//
// Una foto se vuelve a dibujar siempre, aunque ya sea pequeña: así se van los metadatos, con la ubicación dentro. Sale
// derecha (la orientación se aplica al dibujar), con el tamaño justo para leer un recibo, en WebP o, si el navegador
// no lo escribe, en JPEG. Un PDF va tal cual. Lo que no se pueda leer se explica con un DomainError; los topes por
// movimiento y el espacio los comprueba el núcleo al guardar (cuadra.attachments.add).
import { DomainError, MAX_ATTACHMENT_BYTES, sniffMime, type NewAttachment } from '../../core';

/** Lado mayor de una foto normal. */
const LONG_SIDE = 2_000;
/** Un recibo largo no se encoge por debajo de este ancho: dejaría de leerse. */
const SHORT_SIDE = 1_000;
/** Tope del lado mayor de un recibo largo; más allá, algunos teléfonos no dibujan el lienzo. */
const MAX_SIDE = 8_000;
const QUALITY = 0.8;

/** Tamaño final: nunca más grande que el original y sin deformar. */
export function fitPhoto(width: number, height: number): { width: number; height: number } {
  const long = Math.max(width, height);
  const short = Math.min(width, height);
  const scale = Math.min(1, Math.max(LONG_SIDE / long, SHORT_SIDE / short), MAX_SIDE / long);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export interface DecodedPhoto {
  width: number;
  height: number;
  source: CanvasImageSource;
  close(): void;
}

/** Lo que pone el navegador; las pruebas ponen lo suyo. */
export interface PhotoTools {
  /** Lee la imagen ya derecha. Falla si el navegador no entiende el formato. */
  decode(file: Blob): Promise<DecodedPhoto>;
  /** La dibuja a ese tamaño y la codifica. Si no sabe escribir `mime`, devuelve otro tipo. */
  encode(photo: DecodedPhoto, size: { width: number; height: number }, mime: 'image/webp' | 'image/jpeg'): Promise<Blob>;
}

/** Abre la foto a su tamaño y ya derecha. También la usa el lector de QR (qr.ts), que la quiere sin encoger. */
export async function decodePhoto(file: Blob): Promise<DecodedPhoto> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
    return { width: bitmap.width, height: bitmap.height, source: bitmap, close: () => bitmap.close() };
  } catch {
    // Safari enseña fotos HEIC en <img> aunque createImageBitmap no las admita.
    const url = URL.createObjectURL(file);
    const image = new Image();
    image.src = url;
    try {
      await image.decode();
    } catch (error) {
      URL.revokeObjectURL(url);
      throw error;
    }
    return { width: image.naturalWidth, height: image.naturalHeight, source: image, close: () => URL.revokeObjectURL(url) };
  }
}

async function encode(photo: DecodedPhoto, { width, height }: { width: number; height: number }, mime: string): Promise<Blob> {
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('sin lienzo');
  context.imageSmoothingQuality = 'high';
  // Lo transparente saldría negro en JPEG.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(photo.source, 0, 0, width, height);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, mime, QUALITY));
  // Un lienzo suelto retiene su memoria hasta que pasa el recolector; en iOS se agota con unas pocas fotos.
  canvas.width = 0;
  canvas.height = 0;
  if (blob === null) throw new Error('el lienzo no se pudo codificar');
  return blob;
}

const browserTools: PhotoTools = { decode: decodePhoto, encode };

const bytesOf = async (blob: Blob): Promise<Uint8Array> => new Uint8Array(await blob.arrayBuffer());

/** Deja un archivo listo para `cuadra.attachments.add`. De uno en uno: cada foto abierta ocupa decenas de megas. */
export async function prepareAttachment(file: File, tools: PhotoTools = browserTools): Promise<NewAttachment> {
  const { name } = file;
  const refuse = (reason?: string) => new DomainError('attachment_type', { name, ...(reason === undefined ? {} : { reason }) });
  if (file.size === 0) throw refuse('empty');
  const kind = sniffMime(await bytesOf(file.slice(0, 1_024)));
  if (kind === 'application/pdf') {
    if (file.size > MAX_ATTACHMENT_BYTES) {
      throw new DomainError('attachment_too_large', { name, bytes: file.size, reason: 'file', maxMb: MAX_ATTACHMENT_BYTES / 1024 / 1024 });
    }
    return { name, bytes: await bytesOf(file) };
  }
  // GIF, AVIF, BMP: valen si el navegador sabe leerlos, porque se guardan ya convertidos.
  if (kind === null && !file.type.startsWith('image/')) throw refuse();

  let photo: DecodedPhoto;
  try {
    photo = await tools.decode(file);
  } catch {
    throw refuse(kind === 'image/heic' ? 'heic' : kind === null ? undefined : 'damaged');
  }
  try {
    const size = fitPhoto(photo.width, photo.height);
    let out = await tools.encode(photo, size, 'image/webp');
    if (out.type !== 'image/webp') out = await tools.encode(photo, size, 'image/jpeg');
    return { name, bytes: await bytesOf(out), ...size };
  } finally {
    photo.close();
  }
}
