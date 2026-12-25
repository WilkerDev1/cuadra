import { describe, expect, it } from 'vitest';
import type { TaxIdValue } from '../tax-id';
import { voucherIssues, type VoucherEntry, type VoucherIssuesInput } from './voucher-issues';
import { cpuNow } from '../../../test/cpu';

// Documentos y números inventados.
const SUPPLIER: TaxIdValue = { kind: 'rnc', value: '999000012' };
const OTHER: TaxIdValue = { kind: 'rnc', value: '999000022' };
let last = 0;
const entry = (o: Partial<VoucherEntry> = {}): VoucherEntry => ({
  id: `e${(last += 1)}`,
  side: 'received',
  number: 'B0100000001',
  declined: false,
  voided: false,
  party: SUPPLIER,
  date: '2026-11-10',
  reportMonth: '2026-11',
  expenseType: 2,
  vat: [{ baseMinor: 100_000, amountMinor: 18_000 }],
  vatToCostMinor: 0,
  totalMinor: 118_000,
  modifies: null,
  changedAt: '2026-11-10T15:00:00Z',
  ...o,
});
const issued = (n: number, o: Partial<VoucherEntry> = {}) => entry({ side: 'issued', number: `B01${String(n).padStart(8, '0')}`, expenseType: null, ...o });
const check = (entries: VoucherEntry[], more: Partial<VoucherIssuesInput> = {}) => voucherIssues({ month: '2026-11', entries, ...more });
const codes = (entries: VoucherEntry[], more: Partial<VoucherIssuesInput> = {}) => check(entries, more).map((i) => i.code);

describe('un comprobante', () => {
  it.each<[string, Partial<VoucherEntry>, string[]]>([
    ['correcto', {}, []],
    ['falta', { number: null }, ['missing']],
    ['falta, con espacios', { number: '  ' }, ['missing']],
    ['«No tiene»', { number: null, declined: true }, []],
    ['salida que no va al 606', { number: null, expenseType: null, vat: [] }, []],
    ['con ITBIS y sin tipo de gasto', { number: null, expenseType: null }, ['missing']],
    ['venta sin comprobante', { number: null, side: 'issued' }, []],
    ['mal escrito', { number: 'B01123' }, ['malformed']],
    ['escrito con separador: se entiende', { number: 'b01-123' }, []],
    ['sin RNC', { party: null }, ['no_tax_id']],
    ['con pasaporte', { party: { kind: 'passport', value: 'X1' } }, ['no_tax_id']],
    ['dígito verificador dudoso: es su número', { party: { kind: 'rnc', value: '999000013' } }, []],
    ['gasto menor: lleva el RNC propio', { number: 'B1300000001', party: null, vat: [] }, []],
    ['pago al exterior', { number: 'E470000000001', party: null, vat: [] }, []],
    ['compra a informal sin cédula', { number: 'B1100000001', party: null }, ['no_tax_id']],
    ['consumo con ITBIS por adelantar', { number: 'B0200000001' }, ['no_credit']],
    ['consumo con el ITBIS en el costo', { number: 'B0200000001', vatToCostMinor: 18_000 }, []],
    ['consumo sin saber de quién: no va al 606', { number: 'E320000000001', party: null, vatToCostMinor: 18_000 }, []],
    ['anulado: no se reclama', { number: 'B0200000001', party: null, voided: true }, []],
  ])('%s', (_name, o, expected) => {
    expect(codes([entry(o)])).toEqual(expected);
  });

  it('propone la corrección de lo mal escrito', () => {
    expect(check([entry({ number: 'B0100O00123' })])[0]).toMatchObject({ code: 'malformed', data: { reason: 'characters', suggestion: 'B0100000123' } });
  });

  it.each<[string, number, number, boolean]>([
    ['18 %', 100_000, 18_000, false],
    ['16 %', 100_000, 16_000, false],
    ['exento', 100_000, 0, false],
    ['18 % con un peso de más', 100_000, 18_100, false],
    ['18 % con un peso y un centavo', 100_000, 18_101, true],
    ['12 %', 100_000, 12_000, true],
    ['sobre el total', 118_000, 18_000, true],
  ])('ITBIS %s', (_name, baseMinor, amountMinor, unusual) => {
    expect(codes([entry({ vat: [{ baseMinor, amountMinor }] })])).toEqual(unusual ? ['vat_unusual'] : []);
  });

  it('mira cada línea por separado: una factura con dos tasas está bien', () => {
    expect(codes([entry({ vat: [{ baseMinor: 100_000, amountMinor: 18_000 }, { baseMinor: 50_000, amountMinor: 8_000 }, { baseMinor: 30_000, amountMinor: 0 }] })])).toEqual([]);
    expect(check([entry({ vat: [{ baseMinor: 100_000, amountMinor: 16_900 }] })])[0]!.data).toEqual({ base: 100_000, amount: 16_900, expected: 16_000, rateBp: 1600 });
  });
});

describe('se repite', () => {
  it('mismo RNC y número, aunque el otro sea de otro mes o esté escrito distinto', () => {
    const old = entry({ id: 'a', number: 'b01-1', reportMonth: '2026-08' });
    expect(check([old, entry({ id: 'b' })])).toEqual([{ code: 'repeated', id: 'b', others: ['a'], data: { number: 'B0100000001' } }]);
  });
  it.each<[string, Partial<VoucherEntry>]>([
    ['otro suplidor con el mismo número', { party: OTHER }],
    ['el otro está anulado', { voided: true }],
    ['una venta mía con ese número', { side: 'issued' }],
  ])('no se repite: %s', (_name, o) => {
    expect(codes([entry(), entry(o)])).toEqual([]);
  });
  it('las mías se comparan sin mirar el cliente', () => {
    expect(codes([issued(5), issued(5, { party: OTHER })])).toEqual(['repeated', 'repeated']);
  });
});

describe('hueco propio', () => {
  it('dice el tramo que falta, en el mes del que viene después', () => {
    const list = [issued(8, { id: 'c' }), issued(3, { id: 'a', reportMonth: '2026-10' }), issued(4, { id: 'b' })];
    expect(check(list)).toEqual([{ code: 'own_gap', id: 'c', others: ['b'], data: { from: 'B0100000005', to: 'B0100000007', count: 3, form: '608' } }]);
    expect(codes(list, { month: '2026-10' })).toEqual([]);
  });
  it('un anulado ocupa su número', () => {
    expect(codes([issued(1), issued(2, { voided: true }), issued(3)])).toEqual([]);
  });
  it('cada tipo es su secuencia; los comprobantes de los suplidores no cuentan', () => {
    expect(codes([issued(1), issued(9, { number: 'B1500000009' }), entry({ number: 'B0100000007' })])).toEqual([]);
  });
  it('los que pone quien compra también son secuencia propia', () => {
    expect(codes([entry({ number: 'B1300000001', vat: [] }), entry({ number: 'B1300000003', vat: [] })])).toEqual(['own_gap']);
  });
  it('un salto entre dos rangos autorizados no es un hueco', () => {
    const list = [issued(49), issued(101)];
    const ranges = [{ prefix: 'B01', from: 1, to: 50 }, { prefix: 'B01', from: 101, to: 150 }];
    expect(check(list, { ranges }).map((i) => i.data)).toEqual([{ from: 'B0100000050', to: 'B0100000050', count: 1, form: '608' }]);
    expect(check(list).map((i) => i.data.count)).toEqual([51]);
  });
  it('un e-NCF que falta no va al 608', () => {
    expect(check([issued(0, { number: 'E310000000001' }), issued(0, { number: 'E310000000003' })])[0]!.data).toEqual({ from: 'E310000000002', to: 'E310000000002', count: 1, form: null });
  });
});

describe('notas de crédito', () => {
  const note = (n: number, totalMinor: number, o: Partial<VoucherEntry> = {}) => issued(n, { number: `B04${String(n).padStart(8, '0')}`, modifies: 'B0100000001', totalMinor, ...o });
  it('avisa en la nota que hace pasar del total', () => {
    const list = [issued(1, { id: 'f' }), note(1, 100_000, { id: 'n1', date: '2026-11-11' }), note(2, 18_001, { id: 'n2', date: '2026-11-12' })];
    expect(check(list)).toEqual([{ code: 'notes_exceed', id: 'n2', others: ['f', 'n1'], data: { number: 'B0100000001', total: 118_000, notes: 118_001 } }]);
  });
  it('justo el total está bien, y sin el original no se sabe', () => {
    expect(codes([issued(1), note(1, 118_000)])).toEqual([]);
    expect(codes([note(1, 999_999)])).toEqual([]);
  });
  it('la nota de un suplidor no toca la factura de otro', () => {
    expect(codes([entry(), entry({ number: 'B0400000001', modifies: 'B0100000001', party: OTHER, totalMinor: 500_000 })])).toEqual([]);
  });
});

describe('mes ya enviado', () => {
  const filed = [{ form: '606' as const, period: '2026-11', filedAt: '2026-12-14T12:00:00Z' }];
  const late = '2026-12-20T09:00:00Z';
  it('solo lo que se tocó después de enviarlo', () => {
    expect(check([entry({ number: 'B0100000001' }), entry({ id: 'x', number: 'B0100000002', changedAt: late })], { filed })).toEqual([
      { code: 'month_filed', id: 'x', others: [], data: { form: '606', period: '2026-11', filedAt: '2026-12-14T12:00:00Z' } },
    ]);
  });
  it('cada archivo por su lado', () => {
    expect(codes([issued(1, { changedAt: late })], { filed })).toEqual([]);
    expect(codes([entry({ number: 'B0200000001', vatToCostMinor: 18_000, changedAt: late })], { filed })).toEqual([]);
    const all = [...filed, { form: '607' as const, period: '2026-11', filedAt: '2026-12-14' }, { form: '608' as const, period: '2026-11', filedAt: '2026-12-14' }];
    expect(check([issued(1, { voided: true, changedAt: late })], { filed: all }).map((i) => i.data.form)).toEqual(['607', '608']);
  });
  it('pasado a otro mes, deja de contar', () => {
    expect(codes([entry({ reportMonth: '2026-12', changedAt: late })], { filed })).toEqual([]);
  });
});

it('salen ordenados por problema y luego como entraron, y no se cambia la lista', () => {
  const list = Object.freeze([entry({ id: 'a', party: null, number: 'B0100000009' }), entry({ id: 'b', number: null }), entry({ id: 'c', number: 'X' }), entry({ id: 'd', number: null })]) as VoucherEntry[];
  expect(check(list).map((i) => `${i.code}:${i.id}`)).toEqual(['missing:b', 'missing:d', 'malformed:c', 'no_tax_id:a']);
});

it('diez mil comprobantes no lo atascan', () => {
  const list = Array.from({ length: 10_000 }, (_, i) => issued(i + 1));
  const start = cpuNow();
  expect(check(list)).toEqual([]);
  expect(cpuNow() - start).toBeLessThan(2000);
});
