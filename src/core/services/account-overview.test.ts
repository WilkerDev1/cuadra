// Cuentas de un vistazo: el total, cuál no alcanza y cuál lleva tiempo sin comprobarse.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id, IsoDate, Minor } from '../types';
import { seedAccount, seedWorkspace } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let caja: Id;
let banco: Id;
let tarjeta: Id;

beforeEach(async () => {
  h = await createTestCuadra({ today: '2026-06-15' });
  ws = await seedWorkspace(h);
  caja = await seedAccount(h, ws, { name: 'Caja' });
  banco = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  tarjeta = await seedAccount(h, ws, { name: 'Tarjeta', type: 'card' });
});
afterEach(() => h.driver.close());

const add = (accountId: Id, amount: Minor, date: IsoDate) =>
  h.cuadra.transactions.create({ accountId, kind: amount > 0 ? 'income' : 'expense', amountMinor: Math.abs(amount), date, description: 'x' }).then((m) => m.value.id);
const fixed = (accountId: Id, amountMinor: Minor, startDate: IsoDate) =>
  h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId, amountMinor, description: 'Fijo', rule: { freq: 'month', startDate } });
const overview = () => h.cuadra.accounts.overview(ws);
const of = async (id: Id) => (await overview()).accounts.find((a) => a.accountId === id)!;

describe('totales', () => {
  it('salen de la misma función que Inicio, con lo disponible sin la tarjeta', async () => {
    await add(caja, 50_000, '2026-06-01');
    await add(banco, 200_000, '2026-06-01');
    await add(banco, -7_000, '2026-06-20');
    await add(tarjeta, -30_000, '2026-06-02');
    await h.cuadra.goals.create({ workspaceId: ws, name: 'Viaje', accountId: banco, initialMinor: 40_000 });
    const o = await overview();
    expect(o).toMatchObject({ totalMinor: 220_000, availableMinor: 210_000, reservedMinor: 40_000, scheduledMinor: -7_000, archivedMinor: 0 });
    expect(o.totalMinor).toBe((await h.cuadra.queries.balances(ws)).totalMinor);
    expect(o.accounts.map((a) => a.accountId)).toEqual([caja, banco, tarjeta]);
  });
  it('un espacio que no existe es not_found', async () => {
    await expect(h.cuadra.accounts.overview('nada')).rejects.toMatchObject({ code: 'not_found' });
  });
});

describe('no alcanza', () => {
  it('lo que falta para lo que sale de aquí a fin de mes, sin contar lo apartado', async () => {
    await add(banco, 100_000, '2026-06-01');
    await fixed(banco, 60_000, '2026-06-20');
    expect(await of(banco)).toMatchObject({ committedMinor: 60_000, shortMinor: 0 });
    await h.cuadra.goals.create({ workspaceId: ws, name: 'Viaje', accountId: banco, initialMinor: 55_000 });
    expect(await of(banco)).toMatchObject({ committedMinor: 60_000, shortMinor: 15_000 });
    await fixed(banco, 500_000, '2026-07-01'); // el mes que viene
    expect((await of(banco)).shortMinor).toBe(15_000);
  });
  it('a una tarjeta no le falta nada: se carga a ella', async () => {
    await fixed(tarjeta, 60_000, '2026-06-20');
    expect(await of(tarjeta)).toMatchObject({ committedMinor: 60_000, shortMinor: 0 });
  });
});

describe('sin comprobar', () => {
  const past = (day: string) => h.clock.setToday(day);

  it('una caja: nunca contada no insiste; contada hace más de una semana y movida después, sí', async () => {
    await add(caja, 50_000, '2026-06-01');
    expect(await of(caja)).toMatchObject({ lastCount: null, overdue: null });
    const count = (await h.cuadra.cash.count({ accountId: caja, countedMinor: 49_000 })).value;
    expect(await of(caja)).toMatchObject({ lastCount: { id: count.id, date: '2026-06-15', differenceMinor: -1_000 }, overdue: null });
    past('2026-06-23');
    expect((await of(caja)).overdue).toBeNull(); // nada se movió
    await add(caja, 100, '2026-06-22');
    expect((await of(caja)).overdue).toBe('count');
    past('2026-06-22');
    expect((await of(caja)).overdue).toBeNull(); // siete días justos
  });

  it('un banco: conciliado hasta, a medias y cuándo ya toca', async () => {
    await add(banco, 50_000, '2026-04-02');
    const s = (await h.cuadra.reconciliation.start({ accountId: banco, closingMinor: 50_000, throughDate: '2026-04-30' })).value;
    expect(await of(banco)).toMatchObject({ reconciled: null, openStatementId: s.statement.id, overdue: null });
    await h.cuadra.reconciliation.markBefore(s.statement.id, '2026-04-30');
    await h.cuadra.reconciliation.finish(s.statement.id);
    expect(await of(banco)).toMatchObject({ reconciled: { statementId: s.statement.id, throughDate: '2026-04-30' }, openStatementId: null, overdue: null });
    await add(banco, -100, '2026-05-02');
    expect((await of(banco)).overdue).toBe('reconcile'); // 46 días
    const next = (await h.cuadra.reconciliation.start({ accountId: banco, closingMinor: 49_900, throughDate: '2026-05-31' })).value;
    expect(await of(banco)).toMatchObject({ openStatementId: next.statement.id, overdue: null }); // ya se está en ello
  });

  it('las archivadas y la de un san no salen', async () => {
    await h.cuadra.accounts.archive(tarjeta);
    expect((await overview()).accounts.map((a) => a.accountId)).toEqual([caja, banco]);
  });
});

describe('antes de archivar', () => {
  it('dice lo que lo impide, lo que se queda a medias y lo que deja de anotarse solo', async () => {
    expect(await h.cuadra.accounts.archiveCheck(caja)).toEqual({ accountId: caja, balanceMinor: 0, scheduledMinor: 0, goals: [], openStatement: null, schedules: 0 });
    await add(banco, 90_000, '2026-06-01');
    await fixed(banco, 60_000, '2026-06-20');
    const goal = (await h.cuadra.goals.create({ workspaceId: ws, name: 'Viaje', accountId: banco })).value;
    const s = (await h.cuadra.reconciliation.start({ accountId: banco, closingMinor: 50_000, throughDate: '2026-05-31' })).value;
    expect(await h.cuadra.accounts.archiveCheck(banco)).toEqual({
      accountId: banco, balanceMinor: 90_000, scheduledMinor: 0, goals: [{ id: goal.id, name: 'Viaje' }], openStatement: { id: s.statement.id, throughDate: '2026-05-31' }, schedules: 1,
    });
    await expect(h.cuadra.accounts.archiveCheck('nada')).rejects.toMatchObject({ code: 'not_found' });
  });
});
