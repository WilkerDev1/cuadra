// El saldo tiene una sola definición: lo activo hasta hoy. Con un movimiento futuro, una cuenta archivada con dinero
// y una tarjeta con deuda, todas las pantallas dicen lo mismo.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { insertSql, recordValues } from '../sql/rows';
import type { Id, IsoDate, Minor } from '../types';
import { accountMoney, isOverdrawn, spaceMoney } from './balances';
import { archiveAccount, seedAccount, seedWorkspace } from './movements.testkit';
import { agendaItems, loadUpcoming } from './schedules';

const TODAY = '2026-06-15';
let h: TestCuadra;
let ws: Id;
let caja: Id;
let banco: Id;
let tarjeta: Id;
let vieja: Id;

const add = async (accountId: Id, kind: 'income' | 'expense', amountMinor: Minor, date: IsoDate, description = 'Movimiento') =>
  (await h.cuadra.transactions.create({ accountId, kind, amountMinor, date, description })).value.id;
const opening = (accountId: Id, amountMinor: Minor) => h.cuadra.transactions.setOpening(accountId, { amountMinor, direction: 'in', date: '2026-01-01' });

async function goal(accountId: Id, moves: ReadonlyArray<[Minor, IsoDate]>, closed = false): Promise<void> {
  const at = `${TODAY}T12:00:00.000Z`;
  const id = h.ids.next();
  await h.driver.run(insertSql('goals'), recordValues('goals', {
    id, workspace_id: ws, account_id: accountId, name: `Apartado ${id.slice(-4)}`, color: null, target_minor: null, target_date: null,
    sort_order: 0, closed_at: closed ? at : null, created_at: at, updated_at: at,
  }));
  for (const [amount_minor, date] of moves) {
    await h.driver.run(insertSql('goal_moves'), recordValues('goal_moves', { id: h.ids.next(), goal_id: id, amount_minor, date, note: '', created_at: at }));
  }
}

beforeEach(async () => {
  h = await createTestCuadra(); // hoy: 2026-06-15
  ws = await seedWorkspace(h);
  caja = await seedAccount(h, ws, { name: 'Caja' });
  banco = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  tarjeta = await seedAccount(h, ws, { name: 'Tarjeta', type: 'card' });
  vieja = await seedAccount(h, ws, { name: 'Vieja', type: 'savings' });
  await opening(caja, 100_000);
  await opening(banco, 200_000);
  await opening(vieja, 7_000);
  await add(caja, 'expense', 10_000, '2026-06-10');
  await add(caja, 'expense', 30_000, '2026-06-30', 'Alquiler'); // ya anotado, aún no ha salido
  await add(banco, 'income', 5_000, '2026-07-05', 'Cobro');
  await add(tarjeta, 'expense', 40_000, '2026-06-12', 'Compra');
  await archiveAccount(h, vieja);
});
afterEach(() => h.driver.close());

describe('accountMoney', () => {
  it('saldo hasta hoy, lo ya fechado aparte y lo apartado', async () => {
    await goal(banco, [[50_000, '2026-06-01'], [-10_000, '2026-06-10'], [3_000, '2026-06-20']]);
    await goal(banco, [[9_999, '2026-05-01']], true); // cerrado: ya no aparta nada
    const money = await accountMoney(h.driver, [caja, banco, tarjeta, vieja, 'no-existe'], TODAY);
    expect([...money.keys()].sort()).toEqual([caja, banco, tarjeta, vieja].sort());
    expect(money.get(caja)).toEqual({ accountId: caja, balanceMinor: 90_000, scheduledMinor: -30_000, reservedMinor: 0, committedMinor: null, availableMinor: 90_000 });
    expect(money.get(banco)).toMatchObject({ balanceMinor: 200_000, scheduledMinor: 5_000, reservedMinor: 40_000, availableMinor: 160_000 });
    expect(money.get(tarjeta)).toMatchObject({ balanceMinor: -40_000, scheduledMinor: 0, availableMinor: null });
    expect(money.get(vieja)).toMatchObject({ balanceMinor: 7_000 });
    expect(await accountMoney(h.driver, [], TODAY)).toEqual(new Map());
  });

  it('un anulado no cuenta, ni hoy ni después', async () => {
    const before = await accountMoney(h.driver, [caja], TODAY);
    for (const date of [TODAY, '2026-08-01']) await h.cuadra.transactions.void(await add(caja, 'income', 1_234, date));
    expect(await accountMoney(h.driver, [caja], TODAY)).toEqual(before);
  });

  it('una tarjeta con deuda no está «en negativo»', () => {
    expect([isOverdrawn({ type: 'cash' }, -1), isOverdrawn({ type: 'bank' }, 0), isOverdrawn({ type: 'card' }, -1)]).toEqual([true, false, false]);
    expect(isOverdrawn({ type: 'other', heldFor: 'san' }, -1)).toBe(false);
  });
});

describe('spaceMoney', () => {
  it('el total son las cuentas activas; lo archivado se dice aparte y lo disponible no cuenta la tarjeta', async () => {
    await goal(banco, [[40_000, '2026-06-01']]);
    expect(await spaceMoney(h.driver, ws, TODAY)).toMatchObject({
      totalMinor: 250_000, scheduledMinor: -25_000, archivedMinor: 7_000, reservedMinor: 40_000, availableMinor: 250_000, freeMinor: null,
      accounts: [{ accountId: caja }, { accountId: banco }, { accountId: tarjeta }, { accountId: vieja }],
    });
  });

  it('libre hasta fin de mes: resta lo que falta por salir y no cuenta con lo que entrará', async () => {
    const fixed = (over: object) => h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: caja, amountMinor: 1, description: 'Fijo', rule: { freq: 'month', startDate: '2026-06-20' }, ...over });
    await fixed({ amountMinor: 1_000, rule: { freq: 'month', startDate: '2026-06-05' } }); // atrasado
    await fixed({ amountMinor: 2_000, accountId: banco });
    await fixed({ amountMinor: 500_000, kind: 'income' }); // no libera nada hasta que entre
    await fixed({ amountMinor: 70_000, rule: { freq: 'month', startDate: '2026-07-01' } }); // el mes que viene
    await fixed({ amountMinor: 20_000, kind: 'transfer', toAccountId: banco }); // no sale del total
    await fixed({ amountMinor: 500, accountId: tarjeta }); // sube la deuda, no baja lo disponible
    await fixed({ amountMinor: 3_000, kind: 'transfer', accountId: banco, toAccountId: tarjeta }); // pagarla sí
    await h.cuadra.schedules.pause((await fixed({ amountMinor: 9_000 })).value.id);
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Suplidor', dueDate: '2026-06-25', initial: { amountMinor: 4_000 } });
    await h.cuadra.debts.create({ workspaceId: ws, side: 'owed', name: 'Ana', dueDate: '2026-06-25', initial: { amountMinor: 600 } });

    const agenda = await agendaItems(h.driver, await loadUpcoming(h.driver, ws, TODAY), { from: TODAY, to: '2026-08-31' });
    const money = await spaceMoney(h.driver, ws, TODAY, agenda);
    // 290 000 − alquiler 30 000 − atrasado 1 000 − banco 2 000 − pago de la tarjeta 3 000 − suplidor 4 000
    expect(money).toMatchObject({ totalMinor: 250_000, availableMinor: 290_000, freeMinor: 250_000 });
    const committed = Object.fromEntries(money.accounts.map((m) => [m.accountId, m.committedMinor]));
    // La transferencia sí compromete la cuenta de la que sale. La deuda aún no tiene cuenta.
    expect(committed).toEqual({ [caja]: 51_000, [banco]: 5_000, [tarjeta]: 500, [vieja]: 0 });
  });
});

describe('el dinero de un san no está entre las cuentas', () => {
  it('ponerlo lo baja del total, de lo disponible y de lo libre; deberle no es un descubierto', async () => {
    const san = h.ids.next();
    await h.driver.run("INSERT INTO accounts (id, workspace_id, name, type, held_for, created_at, updated_at) VALUES (?, ?, 'San de la oficina', 'other', 'san', ?, ?)", [san, ws, TODAY, TODAY]);
    const put = { fromAccountId: caja, toAccountId: san, amountMinor: 8_000, date: '2026-06-14', description: 'Mano del san' };
    expect((await h.cuadra.transactions.createTransfer(put)).warnings).toEqual([]);
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'transfer', accountId: caja, toAccountId: san, amountMinor: 2_000, description: 'Mano del san', rule: { freq: 'month', startDate: '2026-06-28' } });
    const agenda = await agendaItems(h.driver, await loadUpcoming(h.driver, ws, TODAY), { from: TODAY, to: '2026-06-30' });
    const money = await spaceMoney(h.driver, ws, TODAY, agenda);
    // Total 250 000 − 8 000. Libre: 290 000 − 8 000 − alquiler 30 000 − mano 2 000.
    expect(money).toMatchObject({ totalMinor: 242_000, archivedMinor: 7_000, availableMinor: 282_000, freeMinor: 250_000, held: new Set([san]) });
    expect(money.accounts.find((m) => m.accountId === san)).toMatchObject({ balanceMinor: 8_000, availableMinor: null, inTotal: false });

    const balances = await h.cuadra.queries.balances(ws);
    expect([balances.totalMinor, balances.byAccount[san], (await h.cuadra.workspaces.list())[0]!.balanceMinor]).toEqual([242_000, undefined, 242_000]);
    const f = await h.cuadra.forecast.get(ws, { days: 30 });
    expect([f.startMinor, f.points.find((p) => p.date === '2026-06-28')!.outMinor]).toEqual([242_000, 2_000]);
    expect((await h.cuadra.forecast.get(ws, { days: 30, accountIds: [san] })).startMinor).toBe(8_000);
    // Cobrar la mano antes de haber puesto tanto: se le debe al san, y no es una cuenta en negativo.
    const take = await h.cuadra.transactions.createTransfer({ ...put, fromAccountId: san, toAccountId: caja, amountMinor: 20_000 });
    expect(take.warnings).toEqual([]);
    expect((await h.cuadra.attention.list(ws)).map((i) => i.kind)).not.toContain('account_negative');
  });
});

describe('la misma cifra en todas las pantallas', () => {
  it('Cuentas, Inicio, Espacios, arqueo y primer día de la proyección', async () => {
    const { accounts, queries, workspaces, cash, forecast } = h.cuadra;
    const money = await spaceMoney(h.driver, ws, TODAY);
    const dash = await queries.dashboard(ws);
    const homeData = await queries.home(ws);
    const projection = await forecast.get(ws, { days: 30 });
    const [summary] = await workspaces.list();

    expect(money.totalMinor).toBe(250_000);
    expect({
      dashboard: dash.balance.totalMinor,
      home: homeData.totalBalanceMinor,
      balances: (await queries.balances(ws)).totalMinor,
      workspaces: summary!.balanceMinor,
      forecast: projection.startMinor,
      list: (await accounts.list(ws)).reduce((s, a) => s + a.balanceMinor, 0),
      strip: dash.accounts.reduce((s, a) => s + a.balanceMinor, 0),
      series: dash.series.totalMinor.at(-1),
      daily: dash.daily.find((d) => d.date === TODAY)!.balanceMinor,
    }).toEqual({
      dashboard: 250_000, home: 250_000, balances: 250_000, workspaces: 250_000, forecast: 250_000, list: 250_000, strip: 250_000, series: 250_000, daily: 250_000,
    });
    expect([dash.balance.archivedMinor, (await queries.balances(ws)).archivedMinor]).toEqual([7_000, 7_000]);
    expect(dash.balance.scheduledMinor).toBe(-25_000);

    for (const m of money.accounts) {
      const id = m.accountId;
      expect((await accounts.get(id)).balanceMinor, id).toBe(m.balanceMinor);
      expect((await cash.expected(id)).expectedMinor, id).toBe(m.balanceMinor);
      expect((await forecast.get(ws, { days: 30, accountIds: [id] })).startMinor, id).toBe(m.balanceMinor);
      expect((await queries.balances(ws)).byAccount[id], id).toBe(m.balanceMinor);
    }
    // Lo fechado después entra en la proyección el día que toca.
    expect(projection.points.find((p) => p.date === '2026-06-30')!.balanceMinor).toBe(220_000);
    expect(projection.endMinor).toBe(225_000);
  });

  it('el saldo corrido de la última fila de hoy es el saldo', async () => {
    const page = await h.cuadra.queries.listTransactions(ws, { filter: { accountIds: [caja] } });
    expect(page.items.find((r) => r.date <= TODAY)!.runningMinor).toBe(90_000);
    expect(page.items[0]!.runningMinor).toBe(60_000);
  });

  it('una tarjeta con deuda no queda pendiente; una caja en negativo, sí', async () => {
    const negatives = async () => (await h.cuadra.attention.list(ws)).filter((i) => i.kind === 'account_negative').map((i) => i.facts['name']);
    expect(await negatives()).toEqual([]);
    expect((await h.cuadra.accounts.get(tarjeta)).isNegative).toBe(false);
    const { warnings } = await h.cuadra.transactions.create({ accountId: tarjeta, kind: 'expense', amountMinor: 5, date: TODAY, description: 'Otra compra' });
    expect(warnings).toEqual([]);
    await add(caja, 'expense', 95_000, TODAY, 'Compra grande');
    expect(await negatives()).toEqual(['Caja']);
  });

  it('el aviso de saldo negativo mira lo que hay hoy, no lo que está fechado para después', async () => {
    const pay = (amountMinor: Minor, date: IsoDate) => ({ accountId: caja, kind: 'expense' as const, amountMinor, date, description: `Pago del ${date}` });
    // 90 000 hoy; con el alquiler del 30 quedarían 60 000.
    expect((await h.cuadra.transactions.create(pay(70_000, TODAY))).warnings).toEqual([]);
    expect((await h.cuadra.transactions.create(pay(500_000, '2026-07-01'))).warnings).toEqual([]); // eso lo dice la proyección
    expect((await h.cuadra.transactions.create(pay(25_000, TODAY))).warnings).toEqual([{ code: 'negative_balance', accountId: caja, balanceAfterMinor: -5_000 }]);
  });

  it('cambiar la fecha de un pago de mañana a hoy cuenta entero contra el saldo', async () => {
    const id = await add(caja, 'expense', 95_000, '2026-07-02', 'Pago grande');
    const { warnings } = await h.cuadra.transactions.update(id, { date: TODAY });
    expect(warnings).toEqual([{ code: 'negative_balance', accountId: caja, balanceAfterMinor: -5_000 }]);
    // Y anular lo que aún no ha salido no cambia el saldo.
    const later = await add(caja, 'income', 1_000, '2026-07-02', 'Cobro futuro');
    expect((await h.cuadra.transactions.void(later)).warnings).toEqual([]);
  });

  it('una tanda guardada: el aviso final sale de la misma función', async () => {
    const r = await h.cuadra.transactions.createMany({
      workspaceId: ws, batch: { source: 'import', accountId: caja, label: 'Archivo' }, audit: { action: 'import', message: 'audit.import.commit' },
      drafts: [
        { accountId: caja, kind: 'expense', amountMinor: 91_000, date: TODAY, description: 'A' },
        { accountId: caja, kind: 'expense', amountMinor: 1_000, date: '2026-07-20', description: 'B' },
        { accountId: tarjeta, kind: 'expense', amountMinor: 1_000, date: TODAY, description: 'C' },
      ],
    });
    expect(r.warnings.filter((w) => w.code === 'negative_balance')).toEqual([{ code: 'negative_balance', accountId: caja, balanceAfterMinor: -1_000 }]);
  });
});
