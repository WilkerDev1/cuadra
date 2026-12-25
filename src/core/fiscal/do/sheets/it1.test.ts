import { describe, expect, it } from 'vitest';
import type { SheetBox } from './sheet';
import { it1Sheet, type It1Input, type It1Purchase, type It1Sale } from './it1';

// Datos inventados.
const sale: It1Sale = {
  id: 'v1',
  reportMonth: '2026-11',
  customer: { kind: 'rnc', value: '999000012' },
  voucher: 'B0100000001',
  modifies: null,
  date: '2026-11-05',
  incomeType: 1,
  baseMinor: 10_000_000,
  vatMinor: 1_800_000,
  selectiveMinor: 0,
  otherTaxesMinor: 0,
  tipMinor: 0,
  collected: { transfer: 11_800_000 },
  withheldOn: null,
  vatWithheldMinor: 0,
  isrWithheldMinor: 0,
  treatments: { general: 10_000_000 },
  withheldBy: null,
  modifiesDate: null,
};
const exempt: It1Sale = { ...sale, id: 'v2', voucher: 'E320000000001', customer: null, vatMinor: 0, baseMinor: 5_000_000, collected: { cash: 5_000_000 }, treatments: { exempt: 5_000_000 } };
const purchase: It1Purchase = {
  id: 'c1',
  reportMonth: '2026-11',
  supplier: { kind: 'rnc', value: '999000012' },
  voucher: 'B0100000125',
  modifies: null,
  date: '2026-11-05',
  paidOn: '2026-11-05',
  expenseType: 9,
  servicesMinor: 0,
  goodsMinor: 2_000_000,
  vatMinor: 360_000,
  vatWithheldMinor: 0,
  vatProportionalMinor: 0,
  vatToCostMinor: 0,
  isrType: null,
  isrWithheldMinor: 0,
  selectiveMinor: 0,
  otherTaxesMinor: 0,
  tipMinor: 0,
  paymentMethod: 2,
  use: 'goods',
  costReason: 'other',
  withholdingBox: null,
  vatHeldOn: [360_000],
  reduced: false,
};
const run = (more: Partial<It1Input> = {}) => it1Sheet({ period: '2026-11', sales: [sale], purchases: [purchase], ...more });
const at = (boxes: SheetBox[], ...names: string[]) => names.map((n) => boxes.find((b) => b.box === n)?.amountMinor);

describe('hoja del IT-1', () => {
  it('ventas menos compras', () => {
    const r = run();
    expect(at(r.annex, 'A1', 'A11', 'A13', 'A19', 'A20', 'A26')).toEqual([10_000_000, 10_000_000, 11_800_000, 11_800_000, 10_000_000, 10_000_000]);
    expect(at(r.boxes, '1', '9', '10', '11', '16', '21', '22', '23', '25', '26', '33', '38', '68')).toEqual([
      10_000_000, 0, 10_000_000, 10_000_000, 1_800_000, 1_800_000, 360_000, 0, 360_000, 1_440_000, 1_440_000, 1_440_000, 1_440_000,
    ]);
    expect(r).toMatchObject({ toPayMinor: 1_440_000, newCreditMinor: 0, withholdingToPayMinor: 0, totalMinor: 1_440_000, checks: [] });
    expect(r.boxes.find((b) => b.box === '11')).toMatchObject({ from: 'entries', ids: ['v1'] });
    expect(r.boxes.find((b) => b.box === '16')).toMatchObject({ from: 'formula', of: ['11'] });
  });

  it('proporcionalidad: dos tercios gravados', () => {
    const r = run({ sales: [sale, exempt], purchases: [{ ...purchase, vatProportionalMinor: 360_000 }] });
    expect(r.proportionBp).toBe(6667);
    expect(at(r.paid.local, 'A50', 'A53', 'A55', 'A56')).toEqual([0, 360_000, 240_012, 240_012]);
    expect(r.paid.local.find((b) => b.box === 'A55')?.confirmed).toBe(false);
    expect(r.boxes.find((b) => b.box === '26')).toMatchObject({ amountMinor: 1_559_988, confirmed: false });
  });

  it('exportar servicios no suma al coeficiente; exportar bienes y vender a un régimen especial, sí', () => {
    const only = (treatments: It1Sale['treatments']) => run({ sales: [sale, { ...exempt, treatments }] }).proportionBp;
    expect(only({ export_services: 5_000_000 })).toBe(6667);
    expect(only({ export_goods: 5_000_000 })).toBe(10_000);
    expect(only({ exempt_buyer: 5_000_000 })).toBe(10_000);
    expect(run({ sales: [] }).proportionBp).toBeNull();
  });

  it('avisa de lo que la ley saca del coeficiente y el formulario no', () => {
    const asset = { ...sale, id: 'v3', treatments: { asset: 10_000_000 } };
    const r = run({ sales: [sale, exempt, asset], purchases: [{ ...purchase, vatProportionalMinor: 1 }] });
    expect(r.checks).toContainEqual({ code: 'proportion_exclusions', ids: ['v3'] });
    expect(run({ sales: [], purchases: [{ ...purchase, vatProportionalMinor: 1 }] }).checks).toContainEqual({ code: 'proportion_undefined' });
  });

  it('una nota de crédito de hasta 30 días resta; pasada esa fecha, ya no', () => {
    const note: It1Sale = { ...sale, id: 'n', voucher: 'B0400000001', modifies: 'B0100000001', baseMinor: 1_000_000, vatMinor: 180_000, collected: {}, treatments: { general: 1_000_000 }, date: '2026-11-30', modifiesDate: '2026-10-31' };
    const early = run({ sales: [sale, note] });
    expect(at(early.boxes, '1', '10', '11', '21')).toEqual([9_000_000, 9_000_000, 9_000_000, 1_620_000]);
    expect(early.checks).toEqual([]);
    const late = run({ sales: [sale, { ...note, modifiesDate: '2026-10-30' }] });
    expect(at(late.annex, 'A4', 'A9', 'A11', 'A43')).toEqual([1_000_000, 1_000_000, 10_000_000, 1_000_000]);
    expect(at(late.boxes, '10', '11', '21')).toEqual([10_000_000, 10_000_000, 1_800_000]);
    expect(late.checks).toEqual([{ code: 'late_note', id: 'n' }]);
    expect(run({ sales: [sale, { ...note, modifiesDate: null }] }).checks).toEqual([{ code: 'note_date_missing', id: 'n' }]);
  });

  it('lo que le retuvieron baja el pago, cada quien en su casilla', () => {
    const r = run({
      sales: [{ ...sale, withheldOn: '2026-11-20', vatWithheldMinor: 540_000, withheldBy: 'company' }],
      withheld: [{ id: 't1', by: 'cards', amountMinor: 20_000 }],
    });
    expect(at(r.annex, 'A27', 'A29', 'A33')).toEqual([20_000, 540_000, 560_000]);
    expect(r.toPayMinor).toBe(880_000);
  });

  it('una venta de otro mes solo trae su retención', () => {
    const old = { ...sale, id: 'v0', reportMonth: '2026-10', date: '2026-10-05', withheldOn: '2026-11-20', vatWithheldMinor: 540_000, withheldBy: 'company' as const };
    const r = run({ sales: [sale, old] });
    expect(at(r.boxes, '1', '30')).toEqual([10_000_000, 540_000]);
    expect(run({ sales: [{ ...old, withheldBy: null }] }).checks).toEqual([{ code: 'withheld_by_missing', id: 'v0' }]);
  });

  it('el saldo a favor pasa al mes siguiente y no paga lo retenido a otros', () => {
    const fees = { ...purchase, id: 'c2', servicesMinor: 1_000_000, goodsMinor: 0, vatMinor: 180_000, vatWithheldMinor: 180_000, vatHeldOn: [180_000], withholdingBox: 39, use: 'services' as const };
    const r = run({ purchases: [fees], previousCreditMinor: 2_000_000 });
    expect(at(r.boxes, '33', '34', '39', '41', '50', '60', '67', '68')).toEqual([0, 380_000, 1_000_000, 1_000_000, 180_000, 180_000, 180_000, 180_000]);
    expect(r).toMatchObject({ toPayMinor: 0, newCreditMinor: 380_000, withholdingToPayMinor: 180_000, totalMinor: 180_000, checks: [] });
  });

  it.each<[string, Partial<It1Purchase>, string[], number[]]>([
    ['30 % entre sociedades', { withholdingBox: 43, vatWithheldMinor: 108_000 }, ['43', '52', '60'], [2_000_000, 108_000, 108_000]],
    ['seguridad', { withholdingBox: 42, vatWithheldMinor: 360_000 }, ['42', '51', '60'], [2_000_000, 360_000, 360_000]],
    ['proveedor del RST', { withholdingBox: 44, vatWithheldMinor: 360_000 }, ['44', '53', '55', '60'], [2_000_000, 360_000, 360_000, 360_000]],
    ['proveedor del RST al 16 %', { withholdingBox: 44, reduced: true, vatMinor: 320_000, vatWithheldMinor: 320_000, vatHeldOn: [320_000] }, ['44', '45', '54', '60'], [0, 2_000_000, 320_000, 320_000]],
    ['comprobante de compras al 16 %', { withholdingBox: 47, reduced: true, vatMinor: 320_000, vatWithheldMinor: 320_000, vatHeldOn: [320_000] }, ['48', '57', '58', '60'], [2_000_000, 320_000, 320_000, 320_000]],
  ])('sección A: %s', (_name, change, names, amounts) => {
    const r = run({ purchases: [{ ...purchase, ...change }] });
    expect(at(r.boxes, ...names)).toEqual(amounts);
    expect(r.checks).toEqual([]);
  });

  it('una compra de otro mes pagada en este solo trae lo retenido', () => {
    const old = { ...purchase, reportMonth: '2026-10', date: '2026-10-05', withholdingBox: 43, vatWithheldMinor: 108_000 };
    const r = run({ purchases: [old] });
    expect(at(r.boxes, '22', '60')).toEqual([0, 108_000]);
  });

  it('si la 60 no llega a lo retenido, la Oficina Virtual no deja enviar', () => {
    const r = run({ purchases: [{ ...purchase, withholdingBox: 43, vatWithheldMinor: 360_000 }] });
    expect(r.checks).toEqual([{ code: 'withheld_differs', boxMinor: 108_000, withheldMinor: 360_000, blocks: true }]);
  });

  it('reparte el ITBIS de bienes y servicios, y lo del costo, en su casilla', () => {
    const mixed = { ...purchase, servicesMinor: 500_000, goodsMinor: 1_500_000, vatToCostMinor: 100_000, costReason: 'building' as const };
    const r = run({ purchases: [mixed] });
    expect(at(r.paid.services, 'A46', 'A50', 'A56')).toEqual([25_000, 65_000, 65_000]);
    expect(at(r.paid.local, 'A46', 'A50', 'A56')).toEqual([75_000, 195_000, 195_000]);
  });

  it('importaciones aparte', () => {
    const r = run({ imports: [{ id: 'd1', vatMinor: 100_000, toCostMinor: 10_000, proportionalMinor: 0, use: 'exports', costReason: 'exempt' }] });
    expect(at(r.paid.imports, 'A45', 'A49', 'A56')).toEqual([10_000, 90_000, 90_000]);
    expect(at(r.boxes, '24')).toEqual([90_000]);
  });

  it('dice cuando el reparto de una venta no la suma o el ITBIS facturado no es el de la tasa', () => {
    expect(run({ sales: [{ ...sale, treatments: { general: 9_000_000 } }] }).checks).toContainEqual({ code: 'treatment_mismatch', id: 'v1', baseMinor: 10_000_000, assignedMinor: 9_000_000 });
    expect(run({ sales: [{ ...sale, vatMinor: 1_700_000 }] }).checks).toEqual([{ code: 'charged_differs', boxMinor: 1_800_000, chargedMinor: 1_700_000 }]);
  });

  it('un mes vacío sale en cero', () => {
    const r = run({ sales: [], purchases: [] });
    expect(r).toMatchObject({ toPayMinor: 0, newCreditMinor: 0, totalMinor: 0, checks: [] });
    expect([...r.annex, ...r.boxes].every((b) => b.amountMinor === 0)).toBe(true);
  });

  it('las cuentas cierran con cualquier mezcla', () => {
    const kinds = ['general', 'reduced', 'exempt', 'exempt_buyer', 'exempt_producer', 'export_goods', 'export_services', 'asset'] as const;
    const list = Array.from({ length: 120 }, (_, i): It1Sale => {
      const baseMinor = 1000 + ((i * 7_919_333) % 3_000_000);
      const kind = kinds[i % kinds.length]!;
      const vatMinor = kind === 'general' || kind === 'asset' ? Math.round(baseMinor * 0.18) : kind === 'reduced' ? Math.round(baseMinor * 0.16) : 0;
      return { ...sale, id: `v${i}`, baseMinor, vatMinor, collected: { cash: baseMinor + vatMinor }, treatments: { [kind]: baseMinor }, incomeType: 1 + (i % 6) };
    });
    const buys = Array.from({ length: 60 }, (_, i): It1Purchase => {
      const goodsMinor = 1000 + ((i * 6_700_417) % 1_000_000);
      const vatMinor = Math.floor(goodsMinor * 0.18);
      return { ...purchase, id: `c${i}`, goodsMinor, servicesMinor: i * 31, vatMinor, vatToCostMinor: i % 3 === 0 ? 50 : 0, vatProportionalMinor: i % 4 === 0 ? 70 : 0 };
    });
    const r = run({ sales: list, purchases: buys });
    const box = (n: string) => at(r.boxes, n)[0]!;
    expect(box('10')).toBe([11, 12, 13, 14, 15].reduce((sum, n) => sum + box(String(n)), 0));
    expect(at(r.annex, 'A26')).toEqual(at(r.annex, 'A11'));
    // Lo que se reparte entre las casillas 45 a 53 es todo el ITBIS de las compras.
    const spread = Object.values(r.paid).flat().filter((b) => ['A48', 'A52', 'A53'].includes(b.box)).reduce((sum, b) => sum + b.amountMinor, 0);
    expect(spread).toBe(buys.reduce((sum, p) => sum + p.vatMinor, 0));
    expect(r.checks.filter((c) => c.code !== 'proportion_exclusions')).toEqual([]);
  });
});
