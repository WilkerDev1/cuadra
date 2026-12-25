// Lo que se hace y se deshace desde Impuestos, y lo que se enseña de lo ya declarado, sobre un libro de verdad. RNC,
// nombres y números inventados.
import { describe, expect, it } from 'vitest';
import { fiscalKit, ncf, OWN, type FiscalKit } from '../../test/fiscalKit';
import { isDomainError } from '../../core';
import { attachEcfUndoable, attachNumberUndoable, taxIdUndoable } from './actions';
import { heldIsr } from './model';

const OTHER = '101000001';
const xml = (total: string, vat: string) =>
  `<?xml version="1.0" encoding="utf-8"?><ECF><Encabezado><Version>1.0</Version><IdDoc><TipoeCF>31</TipoeCF><eNCF>E310000000001</eNCF><TipoIngresos>01</TipoIngresos><TipoPago>1</TipoPago></IdDoc><Emisor><RNCEmisor>${OTHER}</RNCEmisor><RazonSocialEmisor>Almacén Ficticio SRL</RazonSocialEmisor><FechaEmision>05-06-2026</FechaEmision></Emisor><Comprador><RNCComprador>${OWN}</RNCComprador></Comprador><Totales><MontoGravadoTotal>10000.00</MontoGravadoTotal><MontoGravadoI1>10000.00</MontoGravadoI1><ITBIS1>18</ITBIS1><TotalITBIS>${vat}</TotalITBIS><TotalITBIS1>${vat}</TotalITBIS1><MontoTotal>${total}</MontoTotal></Totales></Encabezado><DetallesItems><Item><NumeroLinea>1</NumeroLinea><IndicadorFacturacion>1</IndicadorFacturacion><NombreItem>Artículo de ejemplo</NombreItem><IndicadorBienoServicio>1</IndicadorBienoServicio><CantidadItem>1</CantidadItem><PrecioUnitarioItem>10000.00</PrecioUnitarioItem><MontoItem>10000.00</MontoItem></Item></DetallesItems></ECF>`;

const paper = async (k: FiscalKit, id: string) => {
  const tx = await k.cuadra.transactions.get(id);
  return { taxes: tx.taxes.length, number: tx.values[k.field.reference] ?? null };
};

describe('poner un número desde «Arreglar»', () => {
  it('dice que ya está en otro movimiento, en una compra a crédito como en un gasto, y se puede quitar', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio', OTHER);
    await k.buy(100_000, { who, date: '2026-06-05', voucher: ncf('B01', 7) });
    const { value } = await k.cuadra.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 118_000, date: '2026-06-06' });
    const target = { debtEntryId: value.entry.id };
    const put = (number: string) => attachNumberUndoable(k.cuadra, target, number, k.field.reference, 'Deshecho');

    const twice = await put(ncf('B01', 7));
    expect(twice.repeated).toBe(true);
    await twice.undo();
    expect((await put(ncf('B01', 8))).repeated).toBe(false);

    const cash = await k.buy(100_000, { who, date: '2026-06-07' });
    expect((await attachNumberUndoable(k.cuadra, { transactionId: cash }, ncf('B01', 7), k.field.reference, 'Deshecho')).repeated).toBe(true);
  });
});

describe('deshacer un comprobante electrónico', () => {
  it('quita también los impuestos que puso', async () => {
    const k = await fiscalKit();
    const id = await k.buy(1_180_000, { taxes: [], date: '2026-06-05' });
    const before = await paper(k, id);
    const undo = await attachEcfUndoable(k.cuadra, k.ws, { transactionId: id }, xml('11800.00', '1800.00'), k.field.reference, 'Deshecho');
    expect(await paper(k, id)).toMatchObject({ taxes: 1 });
    await undo();
    expect(await paper(k, id)).toEqual(before);
  });
  it('lo que ya llevaba impuestos puestos a mano no se toca', async () => {
    const k = await fiscalKit();
    const id = await k.buy(1_000_000, { date: '2026-06-05' });
    const undo = await attachEcfUndoable(k.cuadra, k.ws, { transactionId: id }, xml('11800.00', '1800.00'), k.field.reference, 'Deshecho');
    await undo();
    expect((await paper(k, id)).taxes).toBe(1);
  });
});

describe('deshacer un comprobante electrónico con el mes ya cerrado', () => {
  const code = async (p: Promise<unknown>) => p.then(() => null, (e: unknown) => (isDomainError(e) ? e.code : e));

  it('de un movimiento, se niega y lo dice: el comprobante sigue donde se declaró', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const id = await k.buy(1_180_000, { taxes: [], date: '2026-06-05' });
    const undo = await attachEcfUndoable(k.cuadra, k.ws, { transactionId: id }, xml('11800.00', '1800.00'), k.field.reference, 'Deshecho');
    const before = await paper(k, id);
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    expect(await code(undo())).toBe('period_closed');
    expect(await paper(k, id)).toEqual(before);
  });
  it('de un cargo a crédito, también: anular el papel movería el IT-1 cerrado', async () => {
    const k = await fiscalKit({ today: '2026-07-20' });
    const who = await k.contact('Almacén Ficticio', OTHER);
    const { value } = await k.cuadra.debts.chargeContact({ workspaceId: k.ws, side: 'owe', contactId: who, amountMinor: 1_180_000, date: '2026-06-05', categoryOptionId: k.cat['mercancia']!, taxes: [{ taxId: k.tax['itbis_18']! }] });
    const target = { debtEntryId: value.entry.id };
    const undo = await attachEcfUndoable(k.cuadra, k.ws, target, xml('11800.00', '1800.00'), k.field.reference, 'Deshecho');
    await k.cuadra.closings.close(k.ws, { throughDate: '2026-06-30' });
    expect(await code(undo())).toBe('period_closed');
    expect((await k.cuadra.vouchers.list(k.ws, { target }))[0]).toMatchObject({ number: 'E310000000001', voidedAt: null });
  });
});

describe('deshacer un RNC puesto a una persona', () => {
  it('devuelve el que tenía, también uno que no sigue la regla', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Almacén Ficticio', '130000009');
    const undo = await taxIdUndoable(k.cuadra, who, '101000001', true);
    expect((await k.cuadra.contacts.get(who)).taxId?.value).toBe('101000001');
    await undo();
    expect((await k.cuadra.contacts.get(who)).taxId?.value).toBe('130000009');
  });
  it('y si no tenía, lo deja sin ninguno', async () => {
    const k = await fiscalKit();
    const who = await k.contact('Ana Ejemplo');
    await (await taxIdUndoable(k.cuadra, who, '101000001', true))();
    expect((await k.cuadra.contacts.get(who)).taxId).toBeNull();
  });
});

describe('un IT-1 presentado que hoy daría otra cosa por el saldo que arrastra', () => {
  const july = async (k: FiscalKit) => {
    const it1 = (await k.cuadra.fiscal.month(k.ws, '2026-07')).obligations.find((o) => o.key === 'it1')!;
    return { state: it1.state, changes: it1.changes, declared: it1.filing!.figures!['totalMinor'] };
  };
  const filed = async () => {
    const k = await fiscalKit({ today: '2026-09-10' });
    await k.sell(1_000_000, { date: '2026-06-15', voucher: ncf('B02', 1) });
    await k.sell(1_000_000, { date: '2026-07-15', voucher: ncf('B02', 2) });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-06' });
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-07' });
    return k;
  };

  it('sigue presentado, y dice lo declarado y lo de hoy', async () => {
    const k = await filed();
    expect(await july(k)).toMatchObject({ state: 'filed', changes: [] });
    // Junio se rectificó con saldo a favor: julio se declaró pagando 1,800 y hoy daría 800.
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-06', newCreditMinor: 100_000 });
    const after = await july(k);
    expect(after.state).toBe('filed');
    expect(after.declared).toBe(180_000);
    expect(after.changes).toContainEqual({ figure: 'totalMinor', before: 180_000, after: 80_000 });
  });
  it('un saldo que se escribió distinto al marcarlo no es una diferencia', async () => {
    const k = await filed();
    await k.cuadra.fiscal.file(k.ws, { obligation: 'it1', period: '2026-07', newCreditMinor: 500 });
    expect(await july(k)).toMatchObject({ state: 'filed', changes: [] });
  });
});

describe('el pago al exterior que se arregla', () => {
  const july = async (taxes: string[]) => {
    const k = await fiscalKit({ today: '2026-07-31' });
    const who = await k.contact('Servicios de Fuera');
    await k.buy(1_000_000, { who, voucher: ncf('B17', 1), date: '2026-07-12', taxes });
    return k.cuadra.fiscal.month(k.ws, '2026-07');
  };
  it('de contado con ISR retenido, se sabe que hay que preguntar el concepto', async () => {
    const m = await july(['ret_isr_15']);
    expect(heldIsr(m, m.issues.find((i) => i.fix.do === 'voucher_data')!)).toBe(true);
  });
  it('a crédito, el ISR va en el pago y también se pregunta', async () => {
    const k = await fiscalKit({ today: '2026-07-31' });
    const who = await k.contact('Servicios de Fuera');
    const debt = (await k.cuadra.debts.create({ workspaceId: k.ws, side: 'owe', contactId: who, initial: { amountMinor: 1_000_000, date: '2026-07-10', categoryOptionId: k.cat['contador']! } })).value;
    const charge = (await k.cuadra.debts.get(debt.id)).entries[0]!;
    await k.cuadra.vouchers.attach({ debtEntryId: charge.id }, { number: ncf('B17', 1) });
    const account = (await k.cuadra.accounts.list(k.ws))[0]!.id;
    await k.cuadra.debts.addPayment(debt.id, { accountId: account, amountMinor: 730_000, date: '2026-07-20', taxes: [{ taxId: k.tax['ret_isr_27']!, baseMinor: 1_000_000, amountMinor: 270_000 }] });
    const m = await k.cuadra.fiscal.month(k.ws, '2026-07');
    expect(heldIsr(m, m.issues.find((i) => i.fix.do === 'voucher_data')!)).toBe(true);
  });
  it('sin retención, no', async () => {
    const m = await july([]);
    expect(m.issues.filter((i) => i.fix.do === 'voucher_data').map((i) => heldIsr(m, i))).toEqual([false]);
  });
});
