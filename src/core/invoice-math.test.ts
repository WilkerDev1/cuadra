// La cuenta de las facturas: lo que se ve suma lo que se cobra, y el reparto de cobros nunca contradice a la deuda.
import { describe, expect, it } from 'vitest';
import { isDomainError } from './errors';
import {
  agingBucket, collectionOf, computeLine, invoiceState, invoiceTotals, planLinks, settleLedger, type InvoiceLineInput, type LedgerCharge, type LedgerPayment,
} from './invoice-math';
import { Money } from './money';
import type { Id, Tax } from './types';
import { prng as random } from './services/ledger.fixture';

const prng = (seed: number) => {
  const next = random(seed);
  return { int: (min: number, max: number) => min + Math.floor(next() * (max - min + 1)) };
};

const line = (over: Partial<InvoiceLineInput>, rate: number | null = null) => computeLine({ description: 'Tornillos', unitPriceMinor: 100, ...over }, rate);
const reasonOf = (fn: () => unknown): unknown => {
  try {
    fn();
  } catch (e) {
    if (isDomainError(e)) return e.details?.reason ?? e.details?.field ?? e.code;
    throw e;
  }
  return null;
};

describe('una línea', () => {
  it('cantidad con decimales, descuento e impuesto, cada uno al centavo más cercano', () => {
    expect(line({ quantityMilli: 1500, unitPriceMinor: 333 })).toMatchObject({ totalMinor: 500, taxMinor: 0, discountMinor: 0 }); // 499.5
    expect(line({ quantityMilli: 2000, unitPriceMinor: 5_000, discountBp: 1000, taxId: 't' }, 1800)).toEqual({
      description: 'Tornillos', quantityMilli: 2000, unitPriceMinor: 5_000, discountMinor: 1_000, taxId: 't', taxMinor: 1_620, totalMinor: 10_620,
    });
  });

  it('con el impuesto dentro del precio se cobra justo lo que dice el precio', () => {
    expect(line({ unitPriceMinor: 11_800, priceIncludesTax: true }, 1800)).toMatchObject({ unitPriceMinor: 10_000, taxMinor: 1_800, totalMinor: 11_800 });
    // Tres a 99.99: 299.97, ni un centavo más ni uno menos.
    expect(line({ quantityMilli: 3000, unitPriceMinor: 9_999, priceIncludesTax: true }, 1800).totalMinor).toBe(29_997);
  });

  it('dice por qué no', () => {
    expect(reasonOf(() => line({ quantityMilli: 0 }))).toBe('quantityMilli');
    expect(reasonOf(() => line({ quantityMilli: 1.5 }))).toBe('quantityMilli');
    expect(reasonOf(() => line({ unitPriceMinor: -1 }))).toBe('unitPriceMinor');
    expect(reasonOf(() => line({ discountMinor: 101 }))).toBe('discount_too_large');
    expect(reasonOf(() => line({ discountBp: 10_001 }))).toBe('discountBp');
    expect(reasonOf(() => line({ taxMinor: 30 }, 1800))).toBe('tax_mismatch');
    expect(reasonOf(() => line({ taxMinor: 1 }))).toBe('tax_mismatch');
  });

  it('propiedad: el total es lo cobrado, el impuesto es el de su tasa y volver a guardarla no la cambia', () => {
    const rng = prng(7);
    for (let i = 0; i < 4_000; i += 1) {
      const rate = [0, 1600, 1800, 2800][rng.int(0, 3)]!;
      const quantityMilli = rng.int(0, 1) === 0 ? rng.int(1, 40) * 1000 : rng.int(1, 9_999);
      const unitPriceMinor = rng.int(0, 2_000_000);
      const inside = rng.int(0, 1) === 1;
      const amount = Money.mulDiv(quantityMilli, unitPriceMinor, 1000);
      const discountMinor = rng.int(0, 2) === 0 ? rng.int(0, amount) : 0;
      const l = line({ quantityMilli, unitPriceMinor, discountMinor, priceIncludesTax: inside, taxId: 't' }, rate);
      const net = Money.mulDiv(l.quantityMilli, l.unitPriceMinor, 1000) - l.discountMinor;
      expect(net).toBeGreaterThanOrEqual(0);
      expect(net + l.taxMinor).toBe(l.totalMinor);
      if (inside) expect(l.totalMinor).toBe(amount - discountMinor);
      const { taxMinor: calculated } = line({ quantityMilli: 1000, unitPriceMinor: net }, rate);
      expect(Math.abs(l.taxMinor - calculated)).toBeLessThanOrEqual(Math.min(100, Math.max(2, Math.ceil(l.quantityMilli / 1000))));
      const { description, totalMinor: _t, ...stored } = l;
      expect(line({ description, ...stored }, rate)).toEqual(l);
      const t = invoiceTotals([l, l]);
      expect(t.subtotalMinor - t.discountMinor + t.taxMinor).toBe(t.totalMinor);
      expect(t.totalMinor).toBe(2 * l.totalMinor);
    }
  });
});

const charge = (id: Id, date: string, amountMinor: number, invoiceId: Id | null = `f-${id}`): LedgerCharge => ({ id, date, createdAt: date, amountMinor, invoiceId });
const payment = (id: Id, date: string, amountMinor: number, links: LedgerPayment['links'] = []): LedgerPayment => ({ id, date, createdAt: date, amountMinor, links });

describe('a qué fue cada cobro', () => {
  it('sin decir nada cubre lo más viejo, sea factura o fiado', () => {
    const s = settleLedger([charge('b', '2026-02-01', 500), charge('a', '2026-01-01', 300, null)], [payment('p', '2026-03-01', 400)]);
    expect([...s.pending]).toEqual([['a', 0], ['b', 400]]);
    expect(s.applications.map((x) => [x.chargeId, x.amountMinor, x.explicit])).toEqual([['a', 300, false], ['b', 100, false]]);
  });

  it('lo que se asignó va primero, y lo que sobra sigue a lo más viejo y luego queda a favor', () => {
    const charges = [charge('a', '2026-01-01', 300), charge('b', '2026-02-01', 500)];
    const s = settleLedger(charges, [payment('p', '2026-03-01', 1_000, [{ invoiceId: 'f-b', amountMinor: 1_000 }])]);
    expect(s.applications.map((x) => [x.chargeId, x.amountMinor, x.explicit])).toEqual([['b', 500, true], ['a', 300, false]]);
    expect(s.creditMinor).toBe(200);
    expect(planLinks(charges, [payment('p', '2026-03-01', 400)], 'p')).toEqual([{ invoiceId: 'f-a', amountMinor: 300 }, { invoiceId: 'f-b', amountMinor: 100 }]);
  });

  it('propiedad: lo pendiente menos lo que hay a favor es el saldo de la deuda', () => {
    const rng = prng(11);
    for (let i = 0; i < 1_500; i += 1) {
      const day = () => `2026-0${rng.int(1, 9)}-1${rng.int(0, 9)}`;
      const charges = Array.from({ length: rng.int(0, 6) }, (_, n) => charge(`c${n}`, day(), rng.int(1, 900), rng.int(0, 2) === 0 ? null : `f${n}`));
      const invoiced = charges.filter((c) => c.invoiceId !== null);
      const payments = Array.from({ length: rng.int(0, 6) }, (_, n) =>
        payment(`p${n}`, day(), rng.int(1, 900), invoiced.filter(() => rng.int(0, 2) === 0).map((c) => ({ invoiceId: c.invoiceId!, amountMinor: rng.int(1, 900) }))));
      const s = settleLedger(charges, payments);
      const pending = [...s.pending.values()].reduce((a, b) => a + b, 0);
      const sum = (xs: Array<{ amountMinor: number }>) => xs.reduce((a, x) => a + x.amountMinor, 0);
      expect(pending - s.creditMinor).toBe(sum(charges) - sum(payments));
      if (s.creditMinor > 0) expect(pending).toBe(0);
      for (const p of payments) expect(sum(s.applications.filter((a) => a.paymentId === p.id))).toBeLessThanOrEqual(p.amountMinor);
      for (const c of charges) expect(sum(s.applications.filter((a) => a.chargeId === c.id)) + s.pending.get(c.id)!).toBe(c.amountMinor);
      for (const a of s.applications.filter((x) => x.explicit)) {
        expect(a.amountMinor).toBeLessThanOrEqual(payments.find((p) => p.id === a.paymentId)!.links.find((l) => l.invoiceId === a.invoiceId)!.amountMinor);
      }
    }
  });
});

const rule = (id: string, key: string, kind: Tax['kind'], rateBp: number, sortOrder: number): [Id, Tax] => [
  id, { id, workspaceId: 'w', key, name: key, kind, rateBp, appliesTo: 'both', sortOrder, active: true, from: null, to: null },
];
const rules = new Map([rule('v18', 'itbis_18', 'vat', 1800, 1), rule('v0', 'itbis_exento', 'vat', 0, 2), rule('ri', 'ret_itbis_30', 'withholding', 3000, 3), rule('rr', 'ret_isr_10', 'withholding', 1000, 4)]);

describe('cobrar con retención', () => {
  const lines = [computeLine({ description: 'a', unitPriceMinor: 10_000, taxId: 'v18' }, 1800), computeLine({ description: 'b', unitPriceMinor: 5_000, taxId: 'v0' }, 0)];
  // 100.00 gravado + 18.00 + 50.00 exento = 168.00

  it('calcula lo retenido con la base y el ITBIS de la factura', () => {
    expect(collectionOf(lines, 16_800, ['ri', 'rr'], rules)).toEqual({
      grossMinor: 16_800, withheldMinor: 540 + 1_500, totalMinor: 14_760,
      taxes: [
        { taxId: 'v18', baseMinor: 10_000, amountMinor: 1_800 },
        { taxId: 'v0', baseMinor: 5_000, amountMinor: 0 },
        { taxId: 'ri', baseMinor: 1_800, amountMinor: 540 },
        { taxId: 'rr', baseMinor: 15_000, amountMinor: 1_500 },
      ],
    });
    expect(collectionOf(lines, 8_400, ['rr'], rules)).toMatchObject({ withheldMinor: 750, totalMinor: 7_650 });
    expect(collectionOf(lines, 16_800, [], rules)).toEqual({ grossMinor: 16_800, withheldMinor: 0, totalMinor: 16_800, taxes: [] });
  });

  it('sin ITBIS en la factura no se puede retener ITBIS', () => {
    expect(reasonOf(() => collectionOf([lines[1]!], 5_000, ['ri'], rules))).toBe('needs_vat');
  });

  it('propiedad: cobrada en trozos se retiene lo mismo, céntimo arriba o abajo por trozo', () => {
    const rng = prng(3);
    for (let i = 0; i < 800; i += 1) {
      const some = Array.from({ length: rng.int(1, 4) }, (_, n) => computeLine({ description: String(n), unitPriceMinor: rng.int(100, 90_000), taxId: n % 2 === 0 ? 'v18' : 'v0' }, n % 2 === 0 ? 1800 : 0));
      const total = invoiceTotals(some).totalMinor;
      const whole = collectionOf(some, total, ['ri', 'rr'], rules);
      expect(whole.totalMinor + whole.withheldMinor).toBe(total);
      const first = rng.int(1, total - 1);
      const parts = [first, total - first].map((g) => collectionOf(some, g, ['ri', 'rr'], rules));
      expect(Math.abs(parts.reduce((s, p) => s + p.withheldMinor, 0) - whole.withheldMinor)).toBeLessThanOrEqual(4);
      for (const p of parts) expect(p.totalMinor + p.withheldMinor).toBe(p.grossMinor);
    }
  });
});

describe('en qué está', () => {
  const base = { kind: 'invoice', status: 'issued', dueDate: '2026-06-30', totalMinor: 100, pendingMinor: 100 } as const;
  const at = (over: Partial<Parameters<typeof invoiceState>[0]>, today = '2026-06-15') => invoiceState({ ...base, ...over }, today);
  it('una sola respuesta para cada caso', () => {
    expect(at({ status: 'draft' })).toBe('draft');
    expect(at({ status: 'voided' })).toBe('voided');
    expect(at({})).toBe('open');
    expect(at({ pendingMinor: 40 })).toBe('partial');
    expect(at({ pendingMinor: 0 })).toBe('paid');
    expect(at({ pendingMinor: 40 }, '2026-06-30')).toBe('partial'); // el día que vence todavía no está vencida
    expect(at({ pendingMinor: 40 }, '2026-07-01')).toBe('overdue');
    expect(at({ pendingMinor: 0 }, '2026-07-01')).toBe('paid');
    expect(at({ dueDate: null }, '2030-01-01')).toBe('open');
    expect(at({ pendingMinor: 40, forgiven: true }, '2026-07-01')).toBe('uncollectible');
    expect(at({ pendingMinor: 0, forgiven: true })).toBe('paid');
    expect(at({ kind: 'quote' })).toBe('open');
    expect(at({ kind: 'quote' }, '2026-07-01')).toBe('expired');
    expect(at({ kind: 'quote', accepted: true }, '2026-07-01')).toBe('accepted');
    expect(at({ kind: 'credit_note', dueDate: null })).toBe('open');
  });
  it('antigüedad por días de atraso', () => {
    expect(['2026-06-15', '2026-06-14', '2026-05-16', '2026-05-15', '2026-04-16', '2026-04-15', '2026-03-17', '2026-03-16', null].map((d) => agingBucket(d, '2026-06-15')))
      .toEqual(['current', 'd30', 'd30', 'd60', 'd60', 'd90', 'd90', 'older', 'current']);
  });
});
