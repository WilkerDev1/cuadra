// Fotos y PDF pegados a un movimiento: qué se admite y hasta dónde. Puro: lo usan el servicio, que manda, y el
// compresor de la app (src/app/data/photo.ts), que prepara el archivo antes de guardarlo.

/** Lo que cabe en un archivo ya comprimido. El mismo tope que pone el esquema. */
export const MAX_ATTACHMENT_BYTES = 8 * 1024 * 1024;
/** Lo que cabe en un movimiento (o en una compra dividida entera), sin contar lo que se quitó. */
export const MAX_MOVEMENT_ATTACHMENTS = 20;
export const MAX_MOVEMENT_BYTES = 32 * 1024 * 1024;
export const MAX_ATTACHMENT_NAME = 120;

export type AttachmentMime = 'image/webp' | 'image/jpeg' | 'image/png' | 'application/pdf';

const EXTENSION: Record<AttachmentMime, string> = { 'image/webp': 'webp', 'image/jpeg': 'jpg', 'image/png': 'png', 'application/pdf': 'pdf' };

const ascii = (bytes: Uint8Array, from: number, to: number): string => String.fromCharCode(...bytes.subarray(from, to));
/** Marcas de la familia HEIF en la cabecera `ftyp`: las fotos de iPhone y de algunos Android. */
const HEIF = new Set(['heic', 'heix', 'heim', 'heis', 'hevc', 'hevx', 'hevm', 'hevs', 'mif1', 'msf1']);

/**
 * Qué es un archivo por su contenido, no por su nombre ni por lo que diga el navegador. 'image/heic' se reconoce para
 * poder explicarlo, pero no se guarda: casi nadie más podría abrirlo.
 */
export function sniffMime(bytes: Uint8Array): AttachmentMime | 'image/heic' | null {
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  if (bytes[0] === 0x89 && ascii(bytes, 1, 8) === 'PNG\r\n\x1a\n') return 'image/png';
  if (ascii(bytes, 0, 4) === 'RIFF' && ascii(bytes, 8, 12) === 'WEBP') return 'image/webp';
  if (ascii(bytes, 4, 8) === 'ftyp' && HEIF.has(ascii(bytes, 8, 12))) return 'image/heic';
  // La norma deja basura antes de la firma, y los escáneres la aprovechan.
  if (ascii(bytes, 0, 1024).includes('%PDF-')) return 'application/pdf';
  return null;
}

/** Nombre para enseñar y descargar: sin rutas ni caracteres de control, y con la extensión de lo que es. */
export function attachmentName(name: string, mime: AttachmentMime): string {
  const last = name.split(/[\\/]/).at(-1) ?? '';
  const base = last.replace(/[\u0000-\u001f\u007f]/g, '').replace(/\.[a-z0-9]{1,5}$/i, '').trim();
  const kind = mime === 'application/pdf' ? 'documento' : 'foto';
  return `${[...(base === '' ? kind : base)].slice(0, MAX_ATTACHMENT_NAME - 5).join('').trim()}.${EXTENSION[mime]}`;
}

/** Lo que el historial guarda de un adjunto. La verificación lo compara con su fila (integrity/verify.ts). */
export const attachmentCopy = (r: {
  transaction_id: string; name: string; mime: string; size: number; sha256: string; removed_at: string | null;
}): Record<string, unknown> => ({
  transactionId: r.transaction_id, name: r.name, mime: r.mime, sizeBytes: Number(r.size), sha256: r.sha256, removed: r.removed_at !== null,
});
