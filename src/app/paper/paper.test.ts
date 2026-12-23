import { describe, expect, it } from 'vitest';
import { printable, textWidth, winAnsi, wrapText } from './metrics';
import { imageSize, PAGE, rule, text, type Paper } from './paper';
import { paperPdf } from './pdf';

const latin = (b: Uint8Array) => Array.from(b, (c) => String.fromCharCode(c)).join('');

describe('letras que se pueden imprimir', () => {
  it('deja las del español y cambia las que Helvetica no trae', () => {
    expect(printable('Año «ñandú» ¿sí? n.º 3 · RD$1,500.00')).toBe('Año «ñandú» ¿sí? n.º 3 · RD$1,500.00');
    expect(printable('Erdős')).toBe('Erdos');
    expect(winAnsi('ñ–')).toEqual([0xf1, 0x96]);
  });

  it('mide con los anchos de Helvetica: «ñ» como «n», y las cifras todas iguales', () => {
    expect(textWidth('ñ', 10)).toBe(textWidth('n', 10));
    expect(textWidth('1111', 10)).toBe(textWidth('8903', 10));
    expect(textWidth('Total', 10, true)).toBeGreaterThan(textWidth('Total', 10));
  });
});

describe('renglones', () => {
  it('ninguno pasa del ancho, ni con una palabra sola larguísima', () => {
    const lines = wrapText(`Instalación de tomacorrientes y ${'x'.repeat(120)} fin`, 120, 9.5);
    expect(lines.length).toBeGreaterThan(3);
    for (const l of lines) expect(textWidth(l, 9.5)).toBeLessThanOrEqual(120);
    expect(lines.join('').replaceAll(' ', '')).toBe(`Instalacióndetomacorrientesy${'x'.repeat(120)}fin`);
  });

  it('respeta los saltos y quita los del final', () => {
    expect(wrapText('uno\ndos\n\n', 200, 10)).toEqual(['uno', 'dos']);
    expect(wrapText('', 200, 10)).toEqual(['']);
  });
});

describe('tamaño de una imagen', () => {
  it('lee PNG y JPEG, y dice que no con lo demás', () => {
    const png = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 13, 73, 72, 68, 82, 0, 0, 1, 0x2c, 0, 0, 0, 0x50, 8, 6, 0, 0];
    const jpg = [0xff, 0xd8, 0xff, 0xe0, 0, 4, 0, 0, 0xff, 0xc0, 0, 11, 8, 0, 40, 0, 90, 3, 1, 0x22, 0];
    const url = (type: string, b: number[]) => `data:image/${type};base64,${btoa(String.fromCharCode(...b))}`;
    expect(imageSize(url('png', png))).toEqual({ width: 300, height: 80 });
    expect(imageSize(url('jpeg', jpg))).toEqual({ width: 90, height: 40 });
    expect(imageSize(url('svg+xml', [60, 115]))).toBeNull();
    expect(imageSize('hola')).toBeNull();
  });
});

describe('PDF', () => {
  const paper: Paper = { title: 'Cotización 7', pages: [[text(48, 60, 'Año'), rule(48, 100, 70)], [text(100, 60, 'Fin', { align: 'end' })]] };
  const file = latin(paperPdf(paper));

  it('cada objeto está donde dice la tabla', () => {
    const start = Number(/startxref\n(\d+)/.exec(file)![1]);
    expect(file.slice(start, start + 4)).toBe('xref');
    const offsets = [...file.slice(start).matchAll(/^(\d{10}) 00000 n /gm)].map((m) => Number(m[1]));
    expect(offsets).toHaveLength(9);
    offsets.forEach((at, i) => expect(file.slice(at, at + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
  });

  it('dos hojas carta, el texto como texto y alineado por la derecha', () => {
    expect(file).toContain('/Count 2');
    expect(file).toContain(`/MediaBox [0 0 ${PAGE.width} ${PAGE.height}]`);
    expect(file).toContain('48 732 Td <41f16f> Tj');
    const x = Number(/([\d.]+) 732 Td <46696e>/.exec(file)![1]);
    expect(x + textWidth('Fin', 9.5)).toBeCloseTo(100, 1);
  });

  it('una foto que no se pudo leer no rompe el archivo', () => {
    const with_ = latin(paperPdf({ title: 'x', pages: [[{ type: 'image', x: 0, y: 0, width: 10, height: 10, src: 'data:nada' }]] }));
    expect(with_).not.toContain(' Do Q');
  });
});
