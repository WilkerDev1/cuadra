import { describe, expect, it } from 'vitest';
import { attachmentName, MAX_ATTACHMENT_NAME, sniffMime } from './attachments';

const bytes = (...parts: Array<string | number[]>) => Uint8Array.from(parts.flatMap((p) => (typeof p === 'string' ? [...p].map((c) => c.charCodeAt(0)) : p)));

describe('sniffMime', () => {
  it('mira el contenido, no el nombre', () => {
    expect(sniffMime(bytes([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(sniffMime(bytes([0x89], 'PNG\r\n\x1a\n'))).toBe('image/png');
    expect(sniffMime(bytes('RIFF', [1, 2, 3, 4], 'WEBPVP8 '))).toBe('image/webp');
    expect(sniffMime(bytes('%PDF-1.7'))).toBe('application/pdf');
    expect(sniffMime(bytes('\n\n  basura del escáner %PDF-1.4'))).toBe('application/pdf');
    expect(sniffMime(bytes([0, 0, 0, 24], 'ftypheic'))).toBe('image/heic');
    expect(sniffMime(bytes('<svg onload=alert(1)>'))).toBeNull();
    expect(sniffMime(bytes('RIFF', [1, 2, 3, 4], 'WAVE'))).toBeNull();
    expect(sniffMime(new Uint8Array())).toBeNull();
  });
});

describe('attachmentName', () => {
  it('quita rutas y controles y pone la extensión de lo que es', () => {
    expect(attachmentName('C:\\fotos\\IMG_0001.HEIC', 'image/webp')).toBe('IMG_0001.webp');
    expect(attachmentName('../../recibo.final.png', 'image/jpeg')).toBe('recibo.final.jpg');
    expect(attachmentName('fac\u0000tura', 'application/pdf')).toBe('factura.pdf');
    expect(attachmentName('  ', 'image/png')).toBe('foto.png');
    expect(attachmentName('', 'application/pdf')).toBe('documento.pdf');
    expect(attachmentName('ñ'.repeat(400), 'image/webp').length).toBeLessThanOrEqual(MAX_ATTACHMENT_NAME);
  });
});
