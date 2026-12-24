// Las columnas de un PDF a partir del sitio de cada trozo, sin pdf.js. Lo que pasa por él está en app/data/pdf.test.ts.
import { describe, expect, it } from 'vitest';
import { hasText, pdfTables, type PdfText } from './pdf';

const TODAY = '2026-12-01';
/** Un trozo que empieza en `x`, o que acaba en él si se pide a la derecha. */
const at = (x: number, y: number, text: string, end = false): PdfText => ({ text, x: end ? x - text.length * 4 : x, y, width: text.length * 4, height: 8 });
const body = (page: PdfText[]) => pdfTables([page], TODAY);

const HEAD = [at(40, 100, 'Fecha'), at(100, 100, 'Descripción'), at(400, 100, 'Monto', true), at(500, 100, 'Saldo', true)];

describe('columnas de un PDF', () => {
  it('el concepto sigue en el renglón de abajo, y el pie no se le pega', () => {
    const [t] = body([
      ...HEAD,
      at(40, 116, '01/11/2026'), at(100, 116, 'COMPRA'), at(400, 116, '-10.00', true), at(500, 116, '90.00', true),
      at(100, 126, 'EN DOS RENGLONES'),
      at(40, 141, '02/11/2026'), at(100, 141, 'OTRA'), at(400, 141, '-5.00', true), at(500, 141, '85.00', true),
      at(40, 156, 'Este papel no es una factura'),
    ]);
    expect(t!.rows).toEqual([['Fecha', 'Descripción', 'Monto', 'Saldo'], ['01/11/2026', 'COMPRA EN DOS RENGLONES', '-10.00', '90.00'], ['02/11/2026', 'OTRA', '-5.00', '85.00']]);
  });

  it('un concepto que empieza por encima de su fecha', () => {
    const [t] = body([
      ...HEAD,
      at(100, 116, 'PAGO DE'), at(40, 121, '01/11/2026'), at(400, 121, '-10.00', true), at(500, 121, '90.00', true), at(100, 126, 'SERVICIOS'),
      at(100, 146, 'COMPRA DE'), at(40, 151, '02/11/2026'), at(400, 151, '-5.00', true), at(500, 151, '85.00', true), at(100, 156, 'PAN'),
    ]);
    expect(t!.rows.slice(1).map((r) => r[1])).toEqual(['PAGO DE SERVICIOS', 'COMPRA DE PAN']);
  });

  it('un monto escrito en el concepto se queda en el concepto', () => {
    const [t] = body([...HEAD, at(40, 116, '01/11/2026'), at(100, 116, 'CUOTA 3 DE 1,500.00'), at(400, 116, '-10.00', true), at(500, 116, '90.00', true)]);
    expect(t!.rows[1]).toEqual(['01/11/2026', 'CUOTA 3 DE 1,500.00', '-10.00', '90.00']);
  });

  it('letra a letra también se lee', () => {
    const letters = (x: number, text: string) => [...text].map((c, i) => at(x + i * 4, 116, c)).filter((p) => p.text !== ' ');
    const [t] = body([...HEAD, ...letters(40, '01/11/2026'), ...letters(100, 'PAGO'), ...letters(380, '10.00'), ...letters(480, '90.00')]);
    expect(t!.rows[1]).toEqual(['01/11/2026', 'PAGO', '10.00', '90.00']);
  });

  it('la moneda de cada fila en su propia columna hace una tabla por moneda', () => {
    const tables = body([
      at(40, 100, 'Fecha'), at(100, 100, 'Descripción'), at(300, 100, 'Moneda'), at(420, 100, 'Monto', true),
      at(40, 116, '01/11/2026'), at(100, 116, 'UNO'), at(300, 116, 'RD$'), at(420, 116, '10.00', true),
      at(40, 131, '02/11/2026'), at(100, 131, 'DOS'), at(300, 131, 'US$'), at(420, 131, '5.00', true),
    ]);
    expect(tables.map((t) => [t.currency, t.rows.length])).toEqual([['DOP', 2], ['USD', 2]]);
  });

  it('sin nada que parezca una tabla no hay tablas, y sin letras no hay texto', () => {
    expect(body([at(40, 100, 'Estimado cliente'), at(40, 120, 'Le escribimos para saludarle')])).toEqual([]);
    expect(hasText([[], [at(1, 1, 'x')]])).toBe(false);
  });
});
