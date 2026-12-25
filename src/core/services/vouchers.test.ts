import { beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { isDomainError } from '../errors';
import type { FieldValues, Id, Tax } from '../types';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import type { TxDraft } from './transactions';

let t: TestCuadra;
let ws: Id;
let caja: Id;
let cat: SeededField;
let who: SeededField;
let ncf: SeededField;
let tax: Record<string, Tax>;

const codeOf = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    if (isDomainError(e)) return e.code;
    throw e;
  }
  return null;
};
const written = (number: string | null, contact?: string): FieldValues => ({
  ...(number === null ? {} : { [ncf.id]: { type: 'text' as const, value: number } }),
  ...(contact ? { [who.id]: { type: 'list' as const, optionId: who.options[contact]! } } : {}),
});
const draft = (more: Partial<TxDraft> = {}): TxDraft => ({ accountId: caja, kind: 'expense', amountMinor: 11_800, date: '2026-06-10', description: 'Compra', ...more });
const ofMovement = (id: Id) => t.cuadra.vouchers.list(ws, { target: { transactionId: id } });
const itbis = () => [{ taxId: tax['itbis_18']!.id }];

beforeEach(async () => {
  t = await createTestCuadra();
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
  cat = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Compras', 'Ventas'] });
  who = await seedField(t, ws, { key: 'contacto', type: 'list', role: 'contact', options: ['Ferretería', 'Almacén'] });
  ncf = await seedField(t, ws, { key: 'ncf', type: 'text', role: 'reference' });
  await t.cuadra.taxes.enable(ws);
  tax = Object.fromEntries((await t.cuadra.taxes.list(ws, { includeInactive: true })).map((x) => [x.key, x]));
});

describe('el campo «Comprobante» y su tabla dicen lo mismo', () => {
  it('también al cambiarlo en bloque, al deshacerlo y al pasar el movimiento a otra cuenta', async () => {
    const buy = (await t.cuadra.transactions.create(draft({ values: written('B0100000001') }))).value;
    const plain = (await t.cuadra.transactions.create(draft({ description: 'Otra' }))).value;
    const [first] = await ofMovement(buy.id);
    const m = await t.cuadra.bulk.reclassify({ workspaceId: ws, select: { ids: [buy.id, plain.id] }, set: { [ncf.id]: { type: 'text', value: 'b01 7' } } });
    expect(await ofMovement(buy.id)).toMatchObject([{ id: first!.id, number: 'B0100000007' }]);
    expect(await ofMovement(plain.id)).toMatchObject([{ number: 'B0100000007' }]);
    await t.cuadra.bulk.revert(m.auditActionId!);
    expect(await ofMovement(buy.id)).toMatchObject([{ id: first!.id, number: 'B0100000001' }]);
    expect(await ofMovement(plain.id)).toEqual([]);
    // En la otra cuenta es el mismo papel, no otro con el mismo número. Y lo sigue al corregirlo.
    const banco = await seedAccount(t, ws, { name: 'Banco' });
    const moved = (await t.cuadra.transactions.moveToAccount(buy.id, banco)).value;
    expect(await ofMovement(moved.id)).toMatchObject([{ id: first!.id }]);
    expect(await t.cuadra.vouchers.list(ws, { reportMonth: '2026-06' })).toHaveLength(1);
    await t.cuadra.transactions.update(moved.id, { values: written('B0100000002') });
    expect(await ofMovement(moved.id)).toMatchObject([{ id: first!.id, number: 'B0100000002' }]);
  });

  it('al anotar un NCF nace su comprobante, y lo que no lo es se queda en el campo', async () => {
    const buy = (await t.cuadra.transactions.create(draft({ values: written('b01 00000001') }))).value;
    expect(await ofMovement(buy.id)).toMatchObject([{ side: 'received', number: 'B0100000001', docDate: '2026-06-10', reportMonth: '2026-06', source: 'typed', links: [{ transactionId: buy.id }] }]);
    const other = (await t.cuadra.transactions.create(draft({ values: written('Recibo 12') }))).value;
    expect(await ofMovement(other.id)).toEqual([]);
  });

  it('lo sigue al corregir el número o la fecha, y se va al borrarlo', async () => {
    const buy = (await t.cuadra.transactions.create(draft({ values: written('B0100000001') }))).value;
    const [first] = await ofMovement(buy.id);
    await t.cuadra.transactions.update(buy.id, { date: '2026-05-02', values: { [ncf.id]: { type: 'text', value: 'B0100000002' } } });
    expect(await ofMovement(buy.id)).toMatchObject([{ id: first!.id, number: 'B0100000002', docDate: '2026-05-02', reportMonth: '2026-05' }]);
    // La fecha del papel puesta aparte ya no sigue a la del movimiento.
    await t.cuadra.vouchers.update(first!.id, { docDate: '2026-04-30' });
    await t.cuadra.transactions.update(buy.id, { date: '2026-05-03' });
    expect(await ofMovement(buy.id)).toMatchObject([{ docDate: '2026-04-30', reportMonth: '2026-04' }]);
    await t.cuadra.transactions.update(buy.id, { values: { [ncf.id]: null } });
    expect(await ofMovement(buy.id)).toEqual([]);
    expect((await t.cuadra.integrity.verify(ws)).problems).toEqual([]);
  });

  it('un número propio es uno solo: dos cobros con él comparten comprobante', async () => {
    const a = (await t.cuadra.transactions.create(draft({ kind: 'income', values: written('B0100000009') }))).value;
    const b = (await t.cuadra.transactions.create(draft({ kind: 'income', values: written('B0100000009') }))).value;
    const [va] = await ofMovement(a.id);
    expect((await ofMovement(b.id))[0]!.id).toBe(va!.id);
    expect(va).toMatchObject({ side: 'issued' });
    expect((await t.cuadra.vouchers.get(va!.id)).links).toHaveLength(2);
    // Corregir uno no toca el papel del otro.
    await t.cuadra.transactions.update(b.id, { values: { [ncf.id]: { type: 'text', value: 'B0100000010' } } });
    expect((await ofMovement(a.id))[0]).toMatchObject({ number: 'B0100000009', links: [{ transactionId: a.id }] });
    expect((await ofMovement(b.id))[0]).toMatchObject({ number: 'B0100000010' });
  });

  it('una compra pagada en dos partes con el mismo papel no es un comprobante repetido', async () => {
    const half = () => t.cuadra.transactions.create(draft({ amountMinor: 5_900, taxes: itbis(), values: written('B0100000001', 'Ferretería') }));
    const [a, b] = [(await half()).value, (await half()).value];
    const repeated = async () => (await t.cuadra.taxes.position(ws, '2026-06')).doubts.filter((d) => d.code === 'voucher_repeated').length;
    expect(await repeated()).toBe(2);
    await t.cuadra.vouchers.link((await ofMovement(a.id))[0]!.id, { transactionId: b.id });
    expect(await repeated()).toBe(0);
    expect((await ofMovement(b.id))[0]!.links).toHaveLength(2);
  });
});

describe('lo que no se escribe en el campo', () => {
  it('«no tiene» queda dicho; lo que doy yo siempre lleva número', async () => {
    const buy = (await t.cuadra.transactions.create(draft({ taxes: itbis() }))).value;
    const none = await t.cuadra.vouchers.attach({ transactionId: buy.id }, { number: null });
    expect(none.value).toMatchObject({ number: null, side: 'received' });
    expect((await t.cuadra.taxes.position(ws, '2026-06')).doubts[0]).toMatchObject({ code: 'no_voucher', document: { voucher: { number: null, id: none.value.id } } });
    const sale = (await t.cuadra.transactions.create(draft({ kind: 'income' }))).value;
    expect(await codeOf(t.cuadra.vouchers.attach({ transactionId: sale.id }, { number: null }))).toBe('fiscal_number_invalid');
    expect(await codeOf(t.cuadra.vouchers.attach({ transactionId: buy.id }, { number: 'B010000' }))).toBe('fiscal_number_invalid');
  });

  it('ponérselo a un movimiento lo escribe en su campo', async () => {
    const buy = (await t.cuadra.transactions.create(draft())).value;
    const v = (await t.cuadra.vouchers.attach({ transactionId: buy.id }, { number: 'B0100000003', goodsMinor: 10_000, purchaseType: 9 })).value;
    expect(v).toMatchObject({ number: 'B0100000003', goodsMinor: 10_000, purchaseType: 9 });
    expect((await t.cuadra.transactions.get(buy.id)).values[ncf.id]).toEqual({ type: 'text', value: 'B0100000003' });
  });

  it('un papel de un mes cerrado se informa en el del movimiento, y si algo no vale no queda nada a medias', async () => {
    const buy = (await t.cuadra.transactions.create(draft({ date: '2026-06-02' }))).value;
    await t.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    const bare = async () => ({ values: (await t.cuadra.transactions.get(buy.id)).values[ncf.id], vouchers: await ofMovement(buy.id) });
    expect(await codeOf(t.cuadra.vouchers.attach({ transactionId: buy.id }, { number: 'B0100000003', contactId: 'nadie' }))).toBe('not_found');
    expect(await codeOf(t.cuadra.vouchers.attach({ transactionId: buy.id }, { number: 'B0100000003', reportMonth: '2026-05' }))).toBe('period_closed');
    expect(await bare()).toEqual({ values: undefined, vouchers: [] });
    const v = (await t.cuadra.vouchers.attach({ transactionId: buy.id }, { number: 'B0100000003', docDate: '2026-05-28' })).value;
    expect(v).toMatchObject({ docDate: '2026-05-28', reportMonth: '2026-06' });
  });

  it('se informa en el mes que diga la persona', async () => {
    const buy = (await t.cuadra.transactions.create(draft({ date: '2026-05-30', taxes: itbis(), values: written('B0100000001') }))).value;
    const [v] = await ofMovement(buy.id);
    await t.cuadra.vouchers.update(v!.id, { reportMonth: '2026-06' });
    const ids = async (reportMonth: string) => (await t.cuadra.taxes.documents(ws, { reportMonth })).map((d) => d.id);
    expect(await ids('2026-05')).toEqual([]);
    expect(await ids('2026-06')).toEqual([buy.id]);
    expect(await codeOf(t.cuadra.vouchers.void(v!.id, { reason: ' ' }))).toBe('reason_required');
    await t.cuadra.vouchers.void(v!.id, { reason: 'Era de otra empresa' });
    expect((await t.cuadra.taxes.documents(ws, { reportMonth: '2026-05' }))[0]!.voucher).toBeNull();
  });
});

describe('compras y ventas a crédito', () => {
  const contact = () => who.options['Ferretería']!;
  const buyOnCredit = (more: object = {}) =>
    t.cuadra.debts.chargeContact({ workspaceId: ws, side: 'owe', contactId: contact(), amountMinor: 11_800, date: '2026-05-20', categoryOptionId: cat.options['Compras']!, taxes: itbis(), voucher: 'B0100000007', ...more });

  it('el ITBIS cuenta el día de la compra; pagarla no lo cuenta otra vez', async () => {
    const { value } = await buyOnCredit();
    expect(value).toMatchObject({ debt: { balanceMinor: 11_800, contactId: contact() }, entry: { taxes: [{ baseMinor: 10_000, amountMinor: 1_800 }] } });
    const may = await t.cuadra.taxes.position(ws, '2026-05');
    expect(may).toMatchObject({ advancedMinor: 1_800, purchasesBaseMinor: 10_000 });
    expect(may.lines[0]!.document).toMatchObject({ source: 'debt_entry', direction: 'out', debtId: value.debt.id, voucher: { number: 'B0100000007' }, contact: { name: 'Ferretería' } });
    await t.cuadra.debts.addPayment(value.debt.id, { accountId: caja, amountMinor: 11_800, date: '2026-06-02', taxes: itbis(), values: written('B0100000007') });
    expect(await t.cuadra.taxes.position(ws, '2026-06')).toMatchObject({ advancedMinor: 0 });
    // Citar el NCF al pagar no es repetirlo.
    expect((await t.cuadra.taxes.position(ws, '2026-05')).doubts.map((d) => d.code)).toEqual(['no_tax_id']);
  });

  it('la retención va en el pago: salda lo que se movió más lo que se retuvo', async () => {
    const { value } = await buyOnCredit();
    expect(await codeOf(buyOnCredit({ taxes: [{ taxId: tax['ret_isr_10']!.id }], voucher: undefined }))).toBe('tax_not_applicable');
    const pay = await t.cuadra.debts.addPayment(value.debt.id, { accountId: caja, amountMinor: 10_800, date: '2026-06-02', taxes: [...itbis(), { taxId: tax['ret_isr_10']!.id }] });
    expect(pay.value).toMatchObject({ debt: { balanceMinor: 0 }, entry: { amountMinor: 11_800, withheldMinor: 1_000, interestMinor: 0 } });
    expect(pay.warnings.map((w) => w.code)).not.toContain('debt_overpaid');
    expect((await t.cuadra.taxes.position(ws, '2026-06')).toRemit).toEqual({ vatMinor: 0, isrMinor: 1_000 });
  });

  it('quitar el cargo suelta su comprobante; una libreta por contacto y lado', async () => {
    const first = (await buyOnCredit()).value;
    const second = (await buyOnCredit({ voucher: 'B0100000008', amountMinor: 1_180 })).value;
    expect(second.debt.id).toBe(first.debt.id);
    await t.cuadra.debts.voidEntry(first.entry.id);
    expect(await t.cuadra.taxes.position(ws, '2026-05')).toMatchObject({ advancedMinor: 180 });
    expect((await t.cuadra.vouchers.list(ws, { reportMonth: '2026-05' })).map((v) => v.number)).toEqual(['B0100000008']);
    const sale = (await t.cuadra.debts.chargeContact({ workspaceId: ws, side: 'owed', contactId: contact(), amountMinor: 500 })).value;
    expect(sale.debt.id).not.toBe(first.debt.id);
    expect(await t.cuadra.debts.totals(ws)).toEqual({ owedMinor: 500, oweMinor: 1_180, owedCreditMinor: 0, oweCreditMinor: 0 });
    expect(await t.cuadra.debts.totals(ws, { contactId: who.options['Almacén']! })).toMatchObject({ owedMinor: 0, oweMinor: 0 });
  });
});

describe('el impuesto de una categoría', () => {
  it('se propone el suyo, salvo que con esa persona se haga otra cosa', async () => {
    const category = cat.options['Compras']!;
    const suggest = async (contactId: Id | null, date = '2026-06-15') =>
      (await t.cuadra.taxes.suggest(ws, [{ direction: 'out', date, categoryOptionId: category, contactId }]))[0]!.map((x) => x.taxId);
    await t.cuadra.taxes.setDefaults({ optionId: category, direction: 'out', taxIds: [tax['itbis_18']!.id] });
    expect(await suggest(null)).toEqual([tax['itbis_18']!.id]);
    // Un gasto sin impuesto no lo quita: lo puesto a mano manda sobre la costumbre.
    await t.cuadra.transactions.create(draft({ values: { ...written(null, 'Almacén'), [cat.id]: { type: 'list', optionId: category } } }));
    expect(await suggest(who.options['Almacén']!)).toEqual([tax['itbis_18']!.id]);
    await t.cuadra.transactions.create(draft({ taxes: [{ taxId: tax['ret_isr_10']!.id }], values: { ...written(null, 'Ferretería'), [cat.id]: { type: 'list', optionId: category } } }));
    expect(await suggest(who.options['Ferretería']!)).toEqual([tax['ret_isr_10']!.id]);
    expect(await suggest(who.options['Ferretería']!, '2026-07-02')).toEqual([tax['ret_isr_15']!.id]);
    expect(await t.cuadra.taxes.defaults(ws)).toEqual([{ optionId: category, direction: 'out', taxIds: [tax['itbis_18']!.id] }]);
    await t.cuadra.taxes.setDefaults({ optionId: category, direction: 'out', taxIds: [] });
    expect(await t.cuadra.taxes.defaults(ws)).toEqual([]);
    expect(await codeOf(t.cuadra.taxes.setDefaults({ optionId: who.options['Almacén']!, direction: 'out', taxIds: [] }))).toBe('not_found');
  });
});
