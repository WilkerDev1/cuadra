import { describe, expect, it } from 'vitest';
import { export606, purchasesFor, type PurchaseRow } from './f606';
import { applyRateHalfDown } from '../rounding';
import { withholdingFor } from '../withholding';
import type { FilingProblemCode, FilingRequest, Severity } from './common';

// Todos los RNC, cédulas, nombres y comprobantes de estas pruebas son inventados.
const TAXPAYER = { kind: 'rnc', value: '999000004' } as const;
const COMPANY = { kind: 'rnc', value: '999000012' } as const;
const PERSON = { kind: 'cedula', value: '99900000011' } as const;

const goods: PurchaseRow = {
  id: 'p1',
  reportMonth: '2026-11',
  supplier: COMPANY,
  voucher: 'B0100000125',
  modifies: null,
  date: '2026-11-05',
  paidOn: '2026-11-05',
  expenseType: 9,
  servicesMinor: 0,
  goodsMinor: 1_000_000,
  vatMinor: 180_000,
  vatWithheldMinor: 0,
  vatProportionalMinor: 0,
  vatToCostMinor: 0,
  isrType: null,
  isrWithheldMinor: 0,
  selectiveMinor: 0,
  otherTaxesMinor: 0,
  tipMinor: 0,
  paymentMethod: 2,
};
const fees: PurchaseRow = {
  ...goods,
  id: 'p2',
  supplier: PERSON,
  voucher: 'B0100000007',
  date: '2026-11-18',
  paidOn: '2026-11-20',
  expenseType: 2,
  servicesMinor: 2_000_000,
  goodsMinor: 0,
  vatMinor: 360_000,
  vatWithheldMinor: 360_000,
  isrType: 2,
  isrWithheldMinor: 300_000,
};
const run = (rows: PurchaseRow[], more: Partial<FilingRequest<PurchaseRow>> = {}) => export606({ taxpayer: TAXPAYER, period: '2026-11', today: '2026-12-10', rows, ...more });
const line = (row: PurchaseRow) => run([row]).text?.split('\r\n')[1]?.split('|') ?? [];

describe('606: archivo', () => {
  it('es, byte a byte, el del ejemplo', () => {
    const file = run([goods, fees]);
    expect(file.problems).toEqual([]);
    expect(file.fileName).toBe('DGII_F_606_999000004_202611.TXT');
    expect(file.text).toBe(
      [
        '606|999000004|202611|2',
        '999000012|1|09|B0100000125||20261105|20261105||10000.00|10000.00|1800.00||||1800.00||||||||02',
        '99900000011|2|02|B0100000007||20261118|20261120|20000.00||20000.00|3600.00|3600.00|||3600.00||02|3000.00|||||02',
      ].join('\r\n'),
    );
  });

  it('solo ASCII, 23 columnas, sin línea final ni líneas en blanco', () => {
    const { text } = run([goods, fees]);
    // oxlint-disable-next-line no-control-regex -- se comprueba justo eso
    expect(text).toMatch(/^[\x20-\x7e\r\n]+$/);
    const lines = text!.split('\r\n');
    expect(lines.every((l) => l !== '')).toBe(true);
    expect(lines.slice(1).map((l) => l.split('|').length)).toEqual([23, 23]);
  });

  it('la columna 15 va siempre y es la 11 menos la 14, también cuando da cero', () => {
    const columns = (row: PurchaseRow) => [11, 14, 15].map((n) => line(row)[n - 1]);
    expect(columns({ ...goods, vatToCostMinor: 180_000 })).toEqual(['1800.00', '1800.00', '0.00']);
    expect(columns({ ...goods, vatToCostMinor: 50_000 })).toEqual(['1800.00', '500.00', '1300.00']);
    expect(columns({ ...goods, vatMinor: 0 })).toEqual(['', '', '0.00']);
  });

  it('escribe 0.00 en el ITBIS retenido donde la herramienta no admite el vacío', () => {
    const purchase = { ...goods, supplier: PERSON, voucher: 'B1100000001' };
    expect(line(purchase)[11]).toBe('0.00');
    expect(line({ ...purchase, vatWithheldMinor: 180_000 })[11]).toBe('1800.00');
    expect(line({ ...purchase, vatMinor: 0 })[11]).toBe('');
    const late = { ...fees, date: '2026-10-18', vatWithheldMinor: 0, reportMonth: '2026-10' };
    expect(line(late)[11]).toBe('0.00');
  });

  it('un e-NCF va igual', () => {
    expect(line({ ...goods, voucher: 'E310000000001' })[3]).toBe('E310000000001');
  });
});

describe('606: qué líneas van en el mes', () => {
  const credit = { ...fees, id: 'c', date: '2026-10-20', reportMonth: '2026-10', paidOn: '2026-11-20' };
  it('una compra a crédito sale en su mes sin pago ni retención', () => {
    expect(purchasesFor('2026-10', [credit])).toEqual([{ ...credit, paidOn: null, vatWithheldMinor: 0, isrType: null, isrWithheldMinor: 0, paymentMethod: 4 }]);
  });
  it('y vuelve a salir en el mes del pago, con su fecha, si se retuvo', () => {
    expect(purchasesFor('2026-11', [credit])).toEqual([credit]);
    expect(run(purchasesFor('2026-11', [credit])).problems).toEqual([]);
  });
  it('sin retención no se repite', () => {
    const plain = { ...credit, vatWithheldMinor: 0, isrType: null, isrWithheldMinor: 0 };
    expect(purchasesFor('2026-11', [plain])).toEqual([]);
    expect(purchasesFor('2026-12', [credit])).toEqual([]);
    expect(purchasesFor('2026-09', [credit])).toEqual([]);
  });
  it('lo retenido suma en el mes del pago y el monto en el suyo', () => {
    const { totals } = run(purchasesFor('2026-11', [credit, goods]));
    expect(totals).toMatchObject({ count: 2, totalMinor: 1_000_000, vatMinor: 180_000, vatWithheldMinor: 360_000, isrWithheldMinor: 300_000 });
  });
});

describe('606: pago al exterior', () => {
  it('lo retenido no va en las columnas 17 y 18, ni con el 27 %: se informa en el 609 y en el IR-17', () => {
    const file = run([{ ...goods, voucher: 'E470000000001', supplier: TAXPAYER, vatMinor: 0, isrType: 3, servicesMinor: 1_000_000, goodsMinor: 0, isrWithheldMinor: 270_000 }]);
    expect(file.problems).toEqual([]);
    expect(file.content.split('\r\n')[1]!.split('|').slice(16, 18)).toEqual(['', '']);
    expect(file.totals.isrWithheldMinor).toBe(0);
  });
});

describe('606: comprobaciones', () => {
  type Case = [name: string, row: Partial<PurchaseRow>, code: FilingProblemCode, severity: Severity, column: number | null];
  const check = (base: PurchaseRow, cases: Case[]) =>
    it.each(cases)('%s', (_name, change, code, severity, column) => {
      const file = run([{ ...base, ...change }]);
      expect(file.problems.filter((p) => p.code === code)).toMatchObject([{ code, severity, column, row: 1, id: base.id }]);
      expect(file.text === null).toBe(file.problems.some((p) => p.severity === 'blocks'));
    });

  describe('sobre una compra de bienes', () => {
    check(goods, [
      ['sin proveedor', { supplier: null }, 'party_missing', 'blocks', 1],
      ['pasaporte: no existe aquí', { supplier: { kind: 'passport', value: 'X0000000' } }, 'party_kind', 'blocks', 2],
      ['RNC con una cifra de menos', { supplier: { kind: 'rnc', value: '99900001' } }, 'party_format', 'blocks', 1],
      ['RNC con dígito verificador malo', { supplier: { kind: 'rnc', value: '999000013' } }, 'party_digit', 'warns', 1],
      ['todo ceros', { supplier: { kind: 'cedula', value: '00000000000' } }, 'party_format', 'blocks', 1],
      ['consumo: no va', { voucher: 'B0200000125' }, 'voucher_type', 'blocks', 4],
      ['consumo electrónico: tampoco', { voucher: 'E320000000125' }, 'voucher_type', 'blocks', 4],
      ['exportación', { voucher: 'B1600000125' }, 'voucher_type', 'blocks', 4],
      ['comprobante mal escrito', { voucher: 'B010000125' }, 'voucher_format', 'blocks', 4],
      ['comprobante sin normalizar', { voucher: 'b01-00000125' }, 'voucher_format', 'blocks', 4],
      ['e-NCF de antes de que existieran', { voucher: 'E310000000001', date: '2018-11-05', reportMonth: '2018-11' }, 'voucher_too_old', 'blocks', 4],
      ['comprobante de compras a una sociedad', { voucher: 'B1100000001' }, 'party_must_be_person', 'blocks', 1],
      ['gastos menores con otro RNC', { voucher: 'B1300000001', vatMinor: 0 }, 'party_must_be_self', 'blocks', 1],
      ['gastos menores con ITBIS', { voucher: 'B1300000001', supplier: TAXPAYER }, 'vat_not_allowed', 'blocks', 11],
      ['pago al exterior antes de que existiera', { voucher: 'B1700000001', supplier: TAXPAYER, vatMinor: 0, date: '2019-03-31', paidOn: null }, 'voucher_too_old', 'blocks', 6],
      ['pago al exterior con selectivo', { voucher: 'B1700000001', supplier: TAXPAYER, vatMinor: 0, selectiveMinor: 100 }, 'amount_not_allowed', 'blocks', 20],
      ['nota de crédito sin el que corrige', { voucher: 'B0400000001' }, 'modifies_missing', 'blocks', 5],
      ['nota en papel sobre un e-NCF', { voucher: 'B0400000001', modifies: 'E310000000001' }, 'modifies_type', 'blocks', 5],
      ['nota sobre un comprobante ilegible', { voucher: 'B0400000001', modifies: 'B01' }, 'modifies_format', 'blocks', 5],
      ['factura que dice corregir a otra', { modifies: 'B0100000001' }, 'modifies_unexpected', 'blocks', 5],
      ['fecha imposible', { date: '2026-02-30' }, 'date_invalid', 'blocks', 6],
      ['fecha futura', { date: '2026-12-11', paidOn: null }, 'date_future', 'blocks', 6],
      ['comprobante de un mes posterior', { date: '2026-12-01', paidOn: null }, 'month_mismatch', 'blocks', 6],
      ['de un mes anterior, sin pagar', { date: '2026-10-05', paidOn: null }, 'late_document', 'warns', 6],
      ['de un mes anterior, pagado y sin retención', { date: '2026-10-05' }, 'late_document', 'blocks', 6],
      ['pagado antes de la factura', { paidOn: '2026-11-04' }, 'paid_before_document', 'blocks', 7],
      ['sin montos', { goodsMinor: 0, vatMinor: 0 }, 'amount_missing', 'blocks', 10],
      ['monto negativo', { goodsMinor: -1, vatMinor: 0 }, 'amount_invalid', 'blocks', 9],
      ['monto que no cabe', { goodsMinor: 100_000_000_000 }, 'amount_too_long', 'blocks', 9],
      ['ITBIS por encima del 18 %', { vatMinor: 180_056 }, 'vat_rate_exceeded', 'blocks', 11],
      ['ITBIS mayor que el monto', { vatMinor: 1_000_001 }, 'vat_over_amount', 'blocks', 11],
      ['al costo más que lo facturado', { vatToCostMinor: 180_001 }, 'vat_part_exceeds', 'blocks', 14],
      ['proporcionalidad de más', { vatProportionalMinor: 180_001 }, 'vat_part_exceeds', 'blocks', 13],
      ['retenido de más', { vatWithheldMinor: 180_001 }, 'vat_part_exceeds', 'blocks', 12],
      ['retención sin fecha de pago', { vatWithheldMinor: 54_000, paidOn: null }, 'payment_date_missing', 'blocks', 7],
      ['propina por encima del 10 %', { tipMinor: 100_001 }, 'tip_exceeds', 'blocks', 22],
      ['sin tipo de gasto', { expenseType: null }, 'expense_type_missing', 'blocks', 3],
      ['tipo de gasto 12', { expenseType: 12 }, 'expense_type_invalid', 'blocks', 3],
      ['sin forma de pago', { paymentMethod: null }, 'payment_method_missing', 'blocks', 23],
      ['forma de pago 8', { paymentMethod: 8 }, 'payment_method_invalid', 'blocks', 23],
      ['ganado sin comprobante de compras', { expenseType: 2, isrType: 9, isrWithheldMinor: 10_000 }, 'cattle_rule', 'blocks', 17],
    ]);
  });

  describe('sobre honorarios de una persona física', () => {
    check(fees, [
      ['pagados sin retener ISR', { isrType: null, isrWithheldMinor: 0 }, 'isr_type_missing', 'blocks', 17],
      ['sin pagar: se recuerda', { paidOn: null, vatWithheldMinor: 0, isrType: null, isrWithheldMinor: 0, paymentMethod: 4 }, 'isr_type_missing', 'warns', 17],
      ['monto sin tipo', { isrType: null }, 'isr_type_missing', 'blocks', 17],
      ['tipo sin monto', { isrWithheldMinor: 0 }, 'isr_amount_missing', 'blocks', 18],
      ['tipo 10', { isrType: 10 }, 'isr_type_invalid', 'blocks', 17],
      ['más del 15 %', { isrWithheldMinor: 300_001 }, 'isr_exceeds_rate', 'blocks', 18],
      ['técnicos al 3 %: más', { isrType: 4, isrWithheldMinor: 60_001 }, 'isr_exceeds_rate', 'blocks', 18],
      ['medio centavo hacia arriba', { servicesMinor: 2_000_010, isrWithheldMinor: 300_002 }, 'isr_rounding', 'warns', 18],
      ['pagado en otro mes', { paidOn: '2026-12-02', date: '2026-10-18' }, 'paid_month_mismatch', 'blocks', 7],
    ]);
  });

  it.each<[string, Partial<PurchaseRow>]>([
    ['ITBIS con 55 centavos de margen', { vatMinor: 180_055 }],
    ['selectivo en la base del ITBIS', { selectiveMinor: 100_000, vatMinor: 198_000 }],
    ['seguros de un mes anterior', { expenseType: 11, date: '2026-10-05' }],
    ['nota electrónica sobre una factura en papel', { voucher: 'E340000000001', modifies: 'B0100000001' }],
    ['nota sobre una serie de antes de mayo de 2018', { voucher: 'B0400000001', modifies: 'A010010010100000001' }],
    ['gastos menores con el RNC propio', { voucher: 'B1300000001', supplier: TAXPAYER, vatMinor: 0 }],
    ['ganado bien puesto', { voucher: 'B1100000001', supplier: PERSON, expenseType: 2, isrType: 9, isrWithheldMinor: 10_000, vatWithheldMinor: 180_000 }],
    ['medio centavo hacia abajo', { ...fees, id: 'p1', servicesMinor: 2_000_010, isrWithheldMinor: 300_001 }],
  ])('pasa: %s', (_name, change) => {
    expect(run([{ ...goods, ...change }]).problems).toEqual([]);
  });

  it('la tasa del ISR la decide el mes del archivo', () => {
    const june = { ...fees, date: '2026-06-18', paidOn: '2026-06-20', reportMonth: '2026-06' };
    expect(run([{ ...june, isrWithheldMinor: 200_000 }], { period: '2026-06' }).problems).toEqual([]);
    expect(run([june], { period: '2026-06' }).problems.map((p) => p.code)).toEqual(['isr_exceeds_rate']);
  });

  it('una persona física que paga honorarios no tiene que retener', () => {
    const row = { ...fees, vatWithheldMinor: 0, isrType: null, isrWithheldMinor: 0 };
    expect(run([row], { taxpayer: { kind: 'cedula', value: '99900000029' } }).problems).toEqual([]);
  });

  it('no repite emisor y número, y dice cuál fue el primero', () => {
    const file = run([goods, { ...goods, id: 'p9' }]);
    expect(file.text).toBeNull();
    expect(file.problems).toEqual([{ code: 'voucher_repeated', severity: 'blocks', row: 2, id: 'p9', column: 4, data: { value: 'B0100000125', firstId: 'p1' } }]);
    expect(run([goods, { ...goods, id: 'p9', supplier: { kind: 'rnc', value: '999000022' } }]).problems).toEqual([]);
  });
});

describe('606: encabezado', () => {
  it.each<[string, Partial<FilingRequest<PurchaseRow>>, FilingProblemCode, Severity]>([
    ['sin RNC propio', { taxpayer: null }, 'taxpayer_missing', 'blocks'],
    ['RNC propio corto', { taxpayer: { kind: 'rnc', value: '9990' } }, 'taxpayer_format', 'blocks'],
    ['RNC propio con dígito malo', { taxpayer: { kind: 'rnc', value: '999000005' } }, 'taxpayer_digit', 'warns'],
    ['mes imposible', { period: '2026-13' }, 'period_invalid', 'blocks'],
    ['mes futuro', { period: '2027-01' }, 'period_invalid', 'blocks'],
    ['antes de mayo de 2018', { period: '2018-04' }, 'period_invalid', 'blocks'],
    ['mes en curso', { today: '2026-11-30' }, 'period_open', 'warns'],
    ['mes vacío: se marca en la web', { rows: [] }, 'empty', 'blocks'],
  ])('%s', (_name, change, code, severity) => {
    const file = run([goods], change);
    expect(file.problems.filter((p) => p.code === code)).toMatchObject([{ code, severity, row: 0, id: null }]);
  });

  it('más filas que la plantilla: avisa y escribe', () => {
    const rows = Array.from({ length: 10_001 }, (_, i) => ({ ...goods, id: `p${i}`, voucher: `B01${String(i + 1).padStart(8, '0')}` }));
    const file = run(rows);
    expect(file.problems.map((p) => p.code)).toEqual(['too_many_rows']);
    expect(file.text?.split('\r\n')).toHaveLength(10_002);
  });
});

describe('606: la suma del archivo es la de lo que entró', () => {
  // Generador fijo: mismas filas en cada corrida.
  const random = (seed: number) => () => (seed = (seed * 48_271) % 2_147_483_647) / 2_147_483_647;
  it.each([1, 7, 42, 2026])('semilla %i', (seed) => {
    const next = random(seed);
    const int = (max: number) => Math.floor(next() * max);
    const rows = Array.from({ length: 200 }, (_, i): PurchaseRow => {
      const base = 1 + int(90_000_000);
      const services = int(3) === 0 ? 0 : int(base);
      const vat = Math.floor((base * 18) / 100);
      const credit = int(4) === 0;
      return {
        ...goods,
        id: `r${i}`,
        voucher: credit ? `B04${String(i + 1).padStart(8, '0')}` : `B01${String(i + 1).padStart(8, '0')}`,
        modifies: credit ? 'B0100000001' : null,
        servicesMinor: services,
        goodsMinor: base - services,
        vatMinor: vat,
        vatToCostMinor: int(vat + 1),
        tipMinor: int(Math.floor(base / 10) + 1),
        selectiveMinor: int(1000),
        otherTaxesMinor: int(1000),
      };
    });
    const { text, totals, problems } = run(rows);
    expect(problems).toEqual([]);
    const cents = (s: string) => (s === '' ? 0 : Number(s.replace('.', '')));
    const lines = text!.split('\r\n').slice(1).map((l) => l.split('|'));
    const column = (n: number) => lines.reduce((sum, l) => sum + (l[3]!.startsWith('B04') ? -1 : 1) * cents(l[n - 1]!), 0);
    expect([8, 9, 10, 11, 14, 15, 20, 21, 22].map(column)).toEqual([
      totals.servicesMinor,
      totals.goodsMinor,
      totals.totalMinor,
      totals.vatMinor,
      totals.vatToCostMinor,
      totals.vatCreditMinor,
      totals.selectiveMinor,
      totals.otherTaxesMinor,
      totals.tipMinor,
    ]);
    for (const l of lines) {
      expect(cents(l[9]!)).toBe(cents(l[7]!) + cents(l[8]!));
      expect(cents(l[14]!)).toBe(cents(l[10]!) - cents(l[13]!));
    }
  });
});

describe('lo que propone la retención lo acepta el 606', () => {
  it('nunca pasa del tope de la herramienta, que redondea con Math.Round de .NET', () => {
    // Math.Round(x, 2): multiplica por cien, redondea al par y divide, todo en coma flotante.
    const dotnet = (x: number) => {
      const scaled = x * 100;
      const floor = Math.floor(scaled);
      const rest = scaled - floor;
      return (rest > 0.5 || (rest === 0.5 && floor % 2 === 1) ? floor + 1 : floor) / 100;
    };
    for (const rateBp of [100, 200, 300, 500, 1000, 1500]) {
      for (let base = 1; base < 4_000_000; base += 137) {
        const cap = dotnet((base / 100) * (rateBp / 10_000));
        const kept = applyRateHalfDown(base, rateBp);
        if (kept / 100 > cap) expect.fail(`${base} al ${rateBp}: ${kept} pasa de ${cap}`);
        if (Math.abs(kept - (base * rateBp) / 10_000) > 0.5) expect.fail(`${base} al ${rateBp}: ${kept} no es el centavo más cercano`);
      }
    }
  });

  it('ninguna base entre 100.00 y 120.00 da un aviso', () => {
    for (let servicesMinor = 10_000; servicesMinor <= 12_000; servicesMinor += 1) {
      const vatMinor = Math.round(servicesMinor * 0.18);
      const { isr, vat } = withholdingFor({
        payer: { person: 'company', regime: 'ordinary' },
        payee: { person: 'natural', regime: 'ordinary' },
        concept: 'professional',
        date: '2026-11-20',
        baseMinor: servicesMinor,
        vatMinor,
      });
      const row = { ...fees, servicesMinor, vatMinor, isrType: Number(isr.code606), isrWithheldMinor: isr.amountMinor, vatWithheldMinor: vat.amountMinor };
      expect(run([row]).problems).toEqual([]);
    }
  });
});
