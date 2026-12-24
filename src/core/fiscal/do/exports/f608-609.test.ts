import { describe, expect, it } from 'vitest';
import { COUNTRY_CODES, countryNumeric } from './countries';
import { export608, type VoidedRow } from './f608';
import { export609, plainText, type ForeignPaymentRow } from './f609';
import type { FilingProblemCode, Severity } from './common';

// Todos los RNC, nombres y comprobantes de estas pruebas son inventados.
const base = { taxpayer: { kind: 'rnc', value: '999000004' }, period: '2026-11', today: '2026-12-10' } as const;

describe('608: comprobantes anulados', () => {
  const row: VoidedRow = { id: 'v1', voucher: 'B0100000126', date: '2026-11-09', reason: 4 };
  const other: VoidedRow = { id: 'v2', voucher: 'B0200000452', date: '2026-11-15', reason: 5 };

  it('es, byte a byte, el del ejemplo', () => {
    const file = export608({ ...base, rows: [row, other] });
    expect(file.problems).toEqual([]);
    expect(file.fileName).toBe('DGII_F_608_999000004_202611.txt');
    expect(file.text).toBe('608|999000004|202611|2\r\nB0100000126|20261109|04\r\nB0200000452|20261115|05');
  });

  it.each<[string, Partial<VoidedRow>, FilingProblemCode, number]>([
    ['un e-NCF no se anula aquí', { voucher: 'E310000000001' }, 'voucher_electronic', 1],
    ['mal escrito', { voucher: 'B01' }, 'voucher_format', 1],
    ['de otro mes', { date: '2026-10-31' }, 'month_mismatch', 2],
    ['fecha futura', { date: '2026-12-31' }, 'date_future', 2],
    ['sin motivo', { reason: null }, 'void_code_missing', 3],
    ['motivo 11', { reason: 11 }, 'void_code_invalid', 3],
  ])('%s', (_name, change, code, column) => {
    const file = export608({ ...base, rows: [{ ...row, ...change }] });
    expect(file.text).toBeNull();
    expect(file.problems.filter((p) => p.code === code)).toMatchObject([{ severity: 'blocks', column, row: 1, id: 'v1' }]);
  });

  it('si a alguna solo le falta el motivo, el resto sale en borrador', () => {
    const lacking = { ...other, reason: null };
    const file = export608({ ...base, rows: [row, lacking] });
    expect(file.text).toBeNull();
    expect(file.draft).toBe('608|999000004|202611|1\r\nB0100000126|20261109|04');
    // Con otra cosa que arreglar, con ninguna completa o sin nada pendiente, no hay borrador.
    expect(export608({ ...base, rows: [lacking, { ...row, voucher: 'B01' }] }).draft).toBeUndefined();
    expect(export608({ ...base, rows: [lacking] }).draft).toBeUndefined();
    expect(export608({ ...base, rows: [row] }).draft).toBeUndefined();
  });

  it('no repite número', () => {
    expect(export608({ ...base, rows: [row, { ...row, id: 'v3' }] }).problems).toMatchObject([{ code: 'voucher_repeated', id: 'v3', data: { firstId: 'v1' } }]);
  });
});

describe('609: pagos al exterior', () => {
  const company: ForeignPaymentRow = {
    id: 'f1',
    name: 'Proveedor Ficticio Uno LLC',
    person: 'company',
    taxId: '000000001',
    country: '840',
    serviceDetail: 24,
    related: false,
    document: 'INV-0001',
    date: '2026-11-03',
    amountMinor: 5_900_000,
    withheldOn: '2026-11-10',
    presumedMinor: 5_900_000,
    isrWithheldMinor: 1_593_000,
  };
  const person: ForeignPaymentRow = {
    ...company,
    id: 'f2',
    name: 'Consultor Ficticio Dos',
    person: 'natural',
    taxId: 'X0000000',
    country: '724',
    serviceDetail: 22,
    document: 'F0002',
    date: '2026-11-20',
    amountMinor: 3_000_000,
    withheldOn: '2026-11-27',
    presumedMinor: 3_000_000,
    isrWithheldMinor: 810_000,
  };

  it('es, byte a byte, el del ejemplo', () => {
    const file = export609({ ...base, rows: [company, person] });
    expect(file.problems).toEqual([]);
    expect(file.fileName).toBe('DGII_F_609_999000004_202611.txt');
    expect(file.text).toBe(
      [
        '609|999000004|202611|2',
        'Proveedor Ficticio Uno LLC|2|000000001|840|2|24|0|INV 0001|20261103|59000.00|20261110|59000.00|15930.00',
        'Consultor Ficticio Dos|1|X0000000|724|2|22|0|F0002|20261120|30000.00|20261127|30000.00|8100.00',
      ].join('\r\n'),
    );
    expect(file.totals).toEqual({ count: 2, amountMinor: 8_900_000, presumedMinor: 8_900_000, isrWithheldMinor: 2_403_000 });
  });

  it('sin retención escribe los dos ceros y deja la fecha vacía', () => {
    const file = export609({ ...base, rows: [{ ...company, withheldOn: null, presumedMinor: 0, isrWithheldMinor: 0 }] });
    expect(file.problems).toEqual([]);
    expect(file.text!.split('\r\n')[1]!.split('|').slice(9)).toEqual(['59000.00', '', '0.00', '0.00']);
  });

  it.each([
    ['Diseños & Más, S.A.', 'Disenos Mas S A'],
    ['  Müller|Söhne\r\nGmbH ', 'Muller Sohne GmbH'],
    ['株式会社', ''],
  ])('limpia el texto: %j', (dirty, clean) => {
    expect(plainText(dirty)).toBe(clean);
  });

  it.each<[string, Partial<ForeignPaymentRow>, FilingProblemCode, Severity, number]>([
    ['sin nombre', { name: ' ' }, 'text_missing', 'blocks', 1],
    ['nombre que no se puede escribir', { name: '株式会社' }, 'text_characters', 'blocks', 1],
    ['nombre largo: se recorta y se avisa', { name: 'Proveedor '.repeat(8) }, 'text_too_long', 'warns', 1],
    ['sin número fiscal', { taxId: '' }, 'text_missing', 'blocks', 3],
    ['país con letras', { country: 'US' }, 'country_invalid', 'blocks', 4],
    ['país: República Dominicana', { country: '214' }, 'country_invalid', 'blocks', 4],
    ['sin detalle', { serviceDetail: null }, 'service_detail_missing', 'blocks', 6],
    ['detalle que no existe', { serviceDetail: 25 }, 'service_detail_invalid', 'blocks', 6],
    ['documento largo', { document: 'A'.repeat(31) }, 'text_too_long', 'blocks', 8],
    ['sin monto', { amountMinor: 0 }, 'amount_missing', 'blocks', 10],
    ['retención sin fecha', { withheldOn: null }, 'withheld_date_missing', 'blocks', 11],
    ['retenido en otro mes', { withheldOn: '2026-10-30' }, 'withheld_month_mismatch', 'blocks', 11],
    ['base mayor que lo facturado', { presumedMinor: 5_900_001 }, 'presumed_exceeds', 'warns', 12],
    ['ISR mayor que la base', { presumedMinor: 1_592_999 }, 'isr_exceeds_rate', 'blocks', 13],
  ])('%s', (_name, change, code, severity, column) => {
    const file = export609({ ...base, rows: [{ ...company, ...change }] });
    expect(file.problems.filter((p) => p.code === code)).toMatchObject([{ severity, column, row: 1, id: 'f1' }]);
    expect(file.text === null).toBe(file.problems.some((p) => p.severity === 'blocks'));
  });

  it('el mismo documento dos veces solo avisa: puede ser un pago en partes', () => {
    const file = export609({ ...base, rows: [company, { ...company, id: 'f9', withheldOn: '2026-11-25' }] });
    expect(file.problems).toMatchObject([{ code: 'voucher_repeated', severity: 'warns', id: 'f9' }]);
    expect(file.text).not.toBeNull();
  });
});

describe('países', () => {
  it.each([
    ['US', '840'],
    ['es', '724'],
    ['HT', '332'],
    ['AF', '004'],
    ['DO', '214'],
    ['XX', null],
  ])('%s → %s', (alpha, numeric) => {
    expect(countryNumeric(alpha)).toBe(numeric);
  });
  it('están todos y sin números repetidos', () => {
    expect(COUNTRY_CODES).toHaveLength(249);
    expect(new Set(COUNTRY_CODES.map(countryNumeric)).size).toBe(249);
  });
});
