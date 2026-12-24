import { describe, expect, it } from 'vitest';
import { addDays } from './dates';
import { isDomainError } from './errors';
import { MAX_MINOR, Money } from './money';
import { prng } from './services/ledger.fixture';
import { applyRate } from './fiscal/do/rounding';
import { DOMINICAN_TAX_SET } from './fiscal/tax-set';
import { computeTaxes, followsRates, inForce, readBreakdown, rescaleTaxes, resolveTaxes, shareTaxes, type TaxInput, type TaxRule, printedTaxes } from './tax-math';

const rule = (id: string, kind: TaxRule['kind'], rateBp: number, sortOrder: number, key: string | null = id): TaxRule => ({ id, key, kind, rateBp, appliesTo: 'both', sortOrder, active: true, from: null, to: null });
const RULES = new Map<string, TaxRule>(
  [
    rule('itbis_18', 'vat', 1800, 0),
    rule('itbis_16', 'vat', 1600, 1),
    rule('exento', 'vat', 0, 2),
    rule('otro_10', 'vat', 1000, 3),
    rule('ret_itbis_30', 'withholding', 3000, 4),
    rule('ret_itbis_100', 'withholding', 10_000, 5),
    rule('ret_isr_15', 'withholding', 1500, 6),
    rule('ret_isr_3', 'withholding', 300, 7),
  ].map((r) => [r.id, r]),
);
const ids = (...list: string[]): TaxInput[] => list.map((taxId) => ({ taxId }));
const line = (taxId: string, baseMinor: number, amountMinor: number) => ({ taxId, baseMinor, amountMinor });
const reasonOf = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    if (isDomainError(e)) return e.details?.reason ?? e.code;
    throw e;
  }
  return null;
};

describe('Money.mulDiv', () => {
  it('redondea la mitad hacia arriba y es exacto con montos enormes', () => {
    expect(Money.mulDiv(5, 1, 10)).toBe(1);
    expect(Money.mulDiv(4, 1, 10)).toBe(0);
    expect(Money.mulDiv(-5, 1, 10)).toBe(-1);
    expect(Money.mulDiv(MAX_MINOR, 1, 1)).toBe(MAX_MINOR);
    expect(() => Money.mulDiv(MAX_MINOR, 2, 1)).toThrow(RangeError);
    expect(Object.is(Money.mulDiv(-1, 1, 10), 0)).toBe(true);
  });
});

describe('cuentas conocidas', () => {
  it('118 con ITBIS incluido son 100 más 18', () => {
    expect(computeTaxes('total', 11_800, ids('itbis_18'), RULES)).toEqual({
      baseMinor: 10_000, vatMinor: 1_800, grossMinor: 11_800, withheldMinor: 0, totalMinor: 11_800, lines: [line('itbis_18', 10_000, 1_800)],
    });
    expect(computeTaxes('base', 10_000, ids('itbis_18'), RULES).grossMinor).toBe(11_800);
  });

  it('honorarios de 100 a una sociedad: se retiene 30 % del ITBIS', () => {
    const b = computeTaxes('gross', 11_800, ids('itbis_18', 'ret_itbis_30'), RULES);
    expect(b).toMatchObject({ withheldMinor: 540, totalMinor: 11_260 });
    // Desde lo que llegó al banco sale la misma factura.
    expect(computeTaxes('total', 11_260, ids('itbis_18', 'ret_itbis_30'), RULES)).toEqual(b);
  });

  it('a una persona física: todo el ITBIS y 15 % de ISR', () => {
    const b = computeTaxes('gross', 11_800, ids('itbis_18', 'ret_itbis_100', 'ret_isr_15'), RULES);
    expect(b.totalMinor).toBe(8_500);
    expect(b.lines).toEqual([line('itbis_18', 10_000, 1_800), line('ret_itbis_100', 1_800, 1_800), line('ret_isr_15', 10_000, 1_500)]);
    expect(computeTaxes('total', 8_500, ids('itbis_18', 'ret_itbis_100', 'ret_isr_15'), RULES)).toEqual(b);
  });

  it('parte exenta: el resto lleva el 18 %', () => {
    // Factura del súper: 300 exentos y 1,180 con ITBIS.
    const b = computeTaxes('total', 148_000, [{ taxId: 'exento', baseMinor: 30_000 }, { taxId: 'itbis_18' }], RULES);
    expect(b.lines).toEqual([line('itbis_18', 100_000, 18_000), line('exento', 30_000, 0)]);
    expect(b.baseMinor).toBe(130_000);
  });

  it('el recibo manda aunque no sea el 18 % exacto', () => {
    const b = computeTaxes('total', 10_000, [{ taxId: 'itbis_18', amountMinor: 1_500 }], RULES);
    expect(b.lines).toEqual([line('itbis_18', 8_500, 1_500)]);
    expect(followsRates(10_000, b.lines, RULES)).toBe(false);
  });

  it('dos impuestos sobre la misma base', () => {
    const b = computeTaxes('base', 10_000, ids('itbis_18', 'otro_10'), RULES);
    expect(b.grossMinor).toBe(12_800);
    expect(computeTaxes('gross', 12_800, ids('itbis_18', 'otro_10'), RULES).lines).toEqual(b.lines);
  });
});

describe('lo que no cabe', () => {
  it.each([
    ['más impuesto que monto', () => computeTaxes('total', 1_000, [{ taxId: 'itbis_18', amountMinor: 1_001 }], RULES), 'over_amount'],
    ['más base que monto', () => computeTaxes('total', 1_000, [{ taxId: 'exento', baseMinor: 1_001 }], RULES), 'over_amount'],
    ['retener ITBIS sin ITBIS', () => computeTaxes('total', 1_000, ids('ret_itbis_30'), RULES), 'needs_vat'],
    ['el mismo dos veces', () => computeTaxes('total', 1_000, ids('itbis_18', 'itbis_18'), RULES), 'repeated'],
    ['un monto negativo', () => computeTaxes('total', 1_000, [{ taxId: 'itbis_18', amountMinor: -1 }], RULES), 'invalid_amount'],
    ['un impuesto que no existe', () => computeTaxes('total', 1_000, ids('nada'), RULES), 'not_found'],
  ] as const)('%s', (_name, fn, reason) => expect(reasonOf(fn)).toBe(reason));

  it('el sentido y la fecha', () => {
    const rules = new Map(RULES);
    rules.set('itbis_16', { ...RULES.get('itbis_16')!, to: '2026-06-30' });
    rules.set('ret_isr_3', { ...RULES.get('ret_isr_3')!, appliesTo: 'in' });
    const base = { amountMinor: 1_000, direction: 'out' as const, date: '2026-07-01' };
    expect(reasonOf(() => resolveTaxes({ ...base, taxes: ids('itbis_16') }, rules))).toBe('inactive');
    expect(resolveTaxes({ ...base, date: '2026-06-30', taxes: ids('itbis_16') }, rules)).toHaveLength(1);
    expect(resolveTaxes({ ...base, taxes: ids('itbis_16'), keep: new Set(['itbis_16']) }, rules)).toHaveLength(1);
    expect(reasonOf(() => resolveTaxes({ ...base, taxes: ids('ret_isr_3') }, rules))).toBe('direction');
    expect(resolveTaxes({ ...base, direction: 'in', taxes: ids('ret_isr_3') }, rules)).toHaveLength(1);
    expect(resolveTaxes({ ...base, taxes: [] }, rules)).toEqual([]);
  });
});

describe('el ITBIS como lo trae la factura', () => {
  const rules = new Map([['v', { kind: 'vat' as const, key: 'itbis_18', rateBp: 1800 }], ['w', { kind: 'withholding' as const, key: 'ret_itbis_100', rateBp: 10_000 }], ['i', { kind: 'withholding' as const, key: 'ret_isr_10', rateBp: 1000 }]]);
  it('se guarda el escrito, con la base que le toca, y con 0 la línea se quita', () => {
    expect(printedTaxes(128_000, [{ taxId: 'v', baseMinor: 108_475, amountMinor: 19_525 }], new Map([['v', 18_000]]), rules)).toEqual([{ taxId: 'v', baseMinor: 100_000, amountMinor: 18_000 }]);
    expect(printedTaxes(128_000, [{ taxId: 'v', baseMinor: 108_475, amountMinor: 19_525 }], new Map([['v', 0]]), rules)).toEqual([]);
  });
  it('con el ITBIS en 0 se va también lo que se retenía de él, y lo de la renta se queda', () => {
    const lines = [{ taxId: 'v', baseMinor: 100_000, amountMinor: 18_000 }, { taxId: 'w', baseMinor: 18_000, amountMinor: 18_000 }, { taxId: 'i', baseMinor: 100_000, amountMinor: 10_000 }];
    expect(printedTaxes(90_000, lines, new Map([['v', 0]]), rules)).toEqual([{ taxId: 'i', baseMinor: 100_000, amountMinor: 10_000 }]);
    expect(printedTaxes(90_000, lines.slice(0, 2), new Map([['v', 0]]), rules)).toEqual([]);
  });
  it('lo que se retuvo solo de una parte, o con un monto escrito a mano, no cambia', () => {
    const vat = { taxId: 'v', baseMinor: 100_000, amountMinor: 18_000 };
    // 1,000 + 180 de ITBIS, y el 10 % solo de 500.
    const part = { taxId: 'i', baseMinor: 50_000, amountMinor: 5_000 };
    expect(printedTaxes(113_000, [vat, part], new Map([['v', 17_999]]), rules)).toEqual([{ taxId: 'v', baseMinor: 99_994, amountMinor: 17_999 }, part]);
    // Con todo de base pero 99.50 retenidos: se mueve la base, no lo retenido.
    expect(printedTaxes(108_050, [vat, { taxId: 'i', baseMinor: 100_000, amountMinor: 9_950 }], new Map([['v', 17_000]]), rules)).toEqual([
      { taxId: 'v', baseMinor: 94_444, amountMinor: 17_000 }, { taxId: 'i', baseMinor: 101_000, amountMinor: 9_950 },
    ]);
    // De un ITBIS retenido en parte queda esa parte, si cabe en el nuevo.
    const half = { taxId: 'w', baseMinor: 9_000, amountMinor: 9_000 };
    expect(printedTaxes(109_000, [vat, half], new Map([['v', 17_000]]), rules)[1]).toEqual(half);
    expect(printedTaxes(109_000, [vat, half], new Map([['v', 5_000]]), rules)[1]).toEqual({ taxId: 'w', baseMinor: 5_000, amountMinor: 5_000 });
  });
  it('escribir el mismo ITBIS no mueve nada de lo que ya estaba', () => {
    const set = new Map([['v', { ...RULES.get('itbis_18')!, id: 'v' }], ['w', { ...RULES.get('ret_itbis_30')!, id: 'w' }], ['i', { ...RULES.get('ret_isr_15')!, id: 'i' }]]);
    let checked = 0;
    // Se parte del bruto: hay totales a los que ninguna tasa llega justo.
    for (let gross = 97; gross < 400_000; gross = Math.round(gross * 1.09) + 1) {
      for (const inputs of [[{ taxId: 'v' }], [{ taxId: 'v' }, { taxId: 'w' }], [{ taxId: 'v' }, { taxId: 'i' }], [{ taxId: 'v' }, { taxId: 'w' }, { taxId: 'i' }], [{ taxId: 'v' }, { taxId: 'i', baseMinor: Math.floor(gross / 3) }]] as TaxInput[][]) {
        const { lines, totalMinor: amount } = computeTaxes('gross', gross, inputs, set);
        const vat = lines.find((l) => l.taxId === 'v')!.amountMinor;
        const again = computeTaxes('total', amount, printedTaxes(amount, lines, new Map([['v', vat]]), set), set).lines;
        const money = (list: typeof lines) => Object.fromEntries(list.filter((l) => l.amountMinor > 0).map((l) => [l.taxId, l.amountMinor]));
        expect(money(again), `${amount} ${JSON.stringify(inputs)}`).toEqual(money(lines));
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(400);
  });
  it('un ITBIS que redondeó hacia arriba se puede guardar: su base cabe en lo pagado', () => {
    const vat18 = new Map([['v', { ...RULES.get('itbis_18')!, id: 'v' }]]);
    const saved = (amount: number, vat: number) => computeTaxes('total', amount, printedTaxes(amount, [], new Map([['v', vat]]), vat18), vat18).lines;
    expect(saved(118_004, 18_001)).toEqual([{ taxId: 'v', baseMinor: 100_003, amountMinor: 18_001 }]);
    for (let net = 1; net < 1_200; net += 1) {
      const vat = applyRate(net, 1800);
      if (vat > 0) for (const tip of [0, 7]) expect(saved(net + vat + tip, vat)).toMatchObject([{ amountMinor: vat }]);
    }
    // Tres líneas redondeadas por separado: 0.02 más que la tasa sobre el total.
    expect(saved(118_002, 18_002)).toEqual([{ taxId: 'v', baseMinor: 100_000, amountMinor: 18_002 }]);
    // Más ITBIS del que cabe no se disimula, tampoco en un recibo pequeño.
    expect(reasonOf(() => saved(100_000, 18_000))).toBe('over_amount');
    expect(reasonOf(() => saved(500, 150))).toBe('over_amount');
  });
  it('lo pagado no cambia: lo retenido se calcula sobre el ITBIS escrito y sobre lo que queda sin él', () => {
    // 1,000 + 180 de ITBIS, con todo el ITBIS y el 10 % de ISR retenidos: se pagan 900.
    const lines = [{ taxId: 'v', baseMinor: 88_889, amountMinor: 16_000 }, { taxId: 'w', baseMinor: 16_000, amountMinor: 16_000 }, { taxId: 'i', baseMinor: 100_000, amountMinor: 10_000 }];
    expect(printedTaxes(90_000, lines, new Map([['v', 18_000]]), rules)).toEqual([
      { taxId: 'v', baseMinor: 100_000, amountMinor: 18_000 }, { taxId: 'w', baseMinor: 18_000, amountMinor: 18_000 }, { taxId: 'i', baseMinor: 100_000, amountMinor: 10_000 },
    ]);
  });
});

describe('juego dominicano', () => {
  it('en cada fecha vale una sola tasa de cada retención que cambió, y ocupan el mismo sitio', () => {
    for (const [date, keys] of [
      ['2026-06-30', ['ret_isr_10', 'ret_isr_2', 'ret_isr_27', 'ret_isr_5']],
      ['2026-07-01', ['ret_isr_15', 'ret_isr_3', 'ret_isr_27', 'ret_isr_5']],
    ] as const) {
      expect(DOMINICAN_TAX_SET.filter((t) => t.key.startsWith('ret_isr') && inForce({ ...t, active: true }, date)).map((t) => t.key)).toEqual(keys);
    }
    for (const t of DOMINICAN_TAX_SET) {
      if (t.to === null) continue;
      expect(DOMINICAN_TAX_SET.filter((x) => x.slot === t.slot && x.kind === t.kind && x.from === addDays(t.to!, 1))).toHaveLength(1);
    }
    expect(new Set(DOMINICAN_TAX_SET.map((t) => t.key)).size).toBe(DOMINICAN_TAX_SET.length);
  });
});

describe('propiedades', () => {
  const SETS = [
    ['itbis_18'], ['itbis_16'], ['exento'], ['itbis_18', 'otro_10'], ['itbis_18', 'ret_itbis_30'], ['itbis_18', 'ret_itbis_100', 'ret_isr_15'],
    ['ret_isr_15'], ['ret_isr_3'], ['itbis_16', 'ret_itbis_30', 'ret_isr_3'], ['itbis_18', 'itbis_16', 'ret_isr_15', 'ret_isr_3'],
  ];

  it('las tres cifras cuadran siempre y volver desde el total da el mismo total', () => {
    const r = prng(20_261);
    for (let i = 0; i < 4_000; i += 1) {
      const set = ids(...SETS[i % SETS.length]!);
      const amount = Math.floor(r() * 10 ** (1 + (i % 12)));
      for (const anchor of ['total', 'gross', 'base'] as const) {
        const b = computeTaxes(anchor, amount, set, RULES);
        expect(b[`${anchor}Minor`]).toBe(amount);
        expect(b.baseMinor + b.vatMinor).toBe(b.grossMinor);
        expect(b.grossMinor - b.withheldMinor).toBe(b.totalMinor);
        expect(Math.min(...b.lines.flatMap((l) => [l.baseMinor, l.amountMinor]))).toBeGreaterThanOrEqual(0);
        // Lo guardado se lee igual.
        expect(readBreakdown(b.totalMinor, b.lines, RULES)).toEqual(b);
        expect(followsRates(b.totalMinor, b.lines, RULES)).toBe(true);
        // Reenviar las líneas tal cual no mueve ni un centavo.
        expect(computeTaxes('total', b.totalMinor, b.lines, RULES).lines).toEqual(b.lines);
      }
    }
  });

  it('cada impuesto se aparta de su tasa menos de un centavo por impuesto', () => {
    const r = prng(77);
    for (let i = 0; i < 2_000; i += 1) {
      const set = ids(...SETS[i % SETS.length]!);
      const b = computeTaxes('gross', Math.floor(r() * 1e9), set, RULES);
      for (const l of b.lines) {
        const exact = (l.baseMinor * RULES.get(l.taxId)!.rateBp) / 10_000;
        expect(Math.abs(l.amountMinor - exact)).toBeLessThan(set.length + 0.01);
      }
    }
  });

  it('desde la base con un solo impuesto, ida y vuelta exactas', () => {
    for (let base = 0; base < 3_000; base += 1) {
      const b = computeTaxes('base', base, ids('itbis_18'), RULES);
      expect(computeTaxes('gross', b.grossMinor, ids('itbis_18'), RULES)).toEqual(b);
    }
  });

  it('todos los totales tienen su bruto, también con montos enormes', () => {
    const set = ids('itbis_18', 'ret_itbis_30', 'ret_isr_15');
    for (let total = 0; total < 1_500; total += 1) expect(computeTaxes('total', total, set, RULES).totalMinor).toBe(total);
    const huge = 5_000_000_000_000_001;
    expect(computeTaxes('total', huge, set, RULES).totalMinor).toBe(huge);
  });

  it('al cambiar el monto se recalcula lo que seguía la tasa y se respeta lo escrito a mano', () => {
    const auto = computeTaxes('total', 11_800, ids('itbis_18'), RULES).lines;
    expect(rescaleTaxes(11_800, 23_600, auto, RULES)).toEqual([line('itbis_18', 20_000, 3_600)]);
    const manual = computeTaxes('total', 10_000, [{ taxId: 'itbis_18', amountMinor: 1_000 }], RULES).lines;
    expect(rescaleTaxes(10_000, 20_000, manual, RULES)).toEqual([line('itbis_18', 19_000, 1_000)]);
    // Lo gravado y lo exento que llenaban el recibo lo siguen llenando, en la misma proporción.
    const mixed = computeTaxes('total', 148_000, [{ taxId: 'exento', baseMinor: 30_000 }, { taxId: 'itbis_18', baseMinor: 100_000 }], RULES).lines;
    expect(rescaleTaxes(148_000, 150_000, mixed, RULES)).toEqual([line('exento', 30_405, 0), line('itbis_18', 101_352, 18_243)]);
    expect(reasonOf(() => rescaleTaxes(10_000, 500, manual, RULES))).toBe('over_amount');
  });
});

describe('un recibo en partes', () => {
  it('cada parte hace su cuenta y el último centavo cuadra en la última', () => {
    // 100.00 con ITBIS dentro: 84.75 + 15.25. En cinco partes de 20.00, cada una lleva 3.05: suma justa.
    expect(shareTaxes([line('itbis_18', 8475, 1525)], [2000, 2000, 2000, 2000, 2000], RULES).map(([l]) => l!.amountMinor)).toEqual([305, 305, 305, 305, 305]);
    // En tres: 5.08 + 5.08 + 5.09.
    expect(shareTaxes([line('itbis_18', 8475, 1525)], [3333, 3333, 3334], RULES)).toEqual([[line('itbis_18', 2825, 508)], [line('itbis_18', 2825, 508)], [line('itbis_18', 2825, 509)]]);
    expect(shareTaxes([line('itbis_18', 8475, 1525)], [10_000], RULES)).toEqual([[line('itbis_18', 8475, 1525)]]);
  });

  it('lo escrito a mano y lo que solo grava un trozo se reparten en proporción', () => {
    expect(shareTaxes([line('itbis_18', 10_000, 1700)], [5850, 5850], RULES)).toEqual([[line('itbis_18', 5000, 850)], [line('itbis_18', 5000, 850)]]);
    // De 1,000.00 solo 300.00 llevan ITBIS (54.00).
    expect(shareTaxes([line('itbis_18', 30_000, 5400)], [40_000, 60_000], RULES)).toEqual([[line('itbis_18', 12_000, 2160)], [line('itbis_18', 18_000, 3240)]]);
  });

  it('propiedad: con cualquier juego y cualquier reparto, las partes suman el recibo y cada una cuadra con su monto', () => {
    const next = prng(97);
    const sets = [ids('itbis_18'), ids('itbis_16'), ids('exento'), ids('itbis_18', 'otro_10'), ids('itbis_18', 'ret_itbis_30'), ids('itbis_18', 'ret_itbis_100', 'ret_isr_15'), ids('ret_isr_3')];
    let byHand = 0;
    for (let k = 0; k < 3000; k += 1) {
      const n = [1, 2, 5, 9][k % 4]!;
      // Partes de verdad y partes de céntimos, que es donde el redondeo no cabe.
      const amounts = Array.from({ length: n }, () => 1 + Math.floor(next() * (next() < 0.4 ? 12 : 90_000)));
      const total = amounts.reduce((a, b) => a + b, 0);
      const set = sets[k % sets.length]!;
      let lines = computeTaxes('total', total, set, RULES).lines;
      if (next() < 0.3 && lines[0]!.amountMinor > 2) {
        const off = 1 + Math.floor(next() * 2);
        lines = computeTaxes('total', total, [{ taxId: set[0]!.taxId, amountMinor: lines[0]!.amountMinor - off }, ...set.slice(1)], RULES).lines;
        byHand += 1;
      }
      const shares = shareTaxes(lines, amounts, RULES);
      for (const l of lines) {
        const mine = shares.flatMap((s) => s.filter((x) => x.taxId === l.taxId));
        expect(mine.reduce((s, x) => s + x.baseMinor, 0)).toBe(l.baseMinor);
        expect(mine.reduce((s, x) => s + x.amountMinor, 0)).toBe(l.amountMinor);
      }
      shares.forEach((s, i) => {
        const b = readBreakdown(amounts[i]!, s, RULES);
        expect(b.baseMinor).toBeGreaterThanOrEqual(0);
        expect(b.baseMinor + b.vatMinor - b.withheldMinor).toBe(amounts[i]);
        for (const l of s) expect(Math.min(l.baseMinor, l.amountMinor)).toBeGreaterThanOrEqual(0);
      });
    }
    expect(byHand).toBeGreaterThan(300);
  });
});

describe('al cambiar el total', () => {
  const run = (lines: ReturnType<typeof line>[], from: number, to: number) => rescaleTaxes(from, to, lines, RULES).map((x) => [x.taxId, x.baseMinor, x.amountMinor]);

  it('base más ITBIS suma siempre el total, sin perder un centavo', () => {
    for (const to of [0, 1, 7, 99, 118, 119, 12_345, 1_000_001, MAX_MINOR]) {
      const [[, base, tax]] = run([line('itbis_18', 100_000, 18_000)], 118_000, to) as [[string, number, number]];
      expect(base + tax, String(to)).toBe(to);
      expect(Math.abs(tax - Math.round(base * 0.18)), String(to)).toBeLessThanOrEqual(1);
    }
    expect(run([line('itbis_18', 0, 0)], 0, 118)).toEqual([['itbis_18', 100, 18]]);
  });

  it('dos impuestos sobre la misma base y dos retenciones que la siguen', () => {
    // 1,000.00 + 280.00 de impuestos − 204.00 retenidos: se movieron 1,076.00. La de ITBIS, solo sobre el 18 %.
    const lines = [line('itbis_18', 100_000, 18_000), line('otro_10', 100_000, 10_000), line('ret_isr_15', 100_000, 15_000), line('ret_itbis_30', 18_000, 5_400)];
    expect(run(lines, 107_600, 53_800)).toEqual([['itbis_18', 50_000, 9_000], ['otro_10', 50_000, 5_000], ['ret_isr_15', 50_000, 7_500], ['ret_itbis_30', 9_000, 2_700]]);
  });

  it('una compra con parte exenta conserva la proporción, y siempre cabe', () => {
    expect(run([line('itbis_18', 50_000, 9_000)], 109_000, 54_500)).toEqual([['itbis_18', 25_000, 4_500]]);
    // Dos bases que llenan el recibo entero: el redondeo de cada una no puede pasarse.
    const full = [line('itbis_16', 30_000, 4_800), line('itbis_18', 50_000, 9_000)];
    for (let to = 1; to < 400; to += 1) {
      const b = readBreakdown(to, rescaleTaxes(93_800, to, full, RULES), RULES);
      expect(b.lines.reduce((s, l) => s + l.baseMinor + l.amountMinor, 0)).toBeLessThanOrEqual(to);
    }
  });

  it('el ISR retenido redondea el medio centavo hacia abajo, como el tope de la DGII; el ITBIS, hacia arriba', () => {
    expect(computeTaxes('base', 105, ids('ret_isr_10'), new Map([['ret_isr_10', rule('ret_isr_10', 'withholding', 1000, 5)]])).withheldMinor).toBe(10);
    expect(computeTaxes('base', 125, ids('itbis_18'), RULES).vatMinor).toBe(23); // 22.5
  });
});
