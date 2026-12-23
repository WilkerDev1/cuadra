import { describe, expect, it } from 'vitest';
import type { Party } from './types';
import { withholdingFor, type Payment, type PaymentConcept, type WithholdingReason } from './withholding';

const company: Party = { person: 'company', regime: 'ordinary' };
const natural: Party = { person: 'natural', regime: 'ordinary' };
const sole: Party = { person: 'natural', regime: 'ordinary', soleProprietor: true };
const state: Party = { person: 'company', state: true };
const nonprofit: Party = { person: 'company', nonprofit: true };
const rstPerson: Party = { person: 'natural', regime: 'rst_income' };
const rstCompany: Party = { person: 'company', regime: 'rst_income' };
const unregistered: Party = { person: 'natural', registered: false };
const abroad: Party = { person: 'company', abroad: true };

const pay = (payer: Party, payee: Party, concept: PaymentConcept, more: Partial<Payment> = {}): Payment => ({
  payer,
  payee,
  concept,
  date: '2026-12-01',
  baseMinor: 1_000_000,
  vatMinor: 180_000,
  ...more,
});

describe('quién retiene qué', () => {
  // [caso, pago, ISR (tasa, monto) o motivo, ITBIS (tasa, monto) o motivo]
  type Expect = [bp: number, amount: number] | WithholdingReason;
  it.each<[string, Payment, Expect, Expect]>([
    ['sociedad a profesional: 15 % y todo el ITBIS', pay(company, natural, 'professional'), [1500, 150_000], [10_000, 180_000]],
    ['negocio de único dueño a profesional: igual', pay(sole, natural, 'professional'), [1500, 150_000], [10_000, 180_000]],
    ['persona física a profesional: no es agente', pay(natural, natural, 'professional'), 'payer_not_agent', 'payer_not_agent'],
    ['sociedad a plomero: 3 %', pay(company, natural, 'technical'), [300, 30_000], [10_000, 180_000]],
    ['sociedad alquila local a persona física', pay(company, natural, 'real_estate_rent'), [1500, 150_000], [10_000, 180_000]],
    ['sociedad alquila vivienda, sin ITBIS', pay(company, natural, 'real_estate_rent', { vatMinor: 0 }), [1500, 150_000], 'no_vat'],
    ['sociedad compra mercancía a persona física registrada', pay(company, natural, 'goods'), 'goods', 'goods'],
    ['sociedad a sociedad, contable: 30 % del ITBIS', pay(company, company, 'professional'), 'payee_company', [3000, 54_000]],
    ['sociedad a sociedad, alquiler de equipos: 30 %', pay(company, company, 'equipment_rent'), 'payee_company', [3000, 54_000]],
    ['sociedad a sociedad, vigilancia: 100 %', pay(company, company, 'security'), 'payee_company', [10_000, 180_000]],
    ['sociedad a sociedad, construcción: 30 %', pay(company, company, 'construction'), 'payee_company', [3000, 54_000]],
    ['sociedad a sociedad, alquiler de local: nada', pay(company, company, 'real_estate_rent'), 'payee_company', 'concept_not_covered'],
    ['sociedad a sociedad, otro servicio: nada', pay(company, company, 'other_service'), 'payee_company', 'concept_not_covered'],
    ['único dueño a sociedad, contable: la 02-05 solo nombra sociedades', pay(sole, company, 'professional'), 'payee_company', 'payer_not_agent'],
    ['a entidad sin fines de lucro: todo el ITBIS', pay(company, nonprofit, 'other_service'), 'payee_company', [10_000, 180_000]],
    ['a proveedor del RST, sociedad: todo el ITBIS', pay(company, rstCompany, 'goods'), 'payee_company', [10_000, 180_000]],
    ['persona física a proveedor del RST: también', pay(natural, rstPerson, 'professional'), 'payer_not_agent', [10_000, 180_000]],
    ['comprador en RST a profesional: ISR sí, ITBIS no', pay(rstCompany, natural, 'professional'), [1500, 150_000], 'payer_rst'],
    ['comprador en RST, persona física: nada', pay(rstPerson, natural, 'professional'), 'payer_not_agent', 'payer_rst'],
    ['a no registrado, por bienes: todo el ITBIS y sin ISR', pay(company, unregistered, 'goods'), 'goods', [10_000, 180_000]],
    ['persona física a no registrado', pay(natural, unregistered, 'technical'), 'payer_not_agent', [10_000, 180_000]],
    ['Estado a sociedad: 5 %', pay(state, company, 'goods'), [500, 50_000], 'goods'],
    ['Estado a persona física por honorarios: 15 %, no 5 %', pay(state, natural, 'professional'), [1500, 150_000], [10_000, 180_000]],
    ['Estado a persona física por bienes: 5 %', pay(state, natural, 'goods'), [500, 50_000], 'goods'],
    ['al exterior: 27 %', pay(company, abroad, 'other_service', { vatMinor: 0 }), [2700, 270_000], 'no_vat'],
    ['al exterior, licencias: 15 %', pay(company, abroad, 'software_license', { vatMinor: 0 }), [1500, 150_000], 'no_vat'],
    ['al exterior, publicidad en línea: 15 %', pay(company, abroad, 'online_ads', { vatMinor: 0 }), [1500, 150_000], 'no_vat'],
    ['al exterior, regalías: 15 %', pay(company, abroad, 'royalties', { vatMinor: 0 }), [1500, 150_000], 'no_vat'],
    ['intereses al exterior: 10 %', pay(company, abroad, 'interest', { vatMinor: 0 }), [1000, 100_000], 'no_vat'],
    ['intereses a persona física: 10 %', pay(company, natural, 'interest', { vatMinor: 0 }), [1000, 100_000], 'no_vat'],
    ['dividendos: 10 %', pay(company, natural, 'dividends', { vatMinor: 0 }), [1000, 100_000], 'no_vat'],
    ['dividendos a otra sociedad: también', pay(company, company, 'dividends', { vatMinor: 0 }), [1000, 100_000], 'no_vat'],
  ])('%s', (_name, payment, isr, vat) => {
    const result = withholdingFor(payment);
    for (const [line, expected] of [[result.isr, isr], [result.vat, vat]] as const) {
      if (Array.isArray(expected)) {
        expect(line).toMatchObject({ applies: true, rateBp: expected[0], amountMinor: expected[1] });
        expect(line.source.length).toBeGreaterThan(5);
      } else expect(line).toMatchObject({ applies: false, reason: expected, amountMinor: 0 });
    }
    expect(result.netMinor).toBe(payment.baseMinor + payment.vatMinor - result.isr.amountMinor - result.vat.amountMinor);
  });

  it('la Ley 30-26 cambió la retención de un día para otro', () => {
    expect(withholdingFor(pay(company, natural, 'professional', { date: '2026-06-30' })).isr).toMatchObject({ rateBp: 1000, amountMinor: 100_000 });
    expect(withholdingFor(pay(company, natural, 'professional', { date: '2026-07-01' })).isr).toMatchObject({ rateBp: 1500, amountMinor: 150_000 });
    expect(withholdingFor(pay(company, natural, 'technical', { date: '2026-06-30' })).isr).toMatchObject({ rateBp: 200 });
  });

  it('ejemplo de la investigación: factura 11,800 y recibe 8,500', () => {
    const r = withholdingFor(pay(company, natural, 'professional'));
    expect(r).toMatchObject({ netMinor: 850_000, isr: { code606: '02', form: 'ir17' }, vat: { form: 'it1', box: 39 } });
  });

  describe('Norma 02-26: emisor electrónico', () => {
    const issuer: Party = { ...company, electronicIssuer: true };
    const ecf = { electronicVoucher: true };
    it.each<[string, Payment, WithholdingReason | number]>([
      ['sociedad con e-CF, desde el 16 de septiembre: no se retiene', pay(company, issuer, 'professional', ecf), 'electronic_issuer'],
      ['la vigilancia también', pay(company, issuer, 'security', ecf), 'electronic_issuer'],
      ['la víspera sí se retenía', pay(company, issuer, 'professional', { ...ecf, date: '2026-09-15' }), 3000],
      ['facturó en papel: se retiene', pay(company, issuer, 'professional'), 3000],
      ['no se sabe si está autorizada: se retiene', pay(company, company, 'professional', ecf), 3000],
      ['persona física con e-CF: sigue igual', pay(company, { ...natural, electronicIssuer: true }, 'professional', ecf), 10_000],
      ['entidad sin fines de lucro: otra norma, sigue igual', pay(company, { ...nonprofit, electronicIssuer: true }, 'other_service', ecf), 10_000],
    ])('%s', (_name, payment, expected) => {
      const { vat } = withholdingFor(payment);
      if (typeof expected === 'number') expect(vat).toMatchObject({ applies: true, rateBp: expected });
      else expect(vat).toMatchObject({ applies: false, reason: expected, source: expect.stringContaining('02-26') });
    });
    it('construcción: la norma no la nombra, así que se retiene y se avisa', () => {
      expect(withholdingFor(pay(company, issuer, 'construction', ecf)).vat).toMatchObject({ applies: true, rateBp: 3000, confirmed: false });
    });
    it('si no se sabe si es emisora, se dice que falta saberlo', () => {
      expect(withholdingFor(pay(company, company, 'professional', ecf)).vat.confirmed).toBe(false);
      expect(withholdingFor(pay(company, { ...company, electronicIssuer: false }, 'professional', ecf)).vat.confirmed).toBe(true);
    });
  });

  it('dónde se declara: código del 606 y casilla del IT-1', () => {
    const at = (p: Payment) => {
      const r = withholdingFor(p);
      return [r.isr.applies ? r.isr.code606 : null, r.vat.applies ? r.vat.box : null];
    };
    expect(at(pay(company, natural, 'real_estate_rent'))).toEqual(['01', 39]);
    expect(at(pay(company, natural, 'technical'))).toEqual(['04', 39]);
    expect(at(pay(company, nonprofit, 'other_service'))).toEqual([null, 40]);
    expect(at(pay(company, company, 'security'))).toEqual([null, 42]);
    expect(at(pay(company, company, 'professional'))).toEqual([null, 43]);
    expect(at(pay(company, rstCompany, 'goods'))).toEqual([null, 44]);
    expect(at(pay(company, unregistered, 'goods'))).toEqual([null, 47]);
    expect(at(pay(state, company, 'goods'))).toEqual(['07', null]);
    expect(at(pay(company, natural, 'interest', { vatMinor: 0 }))).toEqual(['06', null]);
  });

  it.each<[string, Payment, number]>([
    ['alquiler', pay(company, natural, 'real_estate_rent'), 1],
    ['honorarios', pay(company, natural, 'professional'), 2],
    ['dividendos', pay(company, natural, 'dividends', { vatMinor: 0 }), 5],
    ['intereses a sociedad del exterior', pay(company, abroad, 'interest', { vatMinor: 0 }), 6],
    ['intereses a persona del exterior', pay(company, { ...abroad, person: 'natural' }, 'interest', { vatMinor: 0 }), 8],
    ['servicios del exterior', pay(company, abroad, 'other_service', { vatMinor: 0 }), 10],
    ['intereses a persona física', pay(company, natural, 'interest', { vatMinor: 0 }), 11],
    ['pagos del Estado', pay(state, company, 'goods'), 12],
    ['regalías a persona física', pay(company, natural, 'royalties'), 16],
    ['servicios técnicos', pay(company, natural, 'technical'), 17],
    ['regalías al exterior', pay(company, abroad, 'royalties', { vatMinor: 0 }), 22],
    ['licencias', pay(company, abroad, 'software_license', { vatMinor: 0 }), 23],
    ['licencias, antes de tener casilla propia', pay(company, abroad, 'software_license', { vatMinor: 0, date: '2026-06-30' }), 10],
  ])('casilla del IR-17: %s', (_name, payment, box) => {
    expect(withholdingFor(payment).isr.box).toBe(box);
  });

  it('sin regla para esa fecha lo dice, no pone cero callado', () => {
    expect(withholdingFor(pay(company, natural, 'professional', { date: '2010-01-01' })).isr).toMatchObject({ applies: false, reason: 'unknown_date', confirmed: false });
  });
  it('un proveedor del RST que es persona física: el ISR del folleto está sin actualizar', () => {
    expect(withholdingFor(pay(company, rstPerson, 'professional')).isr).toMatchObject({ applies: true, rateBp: 1500, confirmed: false });
  });
  it('lo que depende de condiciones que no se conocen se propone sin darlo por seguro', () => {
    const electronic = (electronicIssuer?: boolean) =>
      withholdingFor(pay(state, electronicIssuer === undefined ? company : { ...company, electronicIssuer }, 'goods', { electronicVoucher: true })).isr;
    expect(electronic()).toMatchObject({ applies: true, rateBp: 500, confirmed: false });
    expect(electronic(false)).toMatchObject({ applies: true, rateBp: 500, confirmed: true });
    expect(electronic(true)).toMatchObject({ applies: false, amountMinor: 0, reason: 'electronic_issuer' });
    expect(withholdingFor(pay(company, natural, 'construction')).isr).toMatchObject({ applies: true, rateBp: 300, confirmed: false });
  });
  it('el redondeo es al centavo y nunca pasa de la base', () => {
    for (let base = 0; base < 300; base += 7) {
      const r = withholdingFor(pay(company, natural, 'professional', { baseMinor: base, vatMinor: Math.round(base * 0.18) }));
      expect(Number.isSafeInteger(r.isr.amountMinor)).toBe(true);
      expect(r.isr.amountMinor).toBeLessThanOrEqual(base);
      expect(r.netMinor).toBeGreaterThanOrEqual(0);
    }
  });
});

describe('redondeo', () => {
  it('el medio centavo de ISR va hacia abajo y el de ITBIS hacia arriba', () => {
    const { isr } = withholdingFor(pay(company, natural, 'professional', { baseMinor: 10_010, vatMinor: 1_802 }));
    expect(isr.amountMinor).toBe(1_501); // 15.015
    const { vat } = withholdingFor(pay(company, company, 'professional', { baseMinor: 10_000, vatMinor: 1_805 }));
    expect(vat.amountMinor).toBe(542); // 5.415
  });
});
