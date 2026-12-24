// Lo que se toma del texto de una factura en PDF, y sobre todo lo que no: con una duda, el dato queda vacío.
import { describe, expect, it } from 'vitest';
import type { EcfReading } from '../../../services/fiscal-ecf';
import type { PdfText } from '../../../statements/pdf';
import { mightBeEcf, readPaperFacts, withPaper } from './paper';

const TODAY = '2026-12-01';
const VOUCHER = 'E310000000451';
const SELLER = '999000012';

/** Un renglón: cada trozo en su columna. Una cifra va alineada a la derecha. */
type Row = ReadonlyArray<string | [number, string]>;
function sheet(rows: readonly Row[], { height = 9 }: { height?: number } = {}): PdfText[] {
  return rows.flatMap((row, n) =>
    row.map((cell, i) => {
      const [x, text] = typeof cell === 'string' ? [i === 0 ? 40 : 360 + (i - 1) * 140, cell] : cell;
      const width = text.length * height * 0.5;
      return { text, x: /^[\d,]+\.\d{2}$/.test(text) ? 560 - width : x, y: 40 + n * 16, width, height };
    }),
  );
}

const HEAD: Row[] = [['Almacén Ficticio SRL'], [`RNC: ${SELLER}`], [`e-NCF: ${VOUCHER}`], ['Factura de Crédito Fiscal Electrónica']];
const reading = (o: { total?: number; type?: string; date?: string | null; direction?: 'purchase' | 'sale' } = {}): EcfReading =>
  ({
    amountMinor: o.total ?? 11_800_00,
    document: { type: o.type ?? '31', totalMinor: o.total ?? 11_800_00 },
    draft: { voucher: VOUCHER, date: o.date === undefined ? '2026-11-05' : o.date, direction: o.direction ?? 'purchase', counterparty: { name: null, taxId: { kind: 'rnc', value: SELLER } }, vatMinor: 1_800_00, warnings: o.date === null ? ['date_missing'] : [], estimated: ['vat', 'split'] },
  }) as unknown as EcfReading;
const facts = (rows: readonly Row[], r = reading()) => readPaperFacts([sheet([...HEAD, ...rows])], r, TODAY);
const vat = (amountMinor: number, baseMinor: number | null, rateBp = 1800) => ({ rateBp, baseMinor, amountMinor });

describe('¿puede ser una factura?', () => {
  const long = Array.from({ length: 30 }, (_, i): Row => [`Renglón de texto número ${i} con letras de sobra`]);
  it('pocas hojas que dicen ser un comprobante electrónico, o casi sin texto', () => {
    expect(mightBeEcf([sheet([...HEAD, ...long])], TODAY)).toBe(true);
    expect(mightBeEcf([sheet([['Consulte en dgii.gov.do'], ...long])], TODAY)).toBe(true);
    // Escaneada, o escrita de lado: hay que dibujarla para saberlo.
    expect(mightBeEcf([[]], TODAY)).toBe(true);
    expect(mightBeEcf([sheet(long)], TODAY)).toBe(false);
  });
  it('un papel largo no se mira, diga lo que diga', () => {
    const page = sheet([...HEAD, ...long]);
    expect(mightBeEcf([page, page, page], TODAY)).toBe(false);
    expect(mightBeEcf([[], [], []], TODAY)).toBe(false);
    expect(mightBeEcf([], TODAY)).toBe(false);
  });
  it('una lista de movimientos que nombra a la DGII sigue siendo un estado de cuenta', () => {
    const lines = Array.from({ length: 12 }, (_, i): Row => [`${String(i + 1).padStart(2, '0')}/11/2026`, [120, 'IMPUESTO DGII 0.15%'], [480, '12.00']]);
    expect(mightBeEcf([sheet([['Banco Ejemplo'], ['Cuenta 000-123456-7 en pesos, del primero al treinta de noviembre'], ['Fecha', [120, 'Descripción'], [480, 'Monto']], ...lines, ...long.slice(0, 6)])], TODAY)).toBe(false);
  });
});

describe('el ITBIS y la propina', () => {
  it('con las partes que dan el total', () => {
    expect(facts([['', 'Subtotal gravado', '10,000.00'], ['', 'ITBIS (18%)', '1,800.00'], ['', 'Total', '11,800.00']])).toMatchObject({ vat: [vat(1_800_00, 10_000_00)], tipMinor: null });
  });
  it('dos tasas, exento y propina', () => {
    const rows: Row[] = [['', 'Subtotal gravado', '2,500.00'], ['', 'Monto exento', '300.00'], ['', 'ITBIS (18%)', '360.00'], ['', 'ITBIS (16%)', '80.00'], ['', 'Propina legal 10%', '280.00'], ['', 'Total a pagar RD$', '3,520.00']];
    expect(facts(rows, reading({ total: 3_520_00 }))).toMatchObject({ vat: [vat(360_00, null), vat(80_00, null, 1600)], tipMinor: 280_00 });
  });
  it('el rótulo y la cifra en el mismo trozo', () => {
    expect(facts([['', 'ITBIS: RD$ 1,800.00'], ['', 'Total: RD$ 11,800.00']]).vat).toEqual([vat(1_800_00, 10_000_00)]);
  });
  it('sin ITBIS, dicho por el papel', () => {
    expect(facts([['', 'ITBIS', '0.00'], ['', 'Total', '11,800.00']]).vat).toEqual([]);
  });
  it.each<[string, Row[]]>([
    ['dos cifras de ITBIS distintas', [['', 'ITBIS (18%)', '1,800.00'], ['', 'ITBIS (18%)', '1,620.00'], ['', 'Total', '11,800.00']]],
    ['un total que no es el del QR', [['', 'ITBIS', '1,800.00'], ['', 'Total', '12,800.00']]],
    ['las partes no dan el total', [['', 'Subtotal gravado', '9,000.00'], ['', 'ITBIS', '1,800.00'], ['', 'Total', '11,800.00']]],
    ['más que el 18 % de lo gravado', [['', 'Subtotal', '8,000.00'], ['', 'ITBIS', '3,800.00']]],
    ['solo una retención o el ITBIS retenido', [['', 'Retención ITBIS', '540.00'], ['', 'ITBIS retenido', '540.00']]],
    ['un total y el suyo que no cuadran', [['', 'ITBIS (18%)', '1,800.00'], ['', 'Total ITBIS', '2,300.00']]],
    ['una cifra suelta, sin rótulo', [['', '', '1,800.00']]],
    ['sin ITBIS a la vista', [['', 'Total', '11,800.00']]],
  ])('%s: no se toma', (_, rows) => {
    expect(facts(rows).vat).toBeNull();
  });
  it('un recibo de gastos menores no lleva ITBIS que tomar', () => {
    expect(facts([['', 'ITBIS', '1,800.00'], ['', 'Total', '11,800.00']], reading({ type: '43' })).vat).toBeNull();
  });
});

describe('de quién es', () => {
  it('el nombre que va encima de su RNC, en la cabecera', () => {
    expect(facts([]).name).toBe('Almacén Ficticio SRL');
  });
  it('el que va junto a su rótulo', () => {
    expect(readPaperFacts([sheet([['Razón social emisor:', 'Comercial Inventada'], [`e-NCF ${VOUCHER}`]])], reading(), TODAY).name).toBe('Comercial Inventada');
  });
  it('dos nombres posibles, ninguno', () => {
    expect(facts([['Emisor: Otra Empresa SRL']]).name).toBeNull();
  });
  it('en una venta mía es quien compró', () => {
    expect(facts([['Cliente: Compradora de Prueba']], reading({ direction: 'sale' })).name).toBe('Compradora de Prueba');
  });
});

describe('la fecha y la lectura completa', () => {
  const rows: Row[] = [['Fecha de emisión: 03-11-2026'], ['', 'ITBIS', '1,800.00'], ['', 'Total', '11,800.00']];
  it('solo cuando el QR no la trae, y no se cree una que no ha llegado', () => {
    expect(facts(rows).date).toBeNull();
    expect(facts(rows, reading({ date: null })).date).toBe('2026-11-03');
    expect(facts([['Fecha de emisión: 03-11-2027']], reading({ date: null })).date).toBeNull();
    expect(facts([['Fecha de emisión: 03-11-2026'], ['Fecha de emisión: 04-11-2026']], reading({ date: null })).date).toBeNull();
  });
  it('un texto que no nombra el comprobante del QR no dice nada de él', () => {
    expect(readPaperFacts([sheet([['Almacén Ficticio SRL'], [`RNC ${SELLER}`], ['', 'ITBIS', '1,800.00']])], reading(), TODAY)).toEqual({ name: null, date: null, vat: null, tipMinor: null });
  });
  it('lo del texto va donde faltaba o se había calculado', () => {
    const r = reading({ date: null });
    const full = withPaper(r, facts(rows, r));
    expect(full.draft).toMatchObject({ date: '2026-11-03', vatMinor: 1_800_00, warnings: [], estimated: ['split'] });
    expect(r.draft.date).toBeNull();
  });
});
