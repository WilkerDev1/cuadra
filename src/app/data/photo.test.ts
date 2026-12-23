import { describe, expect, it } from 'vitest';
import { isDomainError, MAX_ATTACHMENT_BYTES } from '../../core';
import { fitPhoto, prepareAttachment, type PhotoTools } from './photo';

const HEAD = {
  jpeg: [0xff, 0xd8, 0xff, 0xe1],
  heic: [0, 0, 0, 24, ...new TextEncoder().encode('ftypheic')],
  pdf: [...new TextEncoder().encode('%PDF-1.7\n')],
};
const file = (head: number[], name: string, type = '', size = 2_000) => {
  const bytes = new Uint8Array(size);
  bytes.set(head);
  return new File([bytes], name, { type });
};

/** Navegador de mentira: `reads: false` no entiende la foto; `webp: false` escribe PNG cuando le piden WebP, como Safari. */
function browser({ reads = true, webp = true, width = 4_000, height = 3_000 } = {}) {
  const log: string[] = [];
  const tools: PhotoTools = {
    decode: async () => {
      if (!reads) throw new Error('formato desconocido');
      return { width, height, source: {} as CanvasImageSource, close: () => log.push('close') };
    },
    encode: async (_, size, mime) => {
      log.push(`${mime} ${size.width}x${size.height}`);
      return new Blob([new Uint8Array([1, 2, 3])], { type: mime === 'image/webp' && !webp ? 'image/png' : mime });
    },
  };
  return { tools, log };
}
const refusal = async (p: Promise<unknown>) => {
  const e = await p.then(() => null, (x: unknown) => x);
  return isDomainError(e) ? [e.code, e.details?.['reason'] ?? null] : e;
};

describe('fitPhoto', () => {
  it('reduce el lado mayor a 2000 sin deformar ni agrandar', () => {
    expect(fitPhoto(4_000, 3_000)).toEqual({ width: 2_000, height: 1_500 });
    expect(fitPhoto(3_000, 4_000)).toEqual({ width: 1_500, height: 2_000 });
    expect(fitPhoto(800, 600)).toEqual({ width: 800, height: 600 });
    expect(fitPhoto(1, 1)).toEqual({ width: 1, height: 1 });
  });

  it('un recibo largo conserva un ancho legible, hasta un tope', () => {
    expect(fitPhoto(1_500, 6_000)).toEqual({ width: 1_000, height: 4_000 });
    expect(fitPhoto(900, 5_000)).toEqual({ width: 900, height: 5_000 });
    expect(fitPhoto(1_000, 20_000)).toEqual({ width: 400, height: 8_000 });
  });
});

describe('prepareAttachment', () => {
  it('una foto se vuelve a codificar siempre, también si ya era pequeña', async () => {
    const { tools, log } = browser({ width: 800, height: 600 });
    const out = await prepareAttachment(file(HEAD.jpeg, 'recibo.jpg'), tools);
    expect(out).toEqual({ name: 'recibo.jpg', bytes: new Uint8Array([1, 2, 3]), width: 800, height: 600 });
    expect(log).toEqual(['image/webp 800x600', 'close']);
  });

  it('si el navegador no escribe WebP, sale JPEG', async () => {
    const { tools, log } = browser({ webp: false });
    await prepareAttachment(file(HEAD.jpeg, 'recibo.jpg'), tools);
    expect(log).toEqual(['image/webp 2000x1500', 'image/jpeg 2000x1500', 'close']);
  });

  it('HEIC entra si el navegador lo lee, y si no, lo dice', async () => {
    expect(await prepareAttachment(file(HEAD.heic, 'IMG_1.HEIC'), browser().tools)).toMatchObject({ width: 2_000 });
    expect(await refusal(prepareAttachment(file(HEAD.heic, 'IMG_1.HEIC'), browser({ reads: false }).tools))).toEqual(['attachment_type', 'heic']);
  });

  it('un PDF va tal cual hasta el tope, sin pasar por el lienzo', async () => {
    const { tools, log } = browser();
    const out = await prepareAttachment(file(HEAD.pdf, 'factura.pdf'), tools);
    expect([out.bytes.length, out.width, log]).toEqual([2_000, undefined, []]);
    const big = file(HEAD.pdf, 'libro.pdf', 'application/pdf', MAX_ATTACHMENT_BYTES + 1);
    expect(await refusal(prepareAttachment(big, tools))).toEqual(['attachment_too_large', 'file']);
  });

  it('dice qué pasa con lo que no se puede adjuntar', async () => {
    const { tools } = browser({ reads: false });
    expect(await refusal(prepareAttachment(file([], 'nada.jpg', 'image/jpeg', 0), tools))).toEqual(['attachment_type', 'empty']);
    expect(await refusal(prepareAttachment(file(HEAD.jpeg, 'rota.jpg'), tools))).toEqual(['attachment_type', 'damaged']);
    expect(await refusal(prepareAttachment(file([80, 75], 'hoja.xlsx'), tools))).toEqual(['attachment_type', null]);
    expect(await refusal(prepareAttachment(file([1, 2], 'rara.tiff', 'image/tiff'), tools))).toEqual(['attachment_type', null]);
  });
});
