// Las imágenes del papel, en JPEG: es lo que un PDF admite tal cual.
import { imageSize, type Paper } from './paper';
import { paperPdf, type JpegImage } from './pdf';

async function toJpeg(src: string, maxSide: number): Promise<{ url: string; width: number; height: number }> {
  const image = new Image();
  image.src = src;
  await image.decode();
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const canvas = Object.assign(document.createElement('canvas'), { width, height });
  const context = canvas.getContext('2d');
  if (context === null) throw new Error('sin lienzo');
  context.imageSmoothingQuality = 'high';
  // El papel es blanco: lo transparente también.
  context.fillStyle = '#fff';
  context.fillRect(0, 0, width, height);
  context.drawImage(image, 0, 0, width, height);
  return { url: canvas.toDataURL('image/jpeg', 0.92), width, height };
}

/** Un logotipo listo para guardar: JPEG, con el tamaño justo para imprimirse bien y sin los datos que traiga la foto. */
export async function prepareLogo(file: Blob): Promise<string> {
  const url = URL.createObjectURL(file);
  try {
    return (await toJpeg(url, 640)).url;
  } finally {
    URL.revokeObjectURL(url);
  }
}

const bytesOf = (dataUrl: string): Uint8Array => Uint8Array.from(atob(dataUrl.slice(dataUrl.indexOf(',') + 1)), (c) => c.charCodeAt(0));

/** El papel como archivo. Una imagen que no se pueda leer se queda fuera: el documento sale igual. */
export async function paperFile(paper: Paper): Promise<Blob> {
  const images = new Map<string, JpegImage>();
  for (const src of new Set(paper.pages.flat().flatMap((m) => (m.type === 'image' ? [m.src] : [])))) {
    try {
      const size = src.startsWith('data:image/jpeg') ? imageSize(src) : null;
      const ready = size === null ? await toJpeg(src, 1_200) : { url: src, ...size };
      images.set(src, { bytes: bytesOf(ready.url), width: ready.width, height: ready.height });
    } catch {
      continue;
    }
  }
  return new Blob([paperPdf(paper, images)], { type: 'application/pdf' });
}
