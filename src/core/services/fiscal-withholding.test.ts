import { describe, expect, it } from 'vitest';
import { fiscalKit, ncf, type FiscalKit } from '../../test/fiscalKit';

const month = (k: FiscalKit, m = '2026-08') => k.cuadra.fiscal.month(k.ws, m);
const box = async (k: FiscalKit, number: string, m = '2026-08') => (await month(k, m)).vat.sheet.boxes.find((b) => b.box === number)!.amountMinor;
const issuesOf = async (k: FiscalKit, code: string, m = '2026-08') => (await month(k, m)).issues.filter((i) => i.code === code);
const voucherOf = async (k: FiscalKit, id: string) => (await k.cuadra.vouchers.list(k.ws, { target: { transactionId: id } }))[0]!;
const august = () => fiscalKit({ today: '2026-09-10' });

describe('todo el ITBIS retenido a una sociedad: en qué casilla del IT-1 va', () => {
  it('se pregunta, y con la respuesta entra en su casilla y se paga', async () => {
    const k = await august();
    const guard = await k.contact('Vigilantes Inventados SRL', '999000012');
    const id = await k.buy(5_000_000, { who: guard, voucher: ncf('B01', 1), date: '2026-08-05', category: 'contador', taxes: ['itbis_18', 'ret_itbis_100'] });
    const voucher = await voucherOf(k, id);
    expect(await issuesOf(k, 'withholding_box')).toMatchObject([{ fix: { do: 'set_withholding_box', voucherId: voucher.id }, contact: { id: guard } }]);
    expect(await box(k, '42')).toBe(0);

    await k.cuadra.vouchers.update(voucher.id, { extra: { withholdingBox: 42 } });
    expect(await issuesOf(k, 'withholding_box')).toEqual([]);
    expect([await box(k, '42'), await box(k, '51'), (await month(k)).vat.totalMinor]).toEqual([5_000_000, 900_000, 900_000]);
  });

  it('lo dicho de un suplidor vale para sus otras compras, también la de una cédula del RST', async () => {
    const k = await august();
    const who = await k.contact('Persona del RST', '00199999990');
    const first = await k.buy(100_000, { who, voucher: ncf('B01', 1), date: '2026-08-05', category: 'contador', taxes: ['itbis_18', 'ret_itbis_100'] });
    expect(await box(k, '39')).toBe(100_000);
    await k.cuadra.vouchers.update((await voucherOf(k, first)).id, { extra: { withholdingBox: 44 } });
    await k.buy(50_000, { who, voucher: ncf('B01', 2), date: '2026-08-06', category: 'contador', taxes: ['itbis_18', 'ret_itbis_100'] });
    expect([await box(k, '39'), await box(k, '44')]).toEqual([0, 150_000]);
  });

  it('los centavos de redondear factura a factura no dejan la casilla 60 por debajo del 606', async () => {
    const k = await august();
    const who = await k.contact('Persona Ficticia', '00199999990');
    for (const n of [1, 2]) await k.buy(100_003, { who, voucher: ncf('B01', n), date: '2026-08-05', category: 'contador', taxes: ['itbis_18', 'ret_itbis_100'] });
    const { vat } = await month(k);
    expect([await box(k, '60'), vat.withholdingToPayMinor]).toEqual([36_002, 36_002]);
    expect(vat.sheet.checks.map((c) => c.code)).toEqual(['withheld_rounded']);
  });
});

describe('la hoja del IT-1 que no cuadra', () => {
  it('sale también por arreglar, con lo que la hoja dice', async () => {
    const k = await august();
    const id = await k.sell(100_000, { voucher: ncf('B02', 1), date: '2026-08-05' });
    await k.cuadra.transactions.update(id, { amountMinor: 115_000, taxes: [{ taxId: k.tax['itbis_18']!, baseMinor: 100_000, amountMinor: 15_000 }] });
    expect((await month(k)).vat.sheet.checks.map((c) => c.code)).toContain('charged_differs');
    expect(await issuesOf(k, 'it1_check')).toMatchObject([{ fix: { do: 'review_sheet' }, data: { check: 'charged_differs' } }]);
  });
});

describe('un mes cerrado', () => {
  it('dice hasta dónde está cerrado, para enseñarlo con candado', async () => {
    const k = await august();
    expect((await month(k)).closedThrough).toBeNull();
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-08-31' });
    expect((await month(k)).closedThrough).toBe('2026-08-31');
  });
});

describe('lo que retiene la tarjeta', () => {
  it('se pregunta cuánto, se propone el 2 % de lo cobrado y va en la casilla 27 del Anexo A', async () => {
    const k = await august();
    const customer = await k.contact('Cliente Ficticio', '999000020');
    await k.sell(10_000_000, { who: customer, voucher: ncf('B01', 1), date: '2026-08-05', pay: 'tarjeta_credito' });
    expect(await issuesOf(k, 'card_withheld')).toMatchObject([{ fix: { do: 'card_withheld', suggestedMinor: 236_000 }, totalMinor: 11_800_000 }]);
    expect((await month(k)).vat.totalMinor).toBe(1_800_000);

    expect((await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', 236_000)).value).toBeNull();
    const after = await month(k);
    expect([after.vat.sheet.annex.find((b) => b.box === 'A27')!.amountMinor, after.vat.withheldMinor, after.vat.totalMinor]).toEqual([236_000, 236_000, 1_564_000]);
    expect(await issuesOf(k, 'card_withheld')).toEqual([]);
    // Cero también es una respuesta; sin contestar, vuelve a preguntarse.
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', 0);
    expect(await issuesOf(k, 'card_withheld')).toEqual([]);
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', null);
    expect(await issuesOf(k, 'card_withheld')).toHaveLength(1);
  });

  it('con el mes cerrado ya no cambia: movería su IT-1 y el saldo de los que siguen', async () => {
    const k = await august();
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', 236_000);
    // Cerrado a mitad de mes, el estado de cuenta de la tarjeta todavía no ha llegado.
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-08-15' });
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', 240_000);
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-08-31' });
    const before = (await month(k)).vat;
    for (const amount of [1, 0, null]) await expect(k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', amount)).rejects.toMatchObject({ code: 'period_closed', details: { throughDate: '2026-08-31' } });
    expect((await month(k)).vat).toEqual(before);
    // Lo mismo que había no es un cambio, y el mes siguiente sigue abierto.
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-08', 240_000);
    await k.cuadra.fiscal.setCardWithheld(k.ws, '2026-09', 5_000);
  });
});

describe('pagos al exterior', () => {
  const abroad = async (date: string, tax: string) => {
    const k = await fiscalKit({ today: '2026-09-10' });
    const who = await k.contact('Foreign Cloud Inc');
    const id = await k.buy(1_000_000, { who, voucher: ncf('B17', 1), date, category: 'contador', taxes: [tax] });
    return { k, who, id, voucher: await voucherOf(k, id) };
  };
  const boxes = async (k: FiscalKit, m: string) => (await k.cuadra.fiscal.ir17(k.ws, m))!.boxes.filter((b) => b.from === 'entries' && b.amountMinor !== 0).map((b) => [b.box, b.amountMinor]);

  it('el 609 pide país, servicio y número fiscal desde el pendiente, y con ellos sale', async () => {
    const { k, who, voucher } = await abroad('2026-08-12', 'ret_isr_27');
    expect(await issuesOf(k, 'file_blocked')).toMatchObject([{ fix: { do: 'voucher_data', voucherId: voucher.id }, data: { form: '609' } }]);
    await k.cuadra.vouchers.update(voucher.id, { extra: { foreign: { country: '840', serviceDetail: 84, related: false } } });
    await k.cuadra.contacts.update(who, { taxId: { kind: 'passport', value: 'US123456' } });
    expect((await k.cuadra.fiscal.preview(k.ws, '609', '2026-08')).text).toContain('Foreign Cloud Inc|2|US123456|840|8|84|0|B1700000001|');
  });

  it.each([
    ['2026-08-12', 84, undefined, 'ret_isr_15', '22'],
    ['2026-08-12', 31, 'digital', 'ret_isr_15', '23'],
    ['2026-08-12', 31, undefined, 'ret_isr_27', '10'],
    ['2026-06-12', 84, undefined, 'ret_isr_27', '10'],
  ] as const)('pagado el %s con el detalle %i (%s, %s) va en la casilla %s del IR-17', async (date, serviceDetail, concept, tax, expected) => {
    const { k, voucher } = await abroad(date, tax);
    await k.cuadra.vouchers.update(voucher.id, { extra: { foreign: { country: '840', serviceDetail, related: false, ...(concept === undefined ? {} : { concept }) } } });
    const m = date.slice(0, 7);
    expect(await boxes(k, m)).toEqual([[expected, tax === 'ret_isr_27' ? 270_000 : 150_000]]);
    expect((await k.cuadra.fiscal.ir17(k.ws, m))!.checks).toEqual([]);
  });

  it('el 606 sale con la línea del B17 sin columnas de retención: ningún tipo admite el 27 %', async () => {
    const { k } = await abroad('2026-06-12', 'ret_isr_27');
    const file = await k.cuadra.fiscal.preview(k.ws, '606', '2026-06');
    expect(file.problems.filter((p) => p.severity === 'blocks')).toEqual([]);
    expect([file.lines[0]!.columns[16], file.lines[0]!.columns[17]]).toEqual(['', '']);
    expect(file.totals).toMatchObject({ isrWithheldMinor: 0 });
  });
});

describe('retener a quien factura con e-CF', () => {
  it('desde el 16 de septiembre de 2026 avisa de la retención entre sociedades, sin frenar nada', async () => {
    const k = await fiscalKit({ today: '2026-11-10' });
    const firm = await k.contact('Consultores Ficticios SRL', '999000012');
    const id = await k.buy(1_000_000, { who: firm, voucher: 'E310000000005', date: '2026-10-05', category: 'contador', taxes: ['itbis_18', 'ret_itbis_30'] });
    await k.buy(1_000_000, { who: firm, voucher: ncf('B01', 1), date: '2026-10-06', category: 'contador', taxes: ['itbis_18', 'ret_itbis_30'] });
    expect(await issuesOf(k, 'withheld_ecf', '2026-10')).toMatchObject([{ ref: { type: 'movement', id }, fix: { do: 'edit_tax' } }]);
  });
});

describe('ITBIS que no es el 18 % del total', () => {
  it('escrito como lo trae la factura, con la propina aparte, sale así en el 606 y sin avisos', async () => {
    const k = await august();
    const who = await k.contact('Restaurante Ficticio SRL', '999000012');
    const id = await k.buy(110_000, { who, voucher: ncf('B01', 1), date: '2026-08-05', category: 'contador', taxes: [] });
    await k.cuadra.transactions.update(id, { amountMinor: 128_000, taxes: [{ taxId: k.tax['itbis_18']!, baseMinor: 100_000, amountMinor: 18_000 }] });
    await k.cuadra.vouchers.update((await voucherOf(k, id)).id, { tipMinor: 10_000 });
    const [line] = (await k.cuadra.fiscal.preview(k.ws, '606', '2026-08')).lines;
    expect(line!.columns).toEqual(expect.arrayContaining(['1000.00', '180.00', '100.00']));
    expect(await issuesOf(k, 'vat_unusual')).toEqual([]);
  });
});

describe('números que ya estaban usados', () => {
  it('no se anulan, y se dice cuáles y en qué están', async () => {
    const k = await august();
    const id = await k.sell(1_000, { voucher: ncf('B02', 2), date: '2026-08-05' });
    const { value } = await k.cuadra.fiscal.voidUnused(k.ws, { from: ncf('B02', 2), to: ncf('B02', 3), date: '2026-08-20', code: 5 });
    expect(value).toEqual({ count: 1, used: [{ number: ncf('B02', 2), voided: false, ref: { type: 'movement', id } }] });
    expect((await k.cuadra.fiscal.voidUnused(k.ws, { from: ncf('B02', 2), to: ncf('B02', 2), date: '2026-08-20', code: 5 })).value.count).toBe(0);
  });
});

describe('poner el tipo de gasto a una categoría', () => {
  it('se dice antes cuántos movimientos pasarían a pedir comprobante', async () => {
    const k = await fiscalKit({ today: '2026-09-10' });
    const option = k.cat['transporte'] ?? k.cat['comida']!;
    const category = Object.keys(k.cat).find((key) => k.cat[key] === option)!;
    await k.buy(100_00, { category, taxes: [] });
    await k.buy(200_00, { category, taxes: [] });
    // Uno con comprobante ya no lo pide, y otro con ITBIS ya lo pedía.
    await k.buy(300_00, { category, taxes: [], voucher: ncf('B01', 9) });
    await k.buy(400_00, { category });
    await expect(k.cuadra.fiscal.newReceipts(k.ws, [option])).resolves.toBe(2);
    await k.cuadra.fiscal.setCategory(option, { purchaseType: 2 });
    await expect(k.cuadra.fiscal.newReceipts(k.ws, [option])).resolves.toBe(0);
  });
});
