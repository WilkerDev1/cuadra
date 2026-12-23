import { describe, expect, it } from 'vitest';
import { addDays } from '../../dates';
import { applyRate, mulDiv } from './rounding';
import { inForce, lateCharges, legalTip, LIMITS, limitOn, RATES, rateOn, transferTax, type RateKey, type TransferKind } from './rates';

describe('redondeo', () => {
  it.each([
    [100, 1, 2, 50],
    [1, 1, 2, 1], // la mitad sube
    [3, 1, 2, 2],
    [-1, 1, 2, -1], // y en negativos, hacia afuera
    [-1, 1, 3, 0],
    [333, 1800, 10_000, 60], // 59.94
    [25, 1800, 10_000, 5], // 4.5
    [90_071_992_547_409, 1, 1, 90_071_992_547_409],
  ])('%i × %i ÷ %i = %i', (a, num, den, out) => {
    expect(mulDiv(a, num, den)).toBe(out);
  });
  it('no devuelve -0', () => {
    expect(Object.is(applyRate(-1, 1), 0)).toBe(true);
  });
  it.each([
    [1.5, 1, 1],
    [1, -1, 1],
    [1, 1, 0],
    [Number.MAX_SAFE_INTEGER, 10, 1],
  ])('rechaza %d × %d ÷ %d', (a, num, den) => {
    expect(() => mulDiv(a, num, den)).toThrow(RangeError);
  });
});

describe('tablas con fecha', () => {
  const tables = Object.entries({ ...RATES, ...LIMITS });

  it.each(tables)('%s: tramos en orden, sin pisarse ni dejar huecos, con fuente', (_key, rows) => {
    expect(rows.length).toBeGreaterThan(0);
    rows.forEach((row, i) => {
      expect(row.source.length).toBeGreaterThan(5);
      expect(Number.isSafeInteger(row.value)).toBe(true);
      if (row.to !== null) expect(row.to >= row.from).toBe(true);
      const next = rows[i + 1];
      if (next) expect(row.to === null ? null : addDays(row.to, 1)).toBe(next.from);
      else expect(row.to).toBeNull();
    });
  });

  it.each<[RateKey, string, number]>([
    ['itbis_general', '2026-12-23', 1800],
    ['itbis_reduced', '2026-12-23', 1600],
    ['itbis_zero', '2026-12-23', 0],
    // Ley 30-26: el corte es el 1 de julio de 2026.
    ['isr_fees', '2026-06-30', 1000],
    ['isr_fees', '2026-07-01', 1500],
    ['isr_rent', '2026-06-30', 1000],
    ['isr_rent', '2026-07-01', 1500],
    ['isr_technical', '2026-06-30', 200],
    ['isr_technical', '2026-07-01', 300],
    ['isr_other', '2026-06-30', 1000],
    ['isr_other', '2026-07-01', 1500],
    ['isr_state', '2026-06-30', 500],
    ['isr_state', '2026-07-01', 500],
    ['isr_abroad_royalties', '2026-06-30', 2700],
    ['isr_abroad_royalties', '2026-07-01', 1500],
    ['isr_abroad_digital', '2026-07-01', 1500],
    ['isr_abroad', '2026-07-01', 2700],
    // El impuesto a transferencias cambió dos días después.
    ['transfer_tax', '2026-07-02', 15],
    ['transfer_tax', '2026-07-03', 20],
    ['legal_tip', '2026-12-23', 1000],
    ['vat_withheld_30', '2026-12-23', 3000],
    ['vat_withheld_100', '2026-12-23', 10_000],
    ['vat_withheld_cards', '2026-12-23', 200],
  ])('%s el %s: %i puntos básicos', (key, date, bp) => {
    expect(rateOn(key, date)?.value).toBe(bp);
  });

  it('antes del primer tramo no inventa', () => {
    expect(rateOn('isr_fees', '2010-01-01')).toBeNull();
  });
  it('lo que no está confirmado lo dice', () => {
    expect(rateOn('late_interest', '2026-12-31')?.confirmed).toBe(true);
    expect(rateOn('late_interest', '2027-01-01')?.confirmed).toBe(false);
    expect(limitOn('rst_income_cap', '2027-01-01')?.confirmed).toBe(false);
  });
  it('topes', () => {
    expect(limitOn('consumer_detail', '2018-06-30')?.value).toBe(5_000_000);
    expect(limitOn('consumer_detail', '2018-07-01')?.value).toBe(25_000_000);
    expect(limitOn('rst_income_cap', '2026-12-23')?.value).toBe(1_206_818_109);
    expect(limitOn('rst_purchases_cap', '2026-12-23')?.value).toBe(5_548_589_009);
  });
  it('inForce incluye el primer y el último día', () => {
    const row = { from: '2026-01-10', to: '2026-01-20' };
    expect(['2026-01-09', '2026-01-10', '2026-01-20', '2026-01-21'].map((d) => inForce(row, d))).toEqual([false, true, true, false]);
  });
});

describe('impuesto a cheques y transferencias', () => {
  it('RD$10,000 a un tercero: 15.00 el 2 de julio y 20.00 el 3', () => {
    expect(transferTax({ kind: 'third_party', amountMinor: 1_000_000, date: '2026-07-02' })).toMatchObject({ amountMinor: 1500, rateBp: 15, reason: 'taxed' });
    expect(transferTax({ kind: 'third_party', amountMinor: 1_000_000, date: '2026-07-03' })).toMatchObject({ amountMinor: 2000, rateBp: 20, reason: 'taxed', confirmed: true });
  });
  it('un cheque paga igual', () => {
    expect(transferTax({ kind: 'check', amountMinor: 1_000_000, date: '2026-12-01' }).amountMinor).toBe(2000);
  });
  it.each<TransferKind>(['own_accounts', 'cash_withdrawal', 'credit_card_purchase', 'social_security', 'pension_fund', 'state_taxes', 'central_bank'])('%s: exento, y dice por qué', (kind) => {
    expect(transferTax({ kind, amountMinor: 1_000_000, date: '2026-12-01' })).toMatchObject({ amountMinor: 0, reason: 'exempt', confirmed: true });
  });
  it('entre cuentas propias, antes de la ley nueva, no está escrito: se dice', () => {
    expect(transferTax({ kind: 'own_accounts', amountMinor: 1_000_000, date: '2026-07-02' })).toMatchObject({ amountMinor: 0, reason: 'exempt', confirmed: false });
  });
  it('sin regla para esa fecha', () => {
    expect(transferTax({ kind: 'third_party', amountMinor: 100, date: '1999-01-01' })).toMatchObject({ amountMinor: 0, reason: 'unknown', confirmed: false });
  });
});

describe('propina legal', () => {
  it('10 % sobre el consumo sin ITBIS; es dinero del personal y la base no está confirmada', () => {
    expect(legalTip(100_000, '2026-12-23')).toEqual({ amountMinor: 10_000, rateBp: 1000, owner: 'staff', inVatBase: false, source: expect.stringContaining('art. 228'), confirmed: false });
  });
});

describe('recargos por mora', () => {
  // [impuesto, vence, paga, meses, recargo, interés, confirmado]
  it.each<[number, string, string, number, number, number | null, boolean]>([
    [1_000_000, '2026-08-20', '2026-08-20', 0, 0, 0, true],
    [1_000_000, '2026-08-20', '2026-08-19', 0, 0, 0, true],
    [1_000_000, '2026-08-20', '2026-08-21', 1, 30_000, 11_000, true], // un día ya es una fracción
    [1_000_000, '2026-08-20', '2026-09-20', 1, 30_000, 11_000, true],
    [1_000_000, '2026-08-20', '2026-09-21', 2, 60_000, 22_000, true],
    // Con la regla anterior: 10 % el primer mes y 4 % cada uno de los demás.
    [1_000_000, '2026-02-20', '2026-03-10', 1, 100_000, 11_000, true],
    [1_000_000, '2026-02-20', '2026-05-10', 3, 180_000, 33_000, true],
    // Una deuda vieja sigue con la regla vieja aunque se pague después del cambio.
    [1_000_000, '2026-05-20', '2026-08-20', 3, 180_000, 33_000, true],
    // Junio queda entre las dos frases de la DGII: se calcula con la vieja y se dice.
    [1_000_000, '2026-06-22', '2026-08-20', 2, 140_000, 22_000, false],
    [1_000_000, '2026-07-10', '2026-07-11', 1, 30_000, 11_000, true],
    // El interés de 2027 no se ha publicado.
    [1_000_000, '2026-12-21', '2027-02-10', 2, 60_000, 22_000, false],
    // De años sin tasa averiguada no se inventa.
    [1_000_000, '2017-11-20', '2017-12-15', 1, 100_000, null, false],
  ])('%i vence %s y se paga %s: %i meses', (tax, due, paid, months, surcharge, interest, confirmed) => {
    expect(lateCharges(tax, due, paid)).toMatchObject({ months, surchargeMinor: surcharge, interestMinor: interest, confirmed });
  });
  it('el recargo nuevo no pasa del impuesto', () => {
    expect(lateCharges(1_000_000, '2026-07-10', '2030-07-10')).toMatchObject({ months: 48, surchargeMinor: 1_000_000 });
  });
  it('a la regla vieja no se le aplica el tope nuevo', () => {
    expect(lateCharges(1_000_000, '2023-01-20', '2026-01-20')).toMatchObject({ months: 36, surchargeMinor: 1_500_000 });
  });
  it('nunca baja al pasar el tiempo', () => {
    let last = -1;
    for (let i = 0, day = '2026-05-20'; i < 400; i += 7, day = addDays('2026-05-20', i)) {
      const { surchargeMinor } = lateCharges(123_457, '2026-05-20', day);
      expect(surchargeMinor).toBeGreaterThanOrEqual(last);
      last = surchargeMinor;
    }
  });
});
