// El dinero de cada día sobre el libro: tarjeta, hasta que cobres, gastos hormiga, doble sueldo y partir una cuenta.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { codeOf, seedAccount, seedField, seedWorkspace, totalsOf, type SeededField } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let card: Id;
let category: SeededField;
let contact: SeededField;
beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Efectivo', type: 'wallet' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  card = await seedAccount(h, ws, { name: 'Visa', type: 'card' });
  category = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Salario', 'Comida', 'Casa'] });
  contact = await seedField(h, ws, { key: 'comercio', type: 'list', role: 'contact', options: ['Ana', 'Luis'] });
});
afterEach(() => h.driver.close());

const spend = async (accountId: Id, amountMinor: number, date: string, description = 'Compra') => (await h.cuadra.transactions.create({ accountId, kind: 'expense', amountMinor, date, description })).value;
const earn = async (accountId: Id, amountMinor: number, date: string, description = 'Entrada') => (await h.cuadra.transactions.create({ accountId, kind: 'income', amountMinor, date, description })).value;
const move = (fromAccountId: Id, toAccountId: Id, amountMinor: number, date: string) => h.cuadra.transactions.createTransfer({ fromAccountId, toAccountId, amountMinor, date, description: 'Pago' });
const agenda = (to = '2026-07-31') => h.cuadra.schedules.agenda(ws, { from: '2026-06-15', to });
const salary = (amountMinor = 2_100_000, startDate = '2026-06-30') =>
  h.cuadra.schedules.create({ workspaceId: ws, kind: 'income', accountId: bank, amountMinor, description: 'Sueldo', rule: { freq: 'month', days: [15, 31], startDate } });

describe('tarjeta', () => {
  beforeEach(async () => {
    await earn(bank, 5_000_000, '2026-05-01');
    await spend(card, 800_000, '2026-05-10'); // entra en el corte del 20 de mayo
    await spend(card, 300_000, '2026-05-25'); // ya es del siguiente
  });
  it('corta el 20, paga antes del 14: lo del corte, con su fecha', async () => {
    const m = await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 28 });
    expect(m.value).toMatchObject({ accountId: card, name: 'Visa', terms: { closingDay: 20, dueDay: 28 }, owedMinor: 1_100_000, bill: { closedOn: '2026-05-20', dueOn: '2026-05-28', billMinor: 800_000, leftMinor: 800_000, state: 'late' } });
    await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 14 });
    h.clock.setToday('2026-06-10');
    expect((await h.cuadra.cards.list(ws))[0]!.bill).toMatchObject({ dueOn: '2026-06-14', state: 'soon', daysLeft: 4 });
  });
  it('va a la agenda como una transferencia por hacer, y se va al pagarla', async () => {
    h.clock.setToday('2026-06-01');
    await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 14 });
    const items = await h.cuadra.schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' });
    expect(items).toMatchObject([{ source: 'card', key: `c:${card}:2026-05-20`, date: '2026-06-14', kind: 'transfer', description: 'Visa', amountMinor: 800_000, accountId: null, toAccountId: card, state: 'upcoming' }]);
    await move(bank, card, 500_000, '2026-06-01');
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' }))[0]).toMatchObject({ amountMinor: 300_000 });
    // Lo que ya tiene fecha para pagarse no se pide dos veces.
    await move(bank, card, 300_000, '2026-06-13');
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' })).map((i) => i.source)).toEqual(['transaction']);
  });
  it('un fijo que ya la paga la cubre', async () => {
    h.clock.setToday('2026-06-01');
    await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 14 });
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'transfer', accountId: bank, toAccountId: card, amountMinor: 800_000, description: 'Pago Visa', rule: { freq: 'month', days: [10], startDate: '2026-06-10' } });
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' })).map((i) => i.source)).toEqual(['schedule']);
  });
  it('una devolución no es un pago; una anulada no cuenta', async () => {
    h.clock.setToday('2026-06-01');
    await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 14 });
    await earn(card, 100_000, '2026-05-28', 'Devolución');
    expect((await h.cuadra.cards.get(card)).bill).toMatchObject({ billMinor: 800_000, leftMinor: 800_000 });
    const pay = (await move(bank, card, 800_000, '2026-06-01')).value;
    expect((await h.cuadra.cards.get(card)).bill!.state).toBe('paid');
    await h.cuadra.transactions.void(pay.out.id, 'error');
    expect((await h.cuadra.cards.get(card)).bill!.leftMinor).toBe(800_000);
  });
  it('se quita, y solo vale en una tarjeta con días que existen', async () => {
    await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 14 });
    expect((await h.cuadra.cards.setTerms(card, null)).value).toMatchObject({ terms: null, bill: null });
    expect(await agenda()).toEqual([]);
    expect(await codeOf(h.cuadra.cards.setTerms(bank, { closingDay: 20, dueDay: 14 }))).toBe('card_terms_invalid');
    expect(await codeOf(h.cuadra.cards.setTerms(card, { closingDay: 0, dueDay: 14 }))).toBe('card_terms_invalid');
    expect((await h.cuadra.audit.list(ws, {})).items[0]).toMatchObject({ message: 'audit.card.clear' });
  });
  it('pagarla no mueve el total de la proyección, y sí el del banco', async () => {
    h.clock.setToday('2026-06-01');
    await h.cuadra.cards.setTerms(card, { closingDay: 20, dueDay: 14 });
    const all = await h.cuadra.forecast.get(ws, { days: 30 });
    expect(all.endMinor).toBe(all.startMinor);
  });
});

describe('hasta que cobres', () => {
  it('cuadra con la proyección de las mismas cuentas la víspera de cobrar', async () => {
    await earn(bank, 3_000_000, '2026-06-01');
    await earn(cash, 200_000, '2026-06-02');
    await salary();
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 230_000, amountIsEstimate: true, description: 'Luz', rule: { freq: 'month', days: [20], startDate: '2026-06-20' } });
    await h.cuadra.subscriptions.create({ workspaceId: ws, accountId: bank, amountMinor: 69_500, description: 'Netflix', rule: { freq: 'month', days: [22], startDate: '2026-06-22' } });
    await spend(cash, 50_000, '2026-06-25'); // ya anotado con fecha futura
    const p = await h.cuadra.payday.get(ws);
    expect(p).toMatchObject({ next: { date: '2026-06-30', description: 'Sueldo' }, days: 15, availableMinor: 3_200_000, outMinor: 349_500, leftMinor: 2_850_500, perDayMinor: 190_033, approximate: true });
    const f = await h.cuadra.forecast.get(ws, { days: 30, accountIds: [cash, bank] });
    expect(f.points.find((x) => x.date === '2026-06-29')!.balanceMinor).toBe(p.leftMinor);
  });
  it('lo apartado no está para gastar, y el ahorro tampoco', async () => {
    await earn(bank, 3_000_000, '2026-06-01');
    const savings = await seedAccount(h, ws, { name: 'Ahorros', type: 'savings' });
    await earn(savings, 9_000_000, '2026-06-01');
    await h.cuadra.goals.create({ workspaceId: ws, accountId: bank, name: 'Viaje', initialMinor: 500_000 });
    await salary();
    expect(await h.cuadra.payday.get(ws)).toMatchObject({ availableMinor: 2_500_000, leftMinor: 2_500_000 });
  });
  it('sin sueldo anotado no hay cifra', async () => {
    await earn(bank, 100, '2026-06-01');
    expect(await h.cuadra.payday.get(ws)).toMatchObject({ next: null, leftMinor: null, availableMinor: 100 });
  });
});

describe('doble sueldo', () => {
  it('sale en diciembre como ingreso estimado, y se va cuando llega', async () => {
    for (const m of ['03', '04', '05']) await earn(bank, 3_000_000, `2026-${m}-28`, 'Sueldo');
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'income', accountId: bank, amountMinor: 3_000_000, description: 'Sueldo', rule: { freq: 'month', days: [28], startDate: '2026-06-28' } });
    // Tres meses anotados y siete por venir: diez de doce.
    const [bonus] = (await agenda('2026-12-31')).filter((i) => i.source === 'bonus');
    expect(bonus).toMatchObject({ key: 'b:2026', date: '2026-12-20', kind: 'income', amountMinor: 2_500_000, amountIsEstimate: true, accountId: bank, description: 'Doble sueldo', reason: 'estimate' });
    expect((await agenda('2026-11-30')).some((i) => i.source === 'bonus')).toBe(false);
    // Fuera del promedio del mes.
    expect((await h.cuadra.forecast.monthly(ws)).inMinor).toBe(3_000_000);
    h.clock.setToday('2026-12-18');
    await earn(bank, 2_600_000, '2026-12-18', 'Regalía pascual');
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-12-18', to: '2026-12-31' })).some((i) => i.source === 'bonus')).toBe(false);
  });
  it('se puede quitar, y sin sueldo no aparece', async () => {
    expect((await agenda('2026-12-31')).some((i) => i.source === 'bonus')).toBe(false);
    await salary();
    expect((await agenda('2026-12-31')).some((i) => i.source === 'bonus')).toBe(true);
    await h.cuadra.settings.setWs(ws, 'salary.bonus', false);
    expect((await agenda('2026-12-31')).some((i) => i.source === 'bonus')).toBe(false);
  });
});

describe('gastos hormiga', () => {
  beforeEach(async () => {
    for (const d of ['2026-04-02', '2026-05-02', '2026-06-02']) await spend(bank, 4_500_000, d, 'Alquiler y compra');
    for (let i = 1; i <= 12; i += 1) await spend(cash, 15_000, `2026-06-${String(i).padStart(2, '0')}`, i % 3 === 0 ? 'cafesito' : 'Café');
  });
  const june = { from: '2026-06-01', to: '2026-06-30' };
  it('el tope sale de lo que gasta, y cada grupo trae sus movimientos', async () => {
    const r = await h.cuadra.smallSpend.get(ws, june);
    expect(r).toMatchObject({ capMinor: 45_000, capIsOwn: false, totalMinor: 180_000, groups: [{ key: 'coffee', count: 12, totalMinor: 180_000 }] });
    expect(r.groups[0]!.movements).toHaveLength(12);
    expect(r.groups[0]!.movements[0]).toMatchObject({ date: '2026-06-12', description: 'cafesito', amountMinor: 15_000, accountId: cash });
  });
  it('lo que registra un fijo no es hormiga; lo anulado tampoco', async () => {
    const s = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 15_000, description: 'Café', rule: { freq: 'day', startDate: '2026-06-13' } })).value;
    await h.cuadra.schedules.post(s.id, '2026-06-13');
    const first = (await h.cuadra.smallSpend.get(ws, june)).groups[0]!;
    expect(first.count).toBe(12);
    await h.cuadra.transactions.void(first.movements[0]!.id, 'no fue');
    expect((await h.cuadra.smallSpend.get(ws, june)).groups[0]!.count).toBe(11);
  });
  it('un recibo dividido se mira entero: no son varias compras pequeñas', async () => {
    const t = await spend(bank, 90_000, '2026-06-14', 'Café para la oficina');
    await h.cuadra.transactions.split(t.id, { parts: [{ amountMinor: 30_000 }, { amountMinor: 30_000 }, { amountMinor: 30_000 }] } as never);
    expect((await h.cuadra.smallSpend.get(ws, june)).groups[0]!.count).toBe(12);
  });
  it('el tope a mano se guarda, y quitarlo vuelve al propio', async () => {
    await h.cuadra.smallSpend.setCap(ws, 10_000);
    expect(await h.cuadra.smallSpend.get(ws, june)).toMatchObject({ capMinor: 10_000, capIsOwn: true, autoCapMinor: 45_000, groups: [] });
    await h.cuadra.smallSpend.setCap(ws, null);
    expect((await h.cuadra.smallSpend.get(ws, june)).capMinor).toBe(45_000);
  });
});

describe('partir una cuenta', () => {
  const food = () => ({ [category.id]: { type: 'list' as const, optionId: category.options['Comida']! } });
  it('pagué yo: mi mitad es gasto y la otra me la deben', async () => {
    await earn(cash, 500_000, '2026-06-01');
    const m = await h.cuadra.share.split({ workspaceId: ws, paidBy: 'me', accountId: cash, amountMinor: 100_000, date: '2026-06-14', description: 'Cena', values: food(), others: [{ contactId: contact.options['Ana']!, amountMinor: 50_000 }] });
    expect(m.value).toMatchObject({ mineMinor: 50_000, debts: [{ side: 'owed', name: 'Ana', balanceMinor: 50_000 }] });
    expect(m.value.movements.map((t) => [t.amountMinor, t.values[category.id]])).toEqual([[50_000, food()[category.id]], [50_000, undefined]]);
    // Una sola compra de 1,000: del bolsillo salió el total.
    expect((await h.cuadra.accounts.get(cash)).balanceMinor).toBe(400_000);
    expect((await h.cuadra.transactions.splitOf(m.value.movements[0]!.id))!.totalMinor).toBe(100_000);
    expect((await h.cuadra.audit.list(ws, {})).items[0]).toMatchObject({ message: 'audit.share.mine' });
    // La siguiente se suma a la misma cuenta con Ana.
    const again = await h.cuadra.share.split({ workspaceId: ws, paidBy: 'me', accountId: cash, amountMinor: 30_000, description: 'Taxi', others: [{ contactId: contact.options['Ana']!, amountMinor: 15_000 }, { name: 'Pedro', amountMinor: 5_000 }] });
    expect(again.value.debts.map((d) => [d.name, d.balanceMinor])).toEqual([['Ana', 65_000], ['Pedro', 5_000]]);
    expect(await h.cuadra.debts.list(ws)).toHaveLength(2);
  });
  it('pagó otra persona: mi parte es gasto y la debo, sin tocar mis cuentas', async () => {
    const before = await totalsOf(h.driver, ws);
    const m = await h.cuadra.share.split({ workspaceId: ws, paidBy: { contactId: contact.options['Luis']! }, amountMinor: 90_000, mineMinor: 45_000, description: 'Pizza', categoryOptionId: category.options['Comida']! });
    expect(m.value).toMatchObject({ mineMinor: 45_000, movements: [], debts: [{ side: 'owe', name: 'Luis', balanceMinor: 45_000 }] });
    expect(await totalsOf(h.driver, ws)).toEqual(before);
    expect((await h.cuadra.debts.get(m.value.debts[0]!.id)).entries[0]).toMatchObject({ kind: 'charge', categoryOptionId: category.options['Comida'], note: 'Pizza' });
  });
  it('todo era de otra persona: ningún gasto mío', async () => {
    const m = await h.cuadra.share.split({ workspaceId: ws, paidBy: 'me', accountId: cash, amountMinor: 20_000, description: 'Medicina', values: food(), others: [{ name: 'Mamá', amountMinor: 20_000 }] });
    expect(m.value).toMatchObject({ mineMinor: 0, movements: [{ amountMinor: 20_000 }] });
  });
  it('lo que no puede ser no deja nada escrito', async () => {
    const bad = (over: object) => codeOf(h.cuadra.share.split({ workspaceId: ws, paidBy: 'me', accountId: cash, amountMinor: 100, description: 'X', others: [{ name: 'Ana', amountMinor: 50 }], ...over } as never));
    expect(await bad({ others: [{ name: 'Ana', amountMinor: 101 }] })).toBe('share_invalid');
    expect(await bad({ others: [] })).toBe('share_invalid');
    expect(await bad({ others: [{ name: ' ', amountMinor: 50 }] })).toBe('name_required');
    expect(await bad({ paidBy: { name: 'Ana' }, mineMinor: 101 })).toBe('share_invalid');
    expect(await h.cuadra.debts.list(ws)).toEqual([]);
    expect((await totalsOf(h.driver, ws)).count).toBe(0);
  });
});

describe('pagar por transferencia', () => {
  const pay = (date: string, amountMinor = 1_000_000) => h.cuadra.transferTax.pay({ accountId: bank, kind: 'expense', amountMinor, date, description: 'Alquiler' }, { description: '0.20 % por transferencia' });
  it('el impuesto va en su línea, con la tasa de esa fecha, y en una sola acción', async () => {
    const { value } = await pay('2026-07-10');
    expect(value).toMatchObject({ payment: { amountMinor: 1_000_000, description: 'Alquiler' }, tax: { amountMinor: 2_000, accountId: bank, kind: 'expense', description: '0.20 % por transferencia' } });
    expect((await pay('2026-06-10')).value.tax!.amountMinor).toBe(1_500);
    expect((await h.cuadra.audit.list(ws, {})).items[0]).toMatchObject({ message: 'audit.transferTax' });
  });
  it('sin tasa conocida o por centavos, solo el pago', async () => {
    expect((await pay('1999-01-01')).value.tax).toBeNull();
    expect((await pay('2026-07-10', 100)).value.tax).toBeNull();
  });
  it('un cobro no lleva', async () => {
    const { value } = await h.cuadra.transferTax.pay({ accountId: bank, kind: 'income', amountMinor: 1_000_000, date: '2026-07-10', description: 'Cobro' }, { description: 'x' });
    expect(value.tax).toBeNull();
  });
});
