// Las cifras que dos sitios calculaban cada uno por su lado: lo retenido por partes, el perfil de cada mes, el papel que
// respalda cosas de dos meses y lo que se marcó. Cada caso empezó como una cifra equivocada.
import { describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';
import { fiscalPackToSheets } from '../export/fiscal';
import { isDomainError } from '../errors';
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

describe('un comprobante de varias cosas es una sola compra', () => {
  it('vuelve entero al 606 del mes en que se le retiene, también lo que es de otros meses', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Servicios Inventados', '999000039');
    const c = k.cuadra;
    const { value } = await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 1_180_000, date: '2026-04-05', categoryOptionId: k.cat['contador']!, voucher: ncf('B01', 1), taxes: [{ taxId: k.tax['itbis_18']! }] });
    const cash = await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-04-06', category: 'contador' });
    await c.vouchers.link((await voucherOf(k, { debtEntryId: value.entry.id })).id, { transactionId: cash });
    await c.debts.addPayment(value.debt.id, { accountId: k.acc['banco']!, amountMinor: 1_126_000, date: '2026-06-10', taxes: [{ taxId: k.tax['itbis_18']! }, { taxId: k.tax['ret_itbis_30']! }] });
    for (const [m, held] of [['2026-04', ''], ['2026-06', '540.00']] as const) expect((await file(k, m)).lines.map((l) => l.columns.slice(9, 12))).toEqual([['15000.00', '2700.00', held]]);
  });

  it('el ITBIS que trae el abono no es otra compra', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio', '999000012');
    const c = k.cuadra;
    const { value } = await c.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 1_180_000, date: '2026-06-05', categoryOptionId: k.cat['mercancia']!, voucher: ncf('B01', 1) });
    const paid = await c.debts.addPayment(value.debt.id, { accountId: k.acc['banco']!, amountMinor: 1_180_000, date: '2026-06-08', taxes: [{ taxId: k.tax['itbis_18']!, baseMinor: 1_000_000, amountMinor: 180_000 }] });
    await c.vouchers.link((await voucherOf(k, { debtEntryId: value.entry.id })).id, { transactionId: paid.value.entry.transactionId! });
    expect((await file(k, '2026-06')).lines.map((l) => l.columns.slice(9, 11))).toEqual([['10000.00', '1800.00']]);
    expect((await c.fiscal.documents(k.ws, '2026-06')).map((d) => [d.totalMinor, d.vatMinor])).toEqual([[1_180_000, 180_000]]);
  });
});

describe('una retención escrita a mano por menos que su porcentaje', () => {
  it('declara la base que da lo retenido, y la casilla 60 es lo que se retuvo', async () => {
    const k = await fiscalKit();
    const id = await k.buy(1_000_000, { who: await k.contact('Servicios Inventados', '999000039'), voucher: ncf('B01', 1), category: 'contador' });
    // La mitad del 30 %: la línea dice que fue sobre todo el ITBIS.
    await k.cuadra.transactions.update(id, { amountMinor: 1_153_000, taxes: [{ taxId: k.tax['itbis_18']!, baseMinor: 1_000_000, amountMinor: 180_000 }, { taxId: k.tax['ret_itbis_30']!, baseMinor: 180_000, amountMinor: 27_000 }] });
    expect(await boxes(k, '2026-06', '43', '60')).toEqual([500_000, 27_000]);
    expect(await checks(k, '2026-06')).toEqual([]);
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

describe('cada mes, con el perfil que valía al terminar ese mes', () => {
  /** En RST hasta junio; desde julio, ordinario. */
  const changed = async (before: Parameters<FiscalKit['cuadra']['fiscal']['saveProfile']>[1], after: typeof before) => {
    const k = await fiscalKit({ today: '2026-08-10', profile: before });
    await k.buy(10_000_000, { who: await k.contact('Almacén Ficticio', '999000012'), voucher: ncf('B01', 1), date: '2026-03-10' });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    await k.cuadra.fiscal.saveProfile(k.ws, after);
    await k.sell(1_000_000, { voucher: ncf('B02', 1), date: '2026-07-05', account: 'caja' });
    return k;
  };
  it.each([
    ['RST', { regime: 'rst_income' }, { regime: 'ordinary' }],
    ['no cobraba ITBIS', { vatPayer: false }, { vatPayer: true }],
  ] as const)('los meses sin IT-1 (%s) no juntan saldo a favor', async (_name, before, after) => {
    const k = await changed(before, after);
    const { vat } = await month(k, '2026-07');
    expect(vat.carried).toMatchObject({ amountMinor: 0, confirmed: false });
    expect([vat.newCreditMinor, vat.toPayMinor]).toEqual([0, 180_000]);
  });

  it('lo que falta de junio sigue avisando aunque en julio ya sea RST', async () => {
    const k = await fiscalKit({ today: '2026-07-13' });
    const c = k.cuadra;
    await k.buy(100_000, { who: await k.contact('Almacén Ficticio', '999000012'), voucher: ncf('B01', 1) });
    await c.closings.close(k.ws, { throughDate: '2026-06-30' });
    await c.fiscal.saveProfile(k.ws, { regime: 'rst_purchases' });
    expect((await month(k, '2026-06')).obligations.map((o) => o.key)).toEqual(['ir17', '606', '607', '608', 'advance', 'it1']);
    expect(await c.fiscal.nextDue(k.ws)).toMatchObject({ key: '606', period: '2026-06', dueDate: '2026-07-15' });
    const told = (await c.attention.list(k.ws)).flatMap((i) => (i.kind === 'filing_due' ? [`${String(i.facts['obligation'])}:${String(i.facts['period'])}`] : []));
    expect(told).toEqual(expect.arrayContaining(['ir17:2026-06', '606:2026-06', '607:2026-06', '608:2026-06', 'it1:2026-06']));
    expect(await c.fiscal.monthToFile(k.ws)).toBe('2026-06');
    // Y lo que tocaría en junio se contesta con lo que valía en junio.
    expect((await c.fiscal.outlook(k.ws, {}, '2026-06')).obligations.map((o) => o.key)).toContain('it1');
    expect((await c.fiscal.outlook(k.ws, {}, '2026-07')).obligations.map((o) => o.key)).not.toContain('it1');
  });
});

describe('el saldo a favor empieza en el primer mes que tiene algo que declarar', () => {
  it('aunque de ese mes solo haya lo que retuvo la tarjeta, o un papel anotado después', async () => {
    const k = await fiscalKit();
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-02', 15_000);
    const id = await k.buy(100_000, { who: await k.contact('Almacén Ficticio', '999000012'), voucher: ncf('B01', 1), date: '2026-05-04' });
    expect((await month(k, '2026-03')).vat.carried).toMatchObject({ amountMinor: 15_000, from: 'book', confirmed: false });
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-02', null);
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: id })).id, { docDate: '2026-04-29' });
    expect((await month(k, '2026-05')).vat.carried).toMatchObject({ amountMinor: 18_000, computedMonths: 1 });
  });

  it('de cada mes manda la última marca: la que dijo que no tocaba borra el saldo de la anterior', async () => {
    const k = await fiscalKit();
    await k.buy(100_000, { who: await k.contact('Almacén Ficticio', '999000012'), voucher: ncf('B01', 1), date: '2026-05-04' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05', newCreditMinor: 77_700 });
    expect((await month(k, '2026-06')).vat.carried).toMatchObject({ amountMinor: 77_700, from: 'filed' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-05', status: 'not_applicable' });
    expect((await month(k, '2026-06')).vat.carried).toMatchObject({ amountMinor: 18_000, from: 'book', confirmed: false });
  });
});

describe('desde cuándo declara y el saldo con el que empezó', () => {
  const start = async (closed: IsoDate | null, today: IsoDate = '2026-07-20') => {
    const k = await fiscalKit({ today, profile: { since: '2026-04' } });
    for (const [i, m] of ['04', '05', '06'].entries()) await k.sell(100_000, { voucher: ncf('B02', i + 1), date: `2026-${m}-05`, account: 'caja' });
    if (closed !== null) await k.cuadra.closings.close(k.ws, { throughDate: closed });
    return k;
  };
  const refused = async (work: Promise<unknown>) => {
    const e = await work.then(() => null, (x: unknown) => x);
    return isDomainError(e) ? [e.code, e.details] : e;
  };

  it('con el mes del principio cerrado no se cambian, y se dice cuál hay que reabrir', async () => {
    const k = await start('2026-05-31');
    expect(await refused(k.cuadra.fiscal.saveProfile(k.ws, { openingCreditMinor: 100_000 }))).toEqual(['period_closed', expect.objectContaining({ month: '2026-04' })]);
    expect(await refused(k.cuadra.fiscal.saveProfile(k.ws, { since: '2026-05' }))).toEqual(['period_closed', expect.objectContaining({ month: '2026-04' })]);
    expect((await month(k, '2026-04')).vat.toPayMinor).toBe(18_000);
    expect((await month(k, '2026-06')).vat).toMatchObject({ carried: { amountMinor: 0 }, toPayMinor: 18_000 });
  });

  it('abierto, valen en todas las versiones del perfil', async () => {
    const k = await start('2026-03-31');
    await k.cuadra.fiscal.saveProfile(k.ws, { size: 'medium' }, { from: '2026-06-01' });
    await k.cuadra.fiscal.saveProfile(k.ws, { openingCreditMinor: 100_000 });
    expect((await k.cuadra.fiscal.profileHistory(k.ws)).map((p) => [p.since, p.openingCreditMinor])).toEqual([['2026-04', 100_000], ['2026-04', 100_000]]);
    const vats = [];
    for (const m of ['2026-04', '2026-05', '2026-06']) vats.push((await month(k, m)).vat);
    expect(vats.map((v) => [v.carried.amountMinor, v.newCreditMinor])).toEqual([[100_000, 82_000], [82_000, 64_000], [64_000, 46_000]]);
    expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
  });
});

describe('los libros que ya guardaron el principio en una sola versión', () => {
  it('lo leen en todas', async () => {
    const k = await fiscalKit({ profile: { since: '2026-04' } });
    await k.cuadra.fiscal.saveProfile(k.ws, { size: 'medium' }, { from: '2026-06-01' });
    await k.driver.run("UPDATE fiscal_profiles SET details = json_set(details, '$.openingCreditMinor', 100000) WHERE from_date = '2026-06-01'");
    for (const m of ['2026-04', '2026-05']) expect((await month(k, m)).profile).toMatchObject({ since: '2026-04', openingCreditMinor: 100_000 });
    expect((await month(k, '2026-04')).vat.carried).toMatchObject({ amountMinor: 100_000, from: 'opening' });
  });
});

describe('null borra la respuesta de cualquier pregunta', () => {
  it('las que nunca se contestaron vuelven a no estar, y las demás, a «no sé»', async () => {
    const k = await fiscalKit({ profile: null });
    const c = k.cuadra.fiscal;
    const blank = (await c.saveProfile(k.ws, { person: 'company', regime: 'ordinary' })).value;
    const answers = { paysAbroad: true, soleProprietor: true, commercialActivity: true, vatPayer: false, sells: 'goods', since: '2026-04', openingCreditMinor: 5 } as const;
    for (const [key, value] of Object.entries(answers)) {
      expect((await c.saveProfile(k.ws, { [key]: value })).value).toMatchObject({ [key]: value });
      expect((await c.saveProfile(k.ws, { [key]: null })).value).toEqual(blank);
    }
    await c.saveProfile(k.ws, { person: 'unknown', paysAbroad: 'unknown' });
    expect((await c.saveProfile(k.ws, { paysAbroad: null })).value.unknown).toEqual(['person']);
    const none = (await c.saveProfile(k.ws, { person: null, regime: null, size: null, fiscalYearEnd: null, billing: null, hasEmployees: null })).value;
    expect(none).toMatchObject({ person: 'natural', regime: 'ordinary', size: null, fiscalYearEnd: '12-31', billing: 'none', hasEmployees: false, unknown: ['person', 'regime'] });
  });
});

describe('lo que se marcó no desaparece', () => {
  it('un 609 presentado sale «cambió» si se anula su pago, y los demás también si ya no tocan', async () => {
    const k = await fiscalKit({ today: '2026-09-10' });
    const c = k.cuadra;
    const who = await k.contact('Foreign Cloud Inc');
    await c.contacts.update(who, { taxId: { kind: 'passport', value: 'US123456' } });
    const id = await k.buy(1_000_000, { who, voucher: ncf('B17', 1), date: '2026-08-12', category: 'contador', taxes: ['ret_isr_27'] });
    await c.vouchers.update((await voucherOf(k, { transactionId: id })).id, { extra: { foreign: { country: '840', serviceDetail: 84, related: false } } });
    const keys = ['606', '607', '608', '609', 'it1', 'ir17'] as const;
    for (const obligation of keys) await c.fiscal.file(k.ws, { obligation, period: '2026-08' });
    const states = async () => Object.fromEntries((await month(k, '2026-08')).obligations.map((o) => [o.key, o.state]));
    expect(await states()).toMatchObject(Object.fromEntries(keys.map((x) => [x, 'filed'])));
    await c.transactions.void(id, 'Prueba');
    expect(await states()).toMatchObject({ '606': 'changed', '607': 'filed', '609': 'changed', ir17: 'changed' });
    expect((await month(k, '2026-08')).obligations.map((o) => o.key)).toEqual(['ir17', '606', '607', '608', '609', 'advance', 'it1']);

    await c.fiscal.saveProfile(k.ws, { regime: 'rst_income' });
    expect(await states()).toMatchObject({ '606': 'changed', '607': 'filed', it1: 'filed', ir17: 'changed' });
  });
});

describe('unir y separar', () => {
  const pair = async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio', '999000012');
    const [a, b] = [await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-10' }), await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-11' })];
    const own = { tipMinor: 50_000, selectiveMinor: 1_000, otherTaxesMinor: 200, vatToCostMinor: 9_000, goodsMinor: 100_000, servicesMinor: 398_800, extra: { proportionalMinor: 700 } };
    const [va, vb] = [await voucherOf(k, { transactionId: a }), await voucherOf(k, { transactionId: b })];
    for (const v of [va, vb]) await k.cuadra.vouchers.update(v.id, own);
    return { k, a, b, va, vb, own };
  };
  const money = (v: Record<string, unknown>) => ['tipMinor', 'selectiveMinor', 'otherTaxesMinor', 'vatToCostMinor', 'goodsMinor', 'servicesMinor'].map((x) => v[x]);

  it('unir suma los importes propios de los dos, y queda en el historial', async () => {
    const { k, b, va } = await pair();
    const joined = (await k.cuadra.vouchers.link(va.id, { transactionId: b })).value;
    expect([money(joined as never), joined.extra.proportionalMinor]).toEqual([[100_000, 2_000, 400, 18_000, 200_000, 797_600], 1_400]);
    const { purchases } = await k.cuadra.fiscal.pack(k.ws, '2026-06');
    expect(purchases).toMatchObject([{ tipMinor: 100_000, vatToCostMinor: 18_000 }]);
    const [last] = (await k.cuadra.audit.list(k.ws, { entityType: 'voucher', limit: 1 })).items;
    expect(last!.changes).toContainEqual(expect.objectContaining({ entityId: va.id, path: 'tip_minor', old: 50_000, new: 100_000 }));
    // La proporcionalidad va en `details`: en el historial, con su nombre y su monto, no el bloque entero.
    expect(last!.changes).toContainEqual(expect.objectContaining({ entityId: va.id, path: 'proportional_minor', old: 700, new: 1_400 }));
  });

  it('separar deja los dos como estaban, sea cual sea el que se separa', async () => {
    for (const who of ['a', 'b'] as const) {
      const { k, a, b, va } = await pair();
      const read = async () => [await voucherOf(k, { transactionId: a }), await voucherOf(k, { transactionId: b })].map((v) => [money(v as never), v.extra, v.links.map((l) => l.transactionId)]);
      const before = await read();
      await k.cuadra.vouchers.link(va.id, { transactionId: b });
      await k.cuadra.vouchers.unlink(va.id, { transactionId: who === 'a' ? a : b });
      expect(await read()).toEqual(before);
      expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
    }
  });

  it('lo que se bajó estando unidos no deja importes en negativo al separar', async () => {
    const { k, b, va } = await pair();
    await k.cuadra.vouchers.link(va.id, { transactionId: b });
    await k.cuadra.vouchers.update(va.id, { tipMinor: 10_000, extra: { proportionalMinor: 100 } });
    const left = (await k.cuadra.vouchers.unlink(va.id, { transactionId: b })).value;
    expect([left.tipMinor, left.extra.proportionalMinor]).toEqual([0, undefined]);
  });
});

describe('lo retenido sin comprobante', () => {
  it('no está en la casilla 60, y la hoja lo dice con su monto', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio', '999000012');
    const id = await k.buy(1_000_000, { who, category: 'contador', taxes: ['itbis_18', 'ret_itbis_30'] });
    expect(await boxes(k, '2026-06', '60')).toEqual([0]);
    expect((await month(k, '2026-06')).vat.sheet.checks).toContainEqual({ code: 'withheld_no_voucher', amountMinor: 54_000 });
    await k.cuadra.transactions.update(id, { values: { [k.field.reference]: { type: 'text', value: ncf('B01', 1) } } });
    expect(await checks(k, '2026-06')).not.toContain('withheld_no_voucher');
  });
});

describe('el pago al exterior cuya fecha se cambió', () => {
  it('toca el 609 en el mes en que quedó, igual en la hoja del mes y en lo que tocaría', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Publicidad de Fuera', null);
    const { value } = await k.cuadra.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 100_000, date: '2026-04-18', categoryOptionId: k.cat['contador']!, voucher: ncf('B17', 1) });
    const paid = await k.cuadra.debts.addPayment(value.debt.id, { accountId: k.acc['banco']!, amountMinor: 50_000, date: '2026-05-27', taxes: [{ taxId: k.tax['ret_isr_27']!, baseMinor: 50_000, amountMinor: 13_500 }] });
    await k.cuadra.transactions.update(paid.value.entry.transactionId!, { date: '2026-06-29' });
    for (const [month, due] of [['2026-05', false], ['2026-06', true]] as const) {
      const sheet = (await k.cuadra.fiscal.month(k.ws, month)).obligations.some((o) => o.key === '609');
      const told = (await k.cuadra.fiscal.outlook(k.ws, {}, month)).obligations.some((o) => o.key === '609');
      expect([month, sheet, told]).toEqual([month, due, due]);
    }
  });
});

describe('un IT-1 presentado cuyo saldo de antes cambia', () => {
  it('se dice aunque solo cambie el saldo a favor, y el mes anterior nunca se hubiera presentado', async () => {
    const k = await fiscalKit({ today: '2026-08-10', profile: { since: '2026-06', openingCreditMinor: 0 } });
    await k.buy(5_000_000, { who: await k.contact('Almacén Ficticio', '999000012'), date: '2026-06-10', voucher: ncf('B01', 1) });
    await k.sell(1_000_000, { date: '2026-07-10' });
    const it1 = async () => (await k.cuadra.fiscal.month(k.ws, '2026-07')).obligations.find((o) => o.key === 'it1')!;
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-07' });
    expect(await it1()).toMatchObject({ state: 'filed', changes: [] });
    await k.buy(100_000, { who: await k.contact('Otro Almacén', '999000013'), date: '2026-06-11', voucher: ncf('B01', 2) });
    expect(await it1()).toMatchObject({ state: 'filed', changes: [{ figure: 'newCreditMinor', before: 720_000, after: 738_000 }] });
  });
});

describe('anular algo de un papel unido', () => {
  // El mismo papel pagado en dos veces, cada mitad anotada con lo suyo antes de unirlas.
  const halves = async (o: { parts?: number } = {}) => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Almacén Ficticio', '999000012');
    const tips = [30_000, 50_000, 7_000].slice(0, o.parts ?? 2);
    const pays: Id[] = [];
    for (const [i, tipMinor] of tips.entries()) {
      pays.push(await k.buy(500_000, { who, voucher: ncf('B01', 1), date: `2026-06-1${i}` }));
      await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: pays[i]! })).id, { tipMinor, goodsMinor: 500_000, extra: { proportionalMinor: tipMinor / 10 } });
    }
    const id = (await voucherOf(k, { transactionId: pays[0]! })).id;
    await k.cuadra.vouchers.link(id, pays.slice(1).map((transactionId) => ({ transactionId })));
    const paper = async (voucherId = id) => {
      const v = await k.cuadra.vouchers.get(voucherId);
      return [v.tipMinor, v.goodsMinor, v.extra.proportionalMinor ?? 0];
    };
    const pack = async () => (await k.cuadra.fiscal.pack(k.ws, '2026-06')).purchases.map((p) => ({ tip: p.tipMinor, net: p.goodsMinor + p.servicesMinor, vat: p.vatMinor }));
    const clean = async () => expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
    return { k, who, pays, id, paper, pack, clean };
  };

  it('el papel se queda con lo del que sigue vivo, en la misma acción, y al restaurar vuelve igual', async () => {
    for (const [out, left] of [[1, [30_000, 500_000, 3_000]], [0, [50_000, 500_000, 5_000]]] as const) {
      const { k, pays, id, paper, pack, clean } = await halves();
      const before = [await paper(), await pack()];
      expect(before[0]).toEqual([80_000, 1_000_000, 8_000]);
      await k.cuadra.transactions.void(pays[out]!, 'Prueba');
      expect(await paper()).toEqual(left);
      expect(await pack()).toMatchObject([{ tip: left[0], net: 500_000 - left[0], vat: 90_000 }]);
      const [last] = (await k.cuadra.audit.list(k.ws, { limit: 1 })).items;
      expect(last).toMatchObject({ action: 'void' });
      expect(last!.changes).toContainEqual(expect.objectContaining({ entityId: id, path: 'tip_minor', old: 80_000, new: left[0] }));
      expect(last!.changes).toContainEqual(expect.objectContaining({ entityId: id, path: 'proportional_minor', old: 8_000, new: left[2] }));
      await clean();
      await k.cuadra.transactions.restore(pays[out]!);
      expect([await paper(), await pack()]).toEqual(before);
      await clean();
    }
  });

  it('anulados los dos no queda nada, y cada uno trae lo suyo al volver', async () => {
    const { k, pays, paper, clean } = await halves();
    for (const t of pays) await k.cuadra.transactions.void(t, 'Prueba');
    expect(await paper()).toEqual([0, 0, 0]);
    await k.cuadra.transactions.restore(pays[1]!);
    expect(await paper()).toEqual([50_000, 500_000, 5_000]);
    await k.cuadra.transactions.restore(pays[0]!);
    expect(await paper()).toEqual([80_000, 1_000_000, 8_000]);
    await clean();
  });

  it('en lote y deshaciendo el lote pasa lo mismo', async () => {
    const { k, pays, paper, clean } = await halves();
    const m = await k.cuadra.bulk.move({ workspaceId: k.ws, select: { ids: [pays[1]!] }, change: { op: 'void' }, dryRun: false });
    expect(await paper()).toEqual([30_000, 500_000, 3_000]);
    await k.cuadra.bulk.revert(m.auditActionId!);
    expect(await paper()).toEqual([80_000, 1_000_000, 8_000]);
    await clean();
  });

  it('anular y restaurar una captura entera también lo mueve', async () => {
    const { k, who, id, paper, clean } = await halves();
    const captured = await k.cuadra.batches.capture({
      workspaceId: k.ws, accountId: k.acc['banco']!, kind: 'expense', date: '2026-06-20',
      rows: [{ amount: 118_000, description: 'Resto de ejemplo', values: { [k.field.reference]: { type: 'text', value: ncf('B01', 1) }, [k.field.contact]: { type: 'list', optionId: who } } }],
    });
    if (captured.status !== 'saved') throw new Error(captured.status);
    const [row] = await k.driver.all<{ id: Id }>('SELECT id FROM transactions WHERE batch_id = ?', [captured.batchId]);
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: row!.id })).id, { tipMinor: 9_000 });
    await k.cuadra.vouchers.link(id, { transactionId: row!.id });
    expect((await paper())[0]).toBe(89_000);
    await k.cuadra.batches.void(captured.batchId, 'Prueba');
    expect((await paper())[0]).toBe(80_000);
    await k.cuadra.batches.restore(captured.batchId);
    expect((await paper())[0]).toBe(89_000);
    await clean();
  });

  it('cambiar de cuenta no le quita nada, y anular después el nuevo sí', async () => {
    const { k, pays, paper, clean } = await halves();
    const moved = (await k.cuadra.transactions.moveToAccount(pays[1]!, k.acc['caja']!)).value;
    expect(await paper()).toEqual([80_000, 1_000_000, 8_000]);
    await k.cuadra.transactions.void(moved.id, 'Prueba');
    expect(await paper()).toEqual([30_000, 500_000, 3_000]);
    await clean();
  });

  it('lo que se corrija mientras tanto se queda, y lo anulado vuelve encima', async () => {
    const { k, pays, id, paper } = await halves();
    await k.cuadra.transactions.void(pays[1]!, 'Prueba');
    await k.cuadra.vouchers.update(id, { tipMinor: 31_000 });
    await k.cuadra.transactions.restore(pays[1]!);
    expect((await paper())[0]).toBe(81_000);
  });

  it('separar lo anulado no lo resta dos veces, y al volver trae lo suyo', async () => {
    const { k, pays, id, paper, clean } = await halves();
    await k.cuadra.transactions.void(pays[1]!, 'Prueba');
    await k.cuadra.vouchers.unlink(id, { transactionId: pays[1]! });
    expect(await paper()).toEqual([30_000, 500_000, 3_000]);
    await k.cuadra.transactions.restore(pays[1]!);
    expect(await paper((await voucherOf(k, { transactionId: pays[1]! })).id)).toEqual([50_000, 500_000, 5_000]);
    await clean();
  });

  it('unir otra cosa con algo anulado dentro no lo devuelve ni lo pierde', async () => {
    const { k, who, pays, id, paper, clean } = await halves();
    await k.cuadra.transactions.void(pays[1]!, 'Prueba');
    const third = await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-18' });
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: third })).id, { tipMinor: 7_000 });
    await k.cuadra.vouchers.link(id, { transactionId: third });
    expect((await paper())[0]).toBe(37_000);
    await k.cuadra.transactions.restore(pays[1]!);
    expect((await paper())[0]).toBe(87_000);
    await clean();
  });

  it('una unión hecha sobre otra se reparte igual por dentro', async () => {
    const { k, who, pays, id, paper, clean } = await halves();
    // Lo ya unido (30 000 + 50 000) entra entero en un tercero que tenía su copia.
    const other = await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-18' });
    const top = (await voucherOf(k, { transactionId: other })).id;
    await k.cuadra.vouchers.update(top, { tipMinor: 7_000 });
    await k.cuadra.vouchers.link(top, { transactionId: pays[0]! });
    expect((await paper(top))[0]).toBe(87_000);
    expect(id).not.toBe(top);
    await k.cuadra.transactions.void(pays[1]!, 'Prueba');
    expect((await paper(top))[0]).toBe(37_000);
    await k.cuadra.transactions.void(pays[0]!, 'Prueba');
    expect((await paper(top))[0]).toBe(7_000);
    await k.cuadra.transactions.restore(pays[1]!);
    expect((await paper(top))[0]).toBe(57_000);
    await k.cuadra.transactions.restore(pays[0]!);
    expect((await paper(top))[0]).toBe(87_000);
    await clean();
  });

  it('separar el primero de tres le da lo suyo y deja lo de los otros dos', async () => {
    const { k, pays, id, paper, clean } = await halves({ parts: 3 });
    expect(await paper()).toEqual([87_000, 1_500_000, 8_700]);
    await k.cuadra.vouchers.unlink(id, { transactionId: pays[0]! });
    expect(await paper()).toEqual([57_000, 1_000_000, 5_700]);
    expect(await paper((await voucherOf(k, { transactionId: pays[0]! })).id)).toEqual([30_000, 500_000, 3_000]);
    await k.cuadra.transactions.void(pays[2]!, 'Prueba');
    expect(await paper()).toEqual([50_000, 500_000, 5_000]);
    await clean();
  });

  it('cambiarle el número a una mitad saca del papel lo que puso', async () => {
    const { k, pays, paper, clean } = await halves();
    await k.cuadra.transactions.update(pays[1]!, { values: { [k.field.reference]: { type: 'text', value: ncf('B01', 2) } } });
    expect(await paper()).toEqual([30_000, 500_000, 3_000]);
    await clean();
  });

  it('una mitad que cambió de cuenta sigue siendo suya: se lleva lo suyo al separarla o cambiarle el número', async () => {
    for (const parts of [2, 3]) {
      for (const moved of [0, 1]) {
        for (const leave of ['separar', 'número'] as const) {
          const { k, pays, id, paper, clean } = await halves({ parts });
          const whole = await paper();
          // Suelta o en lote: es la misma herencia.
          if (leave === 'separar') await k.cuadra.transactions.moveToAccount(pays[moved]!, k.acc['caja']!);
          else await k.cuadra.bulk.move({ workspaceId: k.ws, select: { ids: [pays[moved]!] }, change: { op: 'account', accountId: k.acc['caja']! }, dryRun: false });
          const tx = (await k.driver.get<{ id: Id }>("SELECT id FROM transactions WHERE workspace_id = ? AND account_id = ? AND status = 'active' AND kind = 'expense'", [k.ws, k.acc['caja']!]))!.id;
          const own = moved === 0 ? [30_000, 500_000, 3_000] : [50_000, 500_000, 5_000];
          if (leave === 'separar') await k.cuadra.vouchers.unlink(id, { transactionId: tx });
          else await k.cuadra.transactions.update(tx, { values: { [k.field.reference]: { type: 'text', value: ncf('B01', 2) } } });
          const mine = (await voucherOf(k, { transactionId: tx })).id;
          const rest = (await voucherOf(k, { transactionId: pays[1 - moved]! })).id;
          expect([parts, moved, leave, await paper(mine)]).toEqual([parts, moved, leave, own]);
          expect([parts, moved, leave, await paper(rest)]).toEqual([parts, moved, leave, whole.map((x, i) => x - own[i]!)]);
          await clean();
        }
      }
    }
  });

  it('anular la que cambió de cuenta saca lo suyo, y anular la otra no se lo lleva', async () => {
    for (const moved of [0, 1]) {
      const { k, pays, paper, clean } = await halves();
      const tx = (await k.cuadra.transactions.moveToAccount(pays[moved]!, k.acc['caja']!)).value.id;
      const own = moved === 0 ? [30_000, 500_000, 3_000] : [50_000, 500_000, 5_000];
      const other = moved === 0 ? [50_000, 500_000, 5_000] : [30_000, 500_000, 3_000];
      await k.cuadra.transactions.void(pays[1 - moved]!, 'Prueba');
      expect(await paper((await voucherOf(k, { transactionId: tx })).id)).toEqual(own);
      await k.cuadra.transactions.restore(pays[1 - moved]!);
      await k.cuadra.transactions.void(tx, 'Prueba');
      expect(await paper((await voucherOf(k, { transactionId: pays[1 - moved]! })).id)).toEqual(other);
      await clean();
    }
  });

  it('un cargo anulado sale del papel que comparte con un pago de contado', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio', '999000012');
    const { value } = await k.cuadra.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 118_000, date: '2026-06-10', categoryOptionId: k.cat['mercancia']!, voucher: ncf('B01', 1) });
    const cash = await k.buy(200_000, { who, voucher: ncf('B01', 1), date: '2026-06-11' });
    await k.cuadra.vouchers.update((await voucherOf(k, { debtEntryId: value.entry.id })).id, { tipMinor: 5_000 });
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: cash })).id, { tipMinor: 2_000 });
    const id = (await voucherOf(k, { transactionId: cash })).id;
    await k.cuadra.vouchers.link(id, { debtEntryId: value.entry.id });
    await k.cuadra.debts.voidEntry(value.entry.id);
    expect((await k.cuadra.vouchers.get(id)).tipMinor).toBe(2_000);
    expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
  });

  it('con el mes del papel cerrado no se puede: lo declarado no cambia', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Almacén Ficticio', '999000012');
    const a = await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-10' });
    const b = await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-07-02' });
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: a })).id, { tipMinor: 30_000 });
    await k.cuadra.vouchers.update((await voucherOf(k, { transactionId: b })).id, { tipMinor: 50_000 });
    const id = (await voucherOf(k, { transactionId: a })).id;
    await k.cuadra.vouchers.link(id, { transactionId: b });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    await expect(k.cuadra.transactions.void(b, 'Prueba')).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'period_closed');
    const dry = await k.cuadra.bulk.move({ workspaceId: k.ws, select: { ids: [b] }, change: { op: 'void' }, dryRun: true });
    expect(dry.value).toMatchObject({ changed: 0, skipped: [{ reason: 'period_closed', count: 1 }] });
    expect((await k.cuadra.vouchers.get(id)).tipMinor).toBe(80_000);
  });
});

describe('si en el mes se retuvo ISR a alguien, el mes pide el IR-17', () => {
  const retained = async (profile: Parameters<typeof fiscalKit>[0]) => {
    const k = await fiscalKit({ today: '2026-07-06', ...profile });
    await k.buy(1_000_000, { who: await k.contact('Persona Ficticia', '00199999990'), voucher: ncf('B01', 1), category: 'contador', taxes: ['itbis_18', 'ret_isr_10'] });
    return k;
  };
  const natural = { person: 'natural', soleProprietor: false, size: null } as const;

  it.each([
    ['persona física que no es único dueño', natural],
    ['persona física en el RST', { ...natural, regime: 'rst_income' }],
    ['sin régimen', { ...natural, regime: 'none' }],
  ] as const)('%s: en el mes, los plazos, los avisos, el cierre y la cartera', async (_name, profile) => {
    const k = await retained({ profile });
    const c = k.cuadra;
    expect((await month(k, '2026-06')).obligations.map((o) => o.key)).toContain('ir17');
    expect((await c.fiscal.outlook(k.ws, {}, '2026-06')).obligations.map((o) => o.key)).toContain('ir17');
    expect(await c.fiscal.nextDue(k.ws)).toMatchObject({ key: 'ir17', period: '2026-06', dueDate: '2026-07-10' });
    expect(await c.fiscal.monthToFile(k.ws)).toBe('2026-06');
    const filing = (items: ReadonlyArray<{ kind: string; facts: Record<string, unknown> }>) => items.flatMap((i) => (i.kind === 'filing_due' ? [`${String(i.facts['obligation'])}:${String(i.facts['period'])}`] : []));
    expect(filing(await c.attention.list(k.ws))).toContain('ir17:2026-06');
    expect(filing((await c.attention.closing(k.ws, { from: null, to: '2026-06-30' })).items)).toContain('ir17:2026-06');
    const [row] = await c.clients.portfolio('2026-06');
    expect(row!.next).toMatchObject({ key: 'ir17', period: '2026-06' });
    // Presentado, deja de pedirse.
    await c.fiscal.file(k.ws, { obligation: 'ir17', period: '2026-06' });
    expect(filing(await c.attention.list(k.ws))).not.toContain('ir17:2026-06');
    expect((await c.fiscal.nextDue(k.ws))?.key).not.toBe('ir17');
  });

  it('sin retener nada no se le pide, ni con la retención anulada', async () => {
    const k = await fiscalKit({ today: '2026-07-06', profile: natural });
    const id = await k.buy(1_000_000, { who: await k.contact('Persona Ficticia', '00199999990'), voucher: ncf('B01', 1), category: 'contador', taxes: ['itbis_18', 'ret_itbis_100'] });
    expect((await month(k, '2026-06')).obligations.map((o) => o.key)).not.toContain('ir17');
    await k.cuadra.transactions.update(id, { amountMinor: 900_000, taxes: [{ taxId: k.tax['itbis_18']!, baseMinor: 1_000_000, amountMinor: 180_000 }, { taxId: k.tax['ret_itbis_100']!, baseMinor: 180_000, amountMinor: 180_000 }, { taxId: k.tax['ret_isr_10']!, baseMinor: 1_000_000, amountMinor: 100_000 }] });
    expect((await month(k, '2026-06')).obligations.map((o) => o.key)).toContain('ir17');
    await k.cuadra.transactions.void(id, 'Prueba');
    expect((await month(k, '2026-06')).obligations.map((o) => o.key)).not.toContain('ir17');
    expect((await k.cuadra.fiscal.nextDue(k.ws))?.key).not.toBe('ir17');
  });

  it('dicho «no me toca» sin nada retenido, vuelve a pedirse al retener', async () => {
    const k = await fiscalKit({ today: '2026-07-06', profile: natural });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'ir17', period: '2026-06', status: 'not_applicable' });
    await k.buy(500_000, { who: await k.contact('Otra Persona', '00199999982'), voucher: ncf('B01', 2), category: 'contador', taxes: ['itbis_18', 'ret_isr_10'], date: '2026-06-20' });
    expect((await month(k, '2026-06')).obligations.find((o) => o.key === 'ir17')?.state).toBe('pending');
    expect(await k.cuadra.fiscal.nextDue(k.ws)).toMatchObject({ key: 'ir17', period: '2026-06' });
  });
});

describe('con el mes cerrado, un comprobante no se anula ni con motivo', () => {
  const closedPaper = async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Almacén Ficticio', '999000012');
    const tx = await k.buy(500_000, { who, voucher: ncf('B01', 1), date: '2026-06-10' });
    const id = (await voucherOf(k, { transactionId: tx })).id;
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    return { k, id, tx };
  };

  it('se niega y el IT-1 de ese mes no se mueve', async () => {
    const { k, id } = await closedPaper();
    const before = await boxes(k, '2026-06', '2', '25');
    // Y dice por qué: el día no lo escribió nadie, es el mes en que ese papel se informa.
    await expect(k.cuadra.vouchers.void(id, { reason: 'Deshacer' })).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'period_closed' && e.details?.['reason'] === 'paper' && e.details['month'] === '2026-06');
    expect(await boxes(k, '2026-06', '2', '25')).toEqual(before);
    expect((await k.cuadra.vouchers.get(id)).voidedAt).toBeNull();
  });

  it('con el mes reabierto sí', async () => {
    const { k, id } = await closedPaper();
    await k.cuadra.closings.reopen((await k.cuadra.closings.current(k.ws))!.id, 'Prueba');
    await k.cuadra.vouchers.void(id, { reason: 'Deshacer' });
    expect((await k.cuadra.vouchers.get(id)).voidedAt).not.toBeNull();
  });

  it('el de un cargo, informado en un mes abierto, se sigue deshaciendo', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Almacén Ficticio', '999000012');
    const { value } = await k.cuadra.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 118_000, date: '2026-06-10', categoryOptionId: k.cat['mercancia']!, taxes: [{ taxId: k.tax['itbis_18']! }] });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    // Un papel que llega tarde se informa en el mes en que se anota: su «Deshacer» tiene que seguir funcionando.
    const { value: paper } = await k.cuadra.vouchers.attach({ debtEntryId: value.entry.id }, { number: ncf('B01', 7), docDate: '2026-07-02' });
    expect(paper.reportMonth).toBe('2026-07');
    await k.cuadra.vouchers.void(paper.id, { reason: 'Deshacer' });
    expect((await k.cuadra.vouchers.get(paper.id)).voidedAt).not.toBeNull();
  });

  it('las facturas propias se emiten y se anulan como antes, y su número va al 608', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Cliente Ficticio', '999000012');
    const make = async (issueDate: IsoDate, fiscalNumber: string) => {
      const draft = (await k.cuadra.invoices.create({ workspaceId: k.ws, contactId: who, issueDate, categoryOptionId: k.cat['ventas']!, fiscalNumber, lines: [{ description: 'Artículo', unitPriceMinor: 100_000, taxId: k.tax['itbis_18']! }] })).value;
      return (await k.cuadra.invoices.issue(draft.id)).value;
    };
    const old = await make('2026-06-10', ncf('B01', 1));
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    await expect(k.cuadra.invoices.void(old.id, { reason: 'Prueba', code: 5 })).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'period_closed');
    const now = await make('2026-07-02', ncf('B01', 2));
    await k.cuadra.invoices.void(now.id, { reason: 'Prueba', code: 5 });
    await k.cuadra.fiscal.voidUnused(k.ws, { from: ncf('B01', 3), to: ncf('B01', 4), date: '2026-07-10', code: 4 });
    const f608 = await k.cuadra.fiscal.preview(k.ws, '608', '2026-07');
    expect(f608.lines.map((l) => l.columns[0])).toEqual([ncf('B01', 2), ncf('B01', 3), ncf('B01', 4)]);
    expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
  });
});

describe('608: una factura anulada sin motivo', () => {
  const setup = async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Cliente Ficticio', '999000012');
    const make = async (fiscalNumber: string) => {
      const draft = (await k.cuadra.invoices.create({ workspaceId: k.ws, contactId: who, issueDate: '2026-07-02', categoryOptionId: k.cat['ventas']!, fiscalNumber, lines: [{ description: 'Artículo', unitPriceMinor: 100_000, taxId: k.tax['itbis_18']! }] })).value;
      return (await k.cuadra.invoices.issue(draft.id)).value;
    };
    const fine = await make(ncf('B01', 1));
    const lacking = await make(ncf('B01', 2));
    await k.cuadra.invoices.void(fine.id, { reason: 'Prueba', code: 5 });
    await k.cuadra.invoices.void(lacking.id, { reason: 'Prueba' });
    return { k, lacking };
  };

  it('dice cuál es, deja ponérselo y entre tanto saca el resto en borrador', async () => {
    const { k, lacking } = await setup();
    const before = await k.cuadra.fiscal.preview(k.ws, '608', '2026-07');
    expect(before.text).toBeNull();
    expect(before.problems.filter((p) => p.severity === 'blocks')).toMatchObject([{ code: 'void_code_missing', ref: { type: 'invoice', id: lacking.id } }]);
    expect(before.draft?.split('\r\n').slice(1)).toEqual([`${ncf('B01', 1)}|20260720|05`]);

    const voucher = before.problems.find((p) => p.severity === 'blocks')!.id!;
    await expect(k.cuadra.vouchers.void(voucher, { code: 11 })).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'invalid_amount');
    expect((await k.cuadra.vouchers.void(voucher, { code: 6 })).value).toMatchObject({ voidCode: 6, voidReason: 'Prueba' });
    // Ya completo, anularlo otra vez es lo de siempre.
    await expect(k.cuadra.vouchers.void(voucher, { reason: 'Otra', code: 6 })).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'already_voided');
    const after = await k.cuadra.fiscal.preview(k.ws, '608', '2026-07');
    expect(after.draft).toBeUndefined();
    expect(after.text?.split('\r\n').slice(1)).toEqual([`${ncf('B01', 1)}|20260720|05`, `${ncf('B01', 2)}|20260720|06`]);
    expect((await k.cuadra.audit.forEntity('voucher', voucher))[0]).toMatchObject({ message: 'audit.voucher.void_code' });
    expect((await k.cuadra.integrity.verify(k.ws)).problems).toEqual([]);
  });

  it('con su mes cerrado no se pone', async () => {
    const { k } = await setup();
    const voucher = (await k.cuadra.fiscal.preview(k.ws, '608', '2026-07')).problems.find((p) => p.severity === 'blocks')!.id!;
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-07-19' });
    await expect(k.cuadra.vouchers.void(voucher, { code: 6 })).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'period_closed');
  });
});

describe('una compra que pasó a otra cuenta', () => {
  it('no vuelve con la nueva viva: en el 606 y en el IT-1 sigue una sola vez', async () => {
    const k = await fiscalKit({ today: '2026-07-06' });
    const old = await k.buy(500_000, { who: await k.contact('Almacén Ficticio', '999000012'), voucher: ncf('B01', 1) });
    await k.cuadra.transactions.moveToAccount(old, k.acc['caja']!);
    const before = await boxes(k, '2026-06', '2', '25');
    await expect(k.cuadra.transactions.restore(old)).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'movement_moved');
    expect((await file(k, '2026-06')).lines).toHaveLength(1);
    expect(await boxes(k, '2026-06', '2', '25')).toEqual(before);
  });
});

describe('con el mes del papel cerrado, el movimiento de un mes abierto no cambia lo declarado', () => {
  const late = async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const tx = await k.buy(500_000, { who: await k.contact('Almacén Ficticio', '999000012'), date: '2026-06-10' });
    const { value: paper } = await k.cuadra.vouchers.attach({ transactionId: tx }, { number: ncf('B01', 1), docDate: '2026-05-20' });
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-05-31' });
    const declared = async () => [(await file(k, '2026-05')).lines.map((l) => l.columns), await boxes(k, '2026-05', '2', '25')];
    return { k, tx, paper, declared };
  };
  const closed = (e: unknown) => isDomainError(e) && e.code === 'period_closed' && e.details?.['reason'] === 'paper' && e.details['month'] === '2026-05';

  it('ni el monto, ni los impuestos, ni anularlo: el 606 de ese mes se queda como estaba', async () => {
    const { k, tx, paper, declared } = await late();
    const c = k.cuadra;
    const before = await declared();
    const taxes = [{ taxId: k.tax['itbis_18']!, baseMinor: 500_000, amountMinor: 50_000 }];
    await expect(c.transactions.update(tx, { taxes })).rejects.toSatisfy(closed);
    await expect(c.transactions.update(tx, { amountMinor: 700_000 })).rejects.toSatisfy(closed);
    await expect(c.transactions.void(tx, 'Prueba')).rejects.toSatisfy(closed);
    await expect(c.vouchers.update(paper.id, { tipMinor: 1_000 })).rejects.toSatisfy((e) => isDomainError(e) && e.code === 'period_closed');
    for (const change of [{ op: 'void' }, { op: 'taxes', taxIds: [] }] as const) {
      expect((await c.bulk.move({ workspaceId: k.ws, select: { ids: [tx] }, change })).value).toMatchObject({ changed: 0, skipped: [{ reason: 'period_closed', ids: [tx] }] });
    }
    expect(await declared()).toEqual(before);
    expect((await c.relations.of({ type: 'movement', id: tx })).locks).toContainEqual(expect.objectContaining({ op: 'void', code: 'period_closed', paperMonth: '2026-05' }));
  });

  it('lo que no está declarado sí cambia, y reabriendo el mes, todo', async () => {
    const { k, tx } = await late();
    await k.cuadra.transactions.update(tx, { description: 'Con otro nombre', date: '2026-06-11' });
    await k.cuadra.closings.reopen((await k.cuadra.closings.current(k.ws))!.id, 'Prueba');
    await k.cuadra.transactions.update(tx, { amountMinor: 700_000 });
    await k.cuadra.transactions.void(tx, 'Prueba');
  });
});
