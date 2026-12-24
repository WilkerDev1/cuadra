// Las columnas de un PDF a partir del sitio de cada trozo, sin pdf.js. Lo que pasa por él está en app/data/pdf.test.ts.
import { describe, expect, it } from 'vitest';
import { hasText, pdfTables, type PdfText } from './pdf';
import type { Currency } from '../types';
import { readStatement } from './read';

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

  it('sin columna de moneda, la que cada fila escribe delante de su cifra', () => {
    const row = (y: number, day: string, text: string, amount: string) => [at(40, y, day), at(100, y, text), at(420, y, amount, true)];
    const head = [at(40, 100, 'Fecha'), at(100, 100, 'Descripción'), at(420, 100, 'Monto', true)];
    const mixed = body([...head, ...row(116, '01/11/2026', 'UNO', 'RD$ 100.00'), ...row(131, '02/11/2026', 'DOS', 'US$ 25.00')]);
    expect(mixed.map((t) => [t.currency, t.rows.slice(1)])).toEqual([['DOP', [['01/11/2026', 'UNO', '100.00']]], ['USD', [['02/11/2026', 'DOS', '25.00']]]]);
    // Todas en dólares: el papel entero lo es.
    expect(body([...head, ...row(116, '01/11/2026', 'UNO', 'US$ 100.00'), ...row(131, '02/11/2026', 'DOS', 'US$ 25.00')]).map((t) => t.currency)).toEqual(['USD']);
    // Las que no la dicen se quedan con la de la cuenta, y una sola vez.
    const some = body([...head, ...row(116, '01/11/2026', 'UNO', '100.00'), ...row(131, '02/11/2026', 'DOS', 'US$ 25.00')]);
    expect(some.map((t) => [t.currency, t.rows.length])).toEqual([[null, 2], ['USD', 2]]);
  });

  it('el año de «05 NOV» lo da el corte, no una vigencia ni un vencimiento que aún no llegan', () => {
    const days = [...HEAD, at(40, 116, '05 NOV'), at(100, 116, 'UNO'), at(400, 116, '-10.00', true), at(500, 116, '90.00', true)];
    for (const foot of ['Tasas vigentes del 01/01/2027 al 31/12/2027', 'Promoción válida hasta 31/03/2028', 'Su plástico vence 31/08/2029']) {
      expect(body([at(40, 60, 'Fecha de corte 30/11/2026'), ...days, at(40, 700, foot)])[0]!.rows.at(-1)![0]).toBe('05 NOV 2026');
      expect(body([at(40, 60, 'Del 01/11/2026 al 30/11/2026'), ...days, at(40, 700, foot)])[0]!.rows.at(-1)![0]).toBe('05 NOV 2026');
    }
  });

  it('un papel de tarjeta lo dice con dos señas; una sola puede ser publicidad', () => {
    const table = [...HEAD, at(40, 116, '01/11/2026'), at(100, 116, 'UNO'), at(400, 116, '10.00', true), at(500, 116, '90.00', true)];
    expect(body([at(40, 40, 'Pago mínimo RD$ 500.00'), at(40, 60, 'Límite de crédito RD$ 50,000.00'), ...table])[0]!.card).toBe(true);
    expect(body([at(40, 40, 'Pida su tarjeta de crédito'), ...table])[0]!.card).toBeUndefined();
  });

  it('sin nada que parezca una tabla no hay tablas, y sin letras no hay texto', () => {
    expect(body([at(40, 100, 'Estimado cliente'), at(40, 120, 'Le escribimos para saludarle')])).toEqual([]);
    expect(hasText([[], [at(1, 1, 'x')]])).toBe(false);
  });
});

describe('lo que el papel comprueba de sí mismo', () => {
  const DOP: Currency = { code: 'DOP', minorDigits: 2, symbol: 'RD$' };
  const check = (opening: string | null, lines: Array<[string, string]>, closing: string | null) => {
    const rows = [
      ...(opening === null ? [] : [['Saldo anterior', opening]]),
      ['Fecha', 'Descripción', 'Monto', 'Saldo'],
      ...lines.map(([amount, balance], i) => [`0${i + 1}/11/2026`, `LINEA ${i}`, amount, balance]),
      ...(closing === null ? [] : [['', 'Saldo final', '', closing]]),
    ];
    return readStatement({ kind: 'rows', rows, pages: rows.map(() => 1) }, { currency: DOP, today: TODAY })[0]!.check;
  };

  it('dos errores que se compensan dejan la diferencia en cero, pero el saldo no sale', () => {
    expect(check('100.00', [['-10.00', '90.00'], ['-15.00', '80.00'], ['-5.00', '70.00']], '70.00')).toEqual({ differenceMinor: 0, page: 1, broken: 2, at: 1, unchecked: 0 });
  });

  it('cuenta las líneas que ningún saldo comprueba', () => {
    expect(check('100.00', [['-10.00', '90.00'], ['-15.00', ''], ['-5.00', '']], null)).toMatchObject({ differenceMinor: 0, broken: 0, unchecked: 2 });
    expect(check(null, [['-10.00', ''], ['-15.00', '75.00'], ['-5.00', '70.00']], null)).toMatchObject({ broken: 0, unchecked: 1 });
    expect(check(null, [['-10.00', '90.00'], ['-15.00', ''], ['-5.00', '70.00']], null)).toMatchObject({ broken: 0, unchecked: 0 });
  });

  it('un saldo o un total con fecha no son movimientos; un «Total» que no repite nada, sí', () => {
    const rows = [
      ['Fecha', 'Descripción', 'Débito', 'Crédito'],
      ['01 nov 2026', 'SALDO ANTERIOR', '', '1,000.00'],
      ['02 nov 2026', 'DEPOSITO', '', '500.00'],
      ['03 nov 2026', 'LUZ', '200.00', ''],
      ['03 nov 2026', 'TOTAL', '150.00', ''],
      ['30 nov 2026', 'SALDO DISPONIBLE', '', '1,150.00'],
      ['30 nov 2026', 'TOTAL DEL PERIODO', '350.00', '500.00'],
      ['30 nov 2026', 'BALANCE AL CORTE', '', '1,150.00'],
    ];
    const read = readStatement({ kind: 'rows', rows }, { currency: DOP, today: TODAY })[0]!;
    expect(read.lines.map((l) => [l.description, l.amountMinor])).toEqual([['DEPOSITO', 50_000], ['LUZ', -20_000], ['TOTAL', -15_000]]);
    expect([read.openingMinor, read.closingMinor]).toEqual([100_000, 115_000]);
  });

  it('con una sola línea arriba, el total que la repite tampoco entra; un «Total» a secas, sí', () => {
    const after = (label: string) => readStatement({ kind: 'rows', rows: [['Fecha', 'Descripción', 'Monto'], ['29/11/2026', 'UNO', '2,000.00'], ['30/11/2026', label, '2,000.00']] }, { currency: DOP, today: TODAY })[0]!.lines.length;
    expect(after('TOTAL DEL PERIODO')).toBe(1);
    expect(after('Total')).toBe(2);
  });
});
