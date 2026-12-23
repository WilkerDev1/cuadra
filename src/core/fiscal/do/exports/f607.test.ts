import { describe, expect, it } from 'vitest';
import { consumerSummary, export607, saleTotal, salesFor, type SaleRow } from './f607';
import type { FilingProblemCode, FilingRequest, Severity } from './common';

// Todos los RNC, cédulas y comprobantes de estas pruebas son inventados.
const TAXPAYER = { kind: 'rnc', value: '999000004' } as const;
const STATE = { kind: 'rnc', value: '999000022' } as const;
const PERSON = { kind: 'cedula', value: '99900000029' } as const;

const state: SaleRow = {
  id: 's1',
  reportMonth: '2026-11',
  customer: STATE,
  voucher: 'B1500000003',
  modifies: null,
  date: '2026-11-02',
  incomeType: 1,
  baseMinor: 10_000_000,
  vatMinor: 1_800_000,
  selectiveMinor: 0,
  otherTaxesMinor: 0,
  tipMinor: 0,
  collected: { transfer: 11_800_000 },
  withheldOn: '2026-11-28',
  vatWithheldMinor: 0,
  isrWithheldMinor: 500_000,
};
const consumer: SaleRow = {
  ...state,
  id: 's2',
  customer: PERSON,
  voucher: 'B0200000451',
  date: '2026-11-15',
  baseMinor: 26_000_000,
  vatMinor: 4_680_000,
  collected: { card: 30_680_000 },
  withheldOn: null,
  isrWithheldMinor: 0,
};
const plain: SaleRow = { ...state, id: 's3', voucher: 'B0100000010', withheldOn: null, isrWithheldMinor: 0 };
const small: SaleRow = { ...consumer, id: 's4', customer: null, voucher: 'B0200000452', baseMinor: 100_000, vatMinor: 18_000, collected: { cash: 118_000 } };
const smallNote: SaleRow = { ...small, id: 's5', voucher: 'B0400000001', modifies: 'B0200000452', collected: {} };

const run = (rows: SaleRow[], more: Partial<FilingRequest<SaleRow>> = {}) => export607({ taxpayer: TAXPAYER, period: '2026-11', today: '2026-12-10', rows, ...more });

describe('607: archivo', () => {
  it('es, byte a byte, el del ejemplo', () => {
    const file = run([state, consumer]);
    expect(file.problems).toEqual([]);
    expect(file.fileName).toBe('DGII_F_607_999000004_202611.txt');
    expect(file.text).toBe(
      [
        '607|999000004|202611|2',
        '999000022|1|B1500000003||1|20261102|20261128|100000.00|18000.00|||5000.00||||||118000.00|||||',
        '99900000029|2|B0200000451||1|20261115||260000.00|46800.00||||||||||306800.00||||',
      ].join('\r\n'),
    );
    expect(file.text!.split('\r\n').slice(1).map((l) => l.split('|').length)).toEqual([23, 23]);
  });

  it('una nota sobre consumo menor va sin comprador ni tipo', () => {
    const file = run([smallNote]);
    expect(file.problems).toEqual([]);
    expect(file.text!.split('\r\n')[1]).toBe('||B0400000001|B0200000452|1|20261115||1000.00|180.00||||||||||||||');
  });

  it('las notas de crédito restan en los totales', () => {
    const note = { ...plain, id: 'n', voucher: 'B0400000009', modifies: 'B0100000010', baseMinor: 1_000_000, vatMinor: 180_000, collected: {} };
    expect(run([plain, note]).totals).toMatchObject({ count: 2, baseMinor: 9_000_000, vatMinor: 1_620_000 });
  });
});

describe('607: qué líneas van en el mes', () => {
  it('sin e-CF ni consumo menor del tope', () => {
    const rows = [state, consumer, small, { ...plain, id: 'e', voucher: 'E310000000001' }];
    expect(salesFor('2026-11', rows).map((r) => r.id)).toEqual(['s1', 's2']);
  });
  it('justo en el tope sí va', () => {
    const at = { ...consumer, baseMinor: 25_000_000 };
    expect(salesFor('2026-11', [at])).toHaveLength(1);
    expect(salesFor('2026-11', [{ ...at, baseMinor: 24_999_999 }])).toEqual([]);
  });
  it('retenida después: sale en su mes sin retención y otra vez cuando se la retienen', () => {
    const late = { ...state, date: '2026-10-02', reportMonth: '2026-10' };
    expect(salesFor('2026-10', [late])).toEqual([{ ...late, withheldOn: null, isrWithheldMinor: 0 }]);
    expect(salesFor('2026-11', [late])).toEqual([late]);
    const file = run(salesFor('2026-11', [late]));
    expect(file.problems).toEqual([]);
    expect(file.totals).toMatchObject({ count: 1, baseMinor: 0, isrWithheldMinor: 500_000 });
  });
});

describe('607: comprobaciones', () => {
  type Case = [name: string, base: SaleRow, change: Partial<SaleRow>, code: FilingProblemCode, severity: Severity, column: number | null];
  it.each<Case>([
    ['sin comprador en crédito fiscal', plain, { customer: null }, 'party_missing', 'blocks', 1],
    ['consumo grande sin comprador', consumer, { customer: null }, 'party_missing', 'blocks', 1],
    ['pasaporte en crédito fiscal', plain, { customer: { kind: 'passport', value: 'X0000000' } }, 'party_kind', 'blocks', 2],
    ['pasaporte en régimen especial', plain, { voucher: 'B1400000001', customer: { kind: 'other', value: 'NIT123' } }, 'party_kind', 'blocks', 2],
    ['nota a pasaporte sobre crédito fiscal', plain, { voucher: 'B0400000001', modifies: 'B0100000010', customer: { kind: 'passport', value: 'X0000000' } }, 'party_must_be_registered', 'blocks', 2],
    ['pasaporte con barra', consumer, { customer: { kind: 'passport', value: 'X|1' } }, 'party_format', 'blocks', 1],
    ['pasaporte muy largo', consumer, { customer: { kind: 'passport', value: 'X00000000000' } }, 'party_format', 'warns', 1],
    ['RNC con dígito malo', plain, { customer: { kind: 'rnc', value: '999000021' } }, 'party_digit', 'warns', 1],
    ['registro único con otro RNC', plain, { voucher: 'B1200000001' }, 'party_must_be_self', 'blocks', 1],
    ['e-NCF', plain, { voucher: 'E310000000001' }, 'voucher_electronic', 'blocks', 3],
    ['comprobante de compras', plain, { voucher: 'B1100000001' }, 'voucher_type', 'blocks', 3],
    ['nota sin el que corrige', plain, { voucher: 'B0300000001' }, 'modifies_missing', 'blocks', 4],
    ['nota sobre un e-NCF', plain, { voucher: 'B0300000001', modifies: 'E310000000001' }, 'modifies_type', 'blocks', 4],
    ['nota sobre otra nota', plain, { voucher: 'B0300000001', modifies: 'B0400000001' }, 'modifies_type', 'blocks', 4],
    ['factura que dice corregir', plain, { modifies: 'B0100000001' }, 'modifies_unexpected', 'blocks', 4],
    ['sin tipo de ingreso', plain, { incomeType: null }, 'income_type_missing', 'blocks', 5],
    ['tipo de ingreso 7', plain, { incomeType: 7 }, 'income_type_invalid', 'blocks', 5],
    ['de otro mes, sin retención', plain, { date: '2026-10-31' }, 'late_document', 'blocks', 6],
    ['de un mes posterior', plain, { date: '2026-12-01' }, 'month_mismatch', 'blocks', 6],
    ['retención sin fecha', state, { withheldOn: null }, 'withheld_date_missing', 'blocks', 7],
    ['fecha de retención sin retención', plain, { withheldOn: '2026-11-28' }, 'withheld_date_unexpected', 'blocks', 7],
    ['retenida en otro mes', state, { withheldOn: '2026-12-02' }, 'withheld_month_mismatch', 'blocks', 7],
    ['sin monto', plain, { baseMinor: 0, vatMinor: 0, collected: {} }, 'amount_missing', 'blocks', 8],
    ['consumo menor del tope', consumer, { baseMinor: 24_999_999, vatMinor: 0, collected: { card: 24_999_999 } }, 'below_threshold', 'blocks', 8],
    ['ITBIS por encima del 18 %', plain, { vatMinor: 1_800_056, collected: { cash: 11_800_056 } }, 'vat_rate_exceeded', 'blocks', 9],
    ['le retuvieron más ITBIS del que facturó', state, { vatWithheldMinor: 1_800_001 }, 'vat_part_exceeds', 'warns', 10],
    ['exportación con propina', plain, { voucher: 'B1600000001', vatMinor: 0, tipMinor: 100, collected: { cash: 10_000_100 } }, 'amount_not_allowed', 'blocks', 16],
    ['nota sobre exportación con retención', state, { voucher: 'B0400000001', modifies: 'B1600000001', customer: STATE }, 'amount_not_allowed', 'blocks', 12],
    ['exportación de antes de abril de 2019', plain, { voucher: 'B1600000001', date: '2019-03-31' }, 'voucher_too_old', 'blocks', 6],
    ['las formas de venta no suman la factura', plain, { collected: { cash: 10_000_000 } }, 'total_mismatch', 'blocks', null],
    ['sin formas de venta', plain, { collected: {} }, 'total_mismatch', 'blocks', null],
    ['forma de venta negativa', plain, { collected: { cash: 11_800_001, credit: -1 } }, 'amount_invalid', 'blocks', 20],
  ])('%s', (_name, base, change, code, severity, column) => {
    const file = run([{ ...base, ...change }]);
    expect(file.problems.filter((p) => p.code === code)).toMatchObject([{ code, severity, column, row: 1, id: base.id }]);
    expect(file.text === null).toBe(file.problems.some((p) => p.severity === 'blocks'));
  });

  it.each<[string, SaleRow, Partial<SaleRow>]>([
    ['pasaporte en consumo grande', consumer, { customer: { kind: 'passport', value: 'X0000000' } }],
    ['pasaporte en exportación', plain, { voucher: 'B1600000001', customer: { kind: 'other', value: 'NIT123' }, vatMinor: 0, collected: { transfer: 10_000_000 } }],
    ['registro único con el propio', plain, { voucher: 'B1200000001', customer: TAXPAYER }],
    ['cobro repartido', plain, { collected: { cash: 1_800_000, transfer: 5_000_000, credit: 5_000_000 } }],
    ['nota de crédito sin formas de venta', plain, { voucher: 'B0400000001', modifies: 'B0100000010', collected: {} }],
  ])('pasa: %s', (_name, base, change) => {
    expect(run([{ ...base, ...change }]).problems).toEqual([]);
  });
});

describe('resumen de facturas de consumo', () => {
  it('cuenta todas las B02 del mes, también las del detalle, y nada más', () => {
    const s = consumerSummary('2026-11', [state, consumer, small, plain, { ...small, id: 'x', reportMonth: '2026-10' }, { ...small, id: 'e', voucher: 'E320000000001' }]);
    expect(s).toMatchObject({ count: 2, baseMinor: 26_100_000, vatMinor: 4_698_000, totalMinor: 30_798_000, ids: ['s2', 's4'], confirmed: true });
    expect(s.collected).toEqual({ cash: 118_000, transfer: 0, card: 30_680_000, credit: 0, gift: 0, barter: 0, other: 0 });
  });
  it('las notas de crédito van aparte y sin confirmar', () => {
    const s = consumerSummary('2026-11', [small, smallNote]);
    expect(s).toMatchObject({ count: 1, baseMinor: 100_000, creditNotes: { count: 1, baseMinor: 100_000, vatMinor: 18_000, ids: ['s5'] }, confirmed: false });
  });
  it('señala la que llega al tope solo con impuestos', () => {
    const edge = { ...small, id: 'edge', baseMinor: 24_000_000, vatMinor: 4_320_000, collected: { cash: 28_320_000 } };
    expect(consumerSummary('2026-11', [edge])).toMatchObject({ count: 1, unclearIds: ['edge'], confirmed: false });
  });
  it('un mes sin consumo va en cero', () => {
    expect(consumerSummary('2026-11', [plain])).toMatchObject({ count: 0, baseMinor: 0, totalMinor: 0, confirmed: true });
  });
  it('las formas de venta suman el total', () => {
    const rows = Array.from({ length: 300 }, (_, i): SaleRow => {
      const baseMinor = 1 + ((i * 7_919_333) % 40_000_000);
      const row = { ...small, id: `c${i}`, baseMinor, vatMinor: Math.floor((baseMinor * 18) / 100), tipMinor: i % 97 };
      const total = saleTotal(row);
      const cash = i % 2 === 0 ? total : Math.floor(total / 3);
      return { ...row, collected: { cash, card: total - cash } };
    });
    const s = consumerSummary('2026-11', rows);
    expect(Object.values(s.collected).reduce((a, b) => a + b, 0)).toBe(s.totalMinor);
    expect(s.totalMinor).toBe(s.baseMinor + s.vatMinor + s.selectiveMinor + s.otherTaxesMinor + s.tipMinor);
  });
});
