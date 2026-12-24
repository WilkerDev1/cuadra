// Las cifras que dos sitios calculaban cada uno por su lado: lo retenido por partes, el perfil de cada mes, el papel que
// respalda cosas de dos meses y lo que se marcó. Cada caso empezó como una cifra equivocada.
import { describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';
import { fiscalPackToSheets } from '../export/fiscal';
import type { Id, IsoDate, Minor } from '../types';
import type { VoucherTarget } from './voucher-store';

const month = (k: FiscalKit, m: string) => k.cuadra.fiscal.month(k.ws, m);
const boxes = async (k: FiscalKit, m: string, ...names: string[]) => {
  const { sheet } = (await month(k, m)).vat;
  return names.map((n) => sheet.boxes.find((b) => b.box === n)!.amountMinor);
};
const checks = async (k: FiscalKit, m: string) => (await month(k, m)).vat.sheet.checks.map((c) => c.code);
const file = async (k: FiscalKit, m: string, form: '606' | '609' = '606') => k.cuadra.fiscal.preview(k.ws, form, m);
const voucherOf = async (k: FiscalKit, target: VoucherTarget) => (await k.cuadra.vouchers.list(k.ws, { target }))[0]!;
const reasons = async (k: FiscalKit, m: string) => (await month(k, m)).vat.bridge.map((b) => [b.reason, b.effectMinor]);

/** Una compra a crédito y sus pagos. `paid` es lo que baja la deuda, con lo retenido dentro. */
async function onCredit(k: FiscalKit, o: { who: Id; voucher: string; totalMinor: Minor; date: IsoDate; taxes?: string[]; payments: Array<{ date: IsoDate; paidMinor: Minor; taxes: string[] }> }) {
  const { value } = await k.cuadra.debts.chargeContact({
    workspaceId: k.ws, side: 'owe', contactId: o.who, amountMinor: o.totalMinor, date: o.date, categoryOptionId: k.cat['contador']!, voucher: o.voucher, ...(o.taxes === undefined ? {} : { taxes: o.taxes.map((t) => ({ taxId: k.tax[t]! })) }),
  });
  for (const p of o.payments) await k.cuadra.debts.addPayment(value.debt.id, { accountId: k.acc['banco']!, amountMinor: p.paidMinor, date: p.date, taxes: p.taxes.map((t) => ({ taxId: k.tax[t]! })) });
  return value;
}

describe('la base de lo retenido en el IT-1 es la de lo que se retuvo ese mes', () => {
  it('una compra a crédito pagada en dos meses declara la mitad en cada uno', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Servicios Inventados', '999000039');
    const payment = (date: IsoDate) => ({ date, paidMinor: 590_000 - 27_000, taxes: ['itbis_18', 'ret_itbis_30'] });
    await onCredit(k, { who, voucher: ncf('B01', 1), totalMinor: 1_180_000, date: '2026-04-05', taxes: ['itbis_18'], payments: [payment('2026-05-10'), payment('2026-06-10')] });
    for (const m of ['2026-05', '2026-06']) {
      expect(await boxes(k, m, '43', '60', '67')).toEqual([500_000, 27_000, 27_000]);
      expect(await checks(k, m)).toEqual([]);
      expect((await file(k, m)).lines[0]!.columns.slice(9, 12)).toEqual(['10000.00', '1800.00', '270.00']);
    }
  });

  it('todo el ITBIS retenido por partes sigue siendo todo, y no el 30 %', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Persona Ficticia', '00199999990');
    const payment = (date: IsoDate) => ({ date, paidMinor: 500_000, taxes: ['itbis_18', 'ret_itbis_100'] });
    await onCredit(k, { who, voucher: ncf('B01', 1), totalMinor: 1_180_000, date: '2026-04-05', taxes: ['itbis_18'], payments: [payment('2026-05-10'), payment('2026-06-10')] });
    expect(await boxes(k, '2026-05', '39', '43', '60')).toEqual([500_000, 0, 90_000]);
  });

  it('con bienes y servicios, solo la parte sobre la que se retuvo', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Servicios Inventados', '999000039');
    const id = await k.buy(200_000, { who, voucher: ncf('B01', 1) });
    await k.cuadra.transactions.update(id, { amountMinor: 230_600, taxes: [{ taxId: k.tax['itbis_18']!, baseMinor: 200_000, amountMinor: 36_000 }, { taxId: k.tax['ret_itbis_30']!, baseMinor: 18_000, amountMinor: 5_400 }] });
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: id })).id, { goodsMinor: 100_000, servicesMinor: 100_000 });
    expect(await boxes(k, '2026-06', '43', '60')).toEqual([100_000, 5_400]);
    expect(await checks(k, '2026-06')).toEqual([]);
  });

  it('con ITBIS del 16 % la casilla 43 lleva la base que da lo retenido, y la hoja lo dice', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Servicios Inventados', '999000039');
    await k.buy(1_000_000, { who, voucher: ncf('B01', 1), category: 'contador', taxes: ['itbis_16', 'ret_itbis_30'] });
    expect(await boxes(k, '2026-06', '43', '60')).toEqual([888_889, 48_000]);
    expect(await checks(k, '2026-06')).toEqual(['withheld_reduced']);
  });

  it('un comprobante de dos movimientos retiene en cada mes lo suyo y vuelve entero al 606', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Servicios Inventados', '999000039');
    const buy = (date: IsoDate) => k.buy(500_000, { who, voucher: ncf('B01', 1), date, category: 'contador', taxes: ['itbis_18', 'ret_itbis_30', 'ret_isr_2'] });
    const [a, b] = [await buy('2026-05-10'), await buy('2026-06-10')];
    await k.cuadra.vouchers.link((await voucherOf(k, { transactionId: a })).id, { transactionId: b });
    for (const m of ['2026-05', '2026-06']) {
      expect(await boxes(k, m, '43', '60')).toEqual([500_000, 27_000]);
      const { lines, count, totals } = await file(k, m);
      expect(count).toBe(1);
      // Monto, ITBIS y su retención; tipo y monto del ISR.
      expect([...lines[0]!.columns.slice(9, 12), lines[0]!.columns[17]]).toEqual(['10000.00', '1800.00', '270.00', '100.00']);
      expect(totals).toMatchObject({ vatWithheldMinor: 27_000, isrWithheldMinor: 10_000 });
    }
  });

  it('lo que se retuvo al adelantar un pago se declara en el mes en que se pagó, y una sola vez', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Servicios Inventados', '999000039');
    const c = k.cuadra;
    const { value } = await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 1_180_000, date: '2026-06-05', categoryOptionId: k.cat['contador']!, voucher: ncf('B01', 1), taxes: [{ taxId: k.tax['itbis_18']! }] });
    await c.debts.addPayment(value.debt.id, { accountId: k.acc['banco']!, amountMinor: 1_180_000 - 54_000, date: '2026-05-20', taxes: [{ taxId: k.tax['itbis_18']! }, { taxId: k.tax['ret_itbis_30']! }] });
    expect(await boxes(k, '2026-05', '43', '60')).toEqual([1_000_000, 54_000]);
    expect(await boxes(k, '2026-06', '43', '60')).toEqual([0, 0]);
    expect([(await file(k, '2026-05')).count, (await file(k, '2026-06')).totals]).toEqual([0, expect.objectContaining({ count: 1, vatWithheldMinor: 0 })]);
  });
});

describe('un pago al exterior por partes', () => {
  it('la renta de cada 609 es la base de lo retenido ese mes, y el Excel dice lo mismo que el 606', async () => {
    const k = await fiscalKit({ today: '2026-09-20' });
    const who = await k.contact('Foreign Cloud Inc');
    await k.cuadra.contacts.update(who, { taxId: { kind: 'passport', value: 'US123456' } });
    const payment = (date: IsoDate) => ({ date, paidMinor: 365_000, taxes: ['ret_isr_27'] });
    const { entry } = await onCredit(k, { who, voucher: ncf('B17', 1), totalMinor: 1_000_000, date: '2026-07-05', payments: [payment('2026-07-20'), payment('2026-08-20')] });
    await k.cuadra.vouchers.update((await voucherOf(k, { debtEntryId: entry.id })).id, { extra: { foreign: { country: '840', serviceDetail: 31, related: false } } });
    for (const m of ['2026-07', '2026-08']) {
      const pack = await k.cuadra.fiscal.pack(k.ws, m);
      // Lo del exterior no lleva retención en el 606: va en el 609 y en el IR-17.
      const sheet = fiscalPackToSheets(pack).find((x) => x.name === '606 Compras');
      expect(sheet?.rows.map((r) => r[sheet.columns.findIndex((c) => c.key === 'isrWithheld')])).toEqual(m === '2026-07' ? [null] : undefined);
      expect(pack.foreign).toMatchObject([{ amountMinor: 1_000_000, presumedMinor: 500_000, isrWithheldMinor: 135_000 }]);
      expect((await k.cuadra.fiscal.ir17(k.ws, m))!.lines).toMatchObject([{ baseMinor: 500_000, withheldMinor: 135_000 }]);
    }
  });
});

describe('un comprobante con cosas de dos meses y parte del ITBIS al costo', () => {
  it('el costo se reparte entre todo lo que respalda, y el libro y la hoja dicen lo mismo', async () => {
    const k = await fiscalKit({ today: '2026-07-30' });
    const c = k.cuadra;
    const who = await k.contact('Almacén Ficticio', '999000012');
    const [a, b] = [await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-05-10' }), await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-10' })];
    const { id } = await voucherOf(k, { transactionId: a });
    await c.vouchers.link(id, { transactionId: b });
    await c.vouchers.update(id, { vatToCostMinor: 90_000 });
    for (const m of ['2026-05', '2026-06']) {
      const p = await c.taxes.position(k.ws, m);
      expect([p.advancedMinor, p.excluded.map((x) => x.amountMinor)]).toEqual([45_000, [45_000]]);
    }
    expect([await boxes(k, '2026-05', '25'), await reasons(k, '2026-05'), await reasons(k, '2026-06')]).toEqual([[90_000], [['reported_here', -45_000]], [['reported_later', 45_000]]]);
  });
});

describe('lo que retiene la tarjeta', () => {
  it('tiene su motivo en el puente', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    await k.sell(1_000_000, { voucher: ncf('B02', 1), date: '2026-06-05', account: 'caja', pay: 'tarjeta_credito' });
    expect(await reasons(k, '2026-06')).toEqual([]);
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-06', 23_600);
    expect(await reasons(k, '2026-06')).toEqual([['card_withheld', -23_600]]);
  });
});
