// San sobre el libro: el dinero va y viene por transferencia, nunca es gasto ni ingreso, y la agenda pide cada cuota.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { prng } from '../../test/prng';
import type { Id } from '../types';
import { codeOf, seedAccount, seedWorkspace, totalsOf } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
beforeEach(async () => {
  h = await createTestCuadra({ today: '2026-03-10' });
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Efectivo', type: 'wallet' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 10_000_000, direction: 'in', date: '2026-01-01' });
});
afterEach(() => h.driver.close());

/** Diez números de RD$2,000 cada quincena; el mío es el cuatro (30 de abril). */
const base = () => ({ workspaceId: ws, name: 'San de Ana', accountId: cash, quotaMinor: 200_000, numbers: 10, mine: [4], freq: 'month' as const, days: [15, 31], startDate: '2026-03-15' });
const create = async (over: object = {}) => (await h.cuadra.sans.create({ ...base(), ...over })).value;
const get = (id: Id) => h.cuadra.sans.get(id);
const spent = async () => {
  const t = await totalsOf(h.driver, ws);
  return [t.inMinor, t.outMinor];
};
const balance = async (id: Id) => (await h.cuadra.accounts.get(id)).balanceMinor;
const day = (d: string) => h.clock.setToday(d);

describe('entrar en un san', () => {
  it('nace con su calendario y pide cada cuota en su fecha, y la mano en la mía', async () => {
    const s = await create();
    expect(s).toMatchObject({ name: 'San de Ana', state: { putMinor: 0, toPutMinor: 2_000_000, owedMinor: 0, owingMinor: 0, nextMine: { number: 4, date: '2026-04-30' } }, contribution: { amountMinor: 200_000, next: { date: '2026-03-15' } } });
    expect(s.turns).toHaveLength(10);
    const agenda = await h.cuadra.schedules.agenda(ws, { from: '2026-03-10', to: '2026-04-30' });
    expect(agenda.map((i) => [i.date, i.description, i.kind, i.amountMinor])).toEqual([
      ['2026-03-15', 'San de Ana', 'transfer', 200_000], ['2026-03-31', 'San de Ana', 'transfer', 200_000], ['2026-04-15', 'San de Ana', 'transfer', 200_000],
      ['2026-04-30', 'San de Ana', 'transfer', 200_000], ['2026-04-30', 'San de Ana, número 4', 'transfer', 2_000_000],
    ]);
    // Una sola acción de historial para todo.
    expect((await h.cuadra.audit.list(ws, {})).items.slice(0, 2).map((e) => e.message)).toEqual(['audit.san.create', 'audit.opening.create']);
  });
  it('su dinero no es una cuenta más: no sale entre ellas ni suma en el total', async () => {
    const s = await create();
    day('2026-03-15');
    await h.cuadra.sans.put(s.id);
    expect((await h.cuadra.accounts.list(ws)).map((a) => a.name)).toEqual(['Efectivo', 'Banco']);
    expect((await h.cuadra.accounts.list(ws, { includeArchived: true })).find((a) => a.heldFor === 'san')).toMatchObject({ name: 'San de Ana', balanceMinor: 200_000 });
    expect((await h.cuadra.queries.home(ws)).totalBalanceMinor).toBe(9_800_000);
    expect((await h.cuadra.queries.balances(ws)).totalMinor).toBe(9_800_000);
    expect((await h.cuadra.workspaces.list())[0]).toMatchObject({ balanceMinor: 9_800_000, accountCount: 2 });
  });
});

describe('poner y cobrar', () => {
  it('antes de mi turno me deben; al cobrar, debo; ni entra ni sale nada', async () => {
    const s = await create();
    for (const d of ['2026-03-15', '2026-03-31', '2026-04-15', '2026-04-30']) {
      day(d);
      await h.cuadra.sans.put(s.id);
    }
    expect((await get(s.id)).state).toMatchObject({ putMinor: 800_000, owedMinor: 800_000, owingMinor: 0, handLate: false });
    const m = await h.cuadra.sans.receive(s.id, { accountId: bank });
    expect(m.warnings).toEqual([]); // la cuenta del san en contra es una deuda, no un descubierto
    expect(m.value.state).toMatchObject({ receivedMinor: 2_000_000, owedMinor: 0, owingMinor: 1_200_000, toPutMinor: 1_200_000, nextMine: null });
    expect(await spent()).toEqual([0, 0]);
    expect([await balance(cash), await balance(bank)]).toEqual([9_200_000, 2_000_000]);
    expect(await h.cuadra.sans.totals(ws)).toEqual({ owedMinor: 0, owingMinor: 1_200_000 });
  });
  it('se puede marcar desde la agenda: es la misma cuota', async () => {
    const s = await create();
    day('2026-03-15');
    const [item] = await h.cuadra.schedules.agenda(ws, { from: '2026-03-15', to: '2026-03-20' });
    await h.cuadra.schedules.post(item!.scheduleId!, item!.dueDate);
    expect((await get(s.id)).state).toMatchObject({ putMinor: 200_000, lateRounds: 0 });
  });
  it('retrasos: dice cuántas rondas, y poner varias seguidas las cubre', async () => {
    const s = await create();
    day('2026-04-16');
    expect((await get(s.id)).state).toMatchObject({ lateRounds: 3, lateMinor: 600_000 });
    await h.cuadra.sans.put(s.id);
    await h.cuadra.sans.put(s.id);
    expect((await get(s.id)).state).toMatchObject({ lateRounds: 1, putMinor: 400_000 });
    expect((await get(s.id)).contribution!.next!.dueDate).toBe('2026-04-15');
  });
  it('anular una cuota devuelve el dinero y vuelve a deberse; se puede poner otra vez', async () => {
    const s = await create();
    day('2026-03-15');
    const put = (await h.cuadra.sans.put(s.id)).value;
    const tx = put.moves[0]!;
    await h.cuadra.transactions.void(tx.transactionId, 'me equivoqué');
    expect((await get(s.id)).state).toMatchObject({ putMinor: 0, toPutMinor: 2_000_000 });
    expect(await balance(cash)).toBe(10_000_000);
    for (let i = 0; i < 10; i += 1) await h.cuadra.sans.put(s.id);
    expect((await get(s.id)).state).toMatchObject({ putMinor: 2_000_000, toPutMinor: 0 });
    expect(await codeOf(h.cuadra.sans.put(s.id))).toBe('san_invalid');
  });
  it('deshacer una cuota la vuelve a pedir en su fecha, en el san y en la agenda', async () => {
    const s = await create();
    day('2026-03-15');
    const dates = async () => (await h.cuadra.schedules.agenda(ws, { from: '2026-03-10', to: '2026-04-20' })).map((i) => i.dueDate);
    const before = await dates();
    const put = (await h.cuadra.sans.put(s.id)).value;
    expect((await get(s.id)).contribution!.next!.dueDate).toBe('2026-03-31');
    const back = (await h.cuadra.sans.undoMove(s.id, put.moves[0]!.transactionId)).value;
    expect(back.state).toMatchObject({ putMinor: 0, toPutMinor: 2_000_000 });
    expect(back.contribution!.next!.dueDate).toBe('2026-03-15');
    expect(await dates()).toEqual(before);
    expect(await balance(cash)).toBe(10_000_000);
    const [last] = (await h.cuadra.audit.list(ws, {})).items;
    expect(last).toMatchObject({ action: 'void', message: 'audit.san.put_undo' });
    // Repetirlo no hace nada; volver a poner usa la misma fecha.
    await h.cuadra.sans.undoMove(s.id, put.moves[0]!.transactionId);
    expect((await h.cuadra.sans.put(s.id)).value.contribution!.next!.dueDate).toBe('2026-03-31');
  });
  it('deshacer el cobro de la mano la deja pendiente otra vez, sin tocar las cuotas', async () => {
    const s = await create();
    day('2026-04-30');
    await h.cuadra.sans.put(s.id);
    const got = (await h.cuadra.sans.receive(s.id, { accountId: bank })).value;
    const hand = got.moves.find((m) => m.kind === 'hand')!;
    const back = (await h.cuadra.sans.undoMove(s.id, hand.transactionId)).value;
    expect(back.state).toMatchObject({ putMinor: 200_000, receivedMinor: 0, nextMine: { number: 4 } });
    expect(await balance(bank)).toBe(0);
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-04-30', to: '2026-04-30' })).map((i) => i.description)).toContain('San de Ana, número 4');
  });
  it('solo deshace lo de ese san', async () => {
    const s = await create();
    const other = (await h.cuadra.transactions.create({ kind: 'expense', accountId: cash, amountMinor: 500, date: '2026-03-10', description: 'Pan' })).value;
    expect(await codeOf(h.cuadra.sans.undoMove(s.id, other.id))).toBe('not_found');
  });
  it('su cuenta no se archiva, ni se renombra, ni cambia de tipo por fuera; el san sigue moviéndose', async () => {
    const s = await create();
    expect(await codeOf(h.cuadra.accounts.archive(s.accountId!))).toBe('account_held');
    expect(await codeOf(h.cuadra.accounts.update(s.accountId!, { type: 'card' }))).toBe('account_held');
    expect(await codeOf(h.cuadra.accounts.update(s.accountId!, { name: 'Otra' }))).toBe('account_held');
    day('2026-03-15');
    expect((await h.cuadra.sans.put(s.id)).value.state).toMatchObject({ putMinor: 200_000 });
  });
  it('la proyección baja con cada cuota y sube con la mano; lo que queda hasta cobrar también la cuenta', async () => {
    await create();
    const f = await h.cuadra.forecast.get(ws, { days: 60 });
    const at = (d: string) => f.points.find((p) => p.date === d)!.balanceMinor;
    expect([at('2026-03-14'), at('2026-03-15'), at('2026-04-29'), at('2026-04-30')]).toEqual([10_000_000, 9_800_000, 9_400_000, 11_200_000]);
    await h.cuadra.schedules.create({ workspaceId: ws, kind: 'income', accountId: bank, amountMinor: 100, description: 'Sueldo', rule: { freq: 'month', days: [31], startDate: '2026-03-31' } });
    expect(await h.cuadra.payday.get(ws)).toMatchObject({ outMinor: 200_000, leftMinor: 9_800_000 });
  });
  it('con dos números se pone doble y se cobra dos veces', async () => {
    const s = await create({ mine: [2, 5] });
    day('2026-03-31');
    await h.cuadra.sans.put(s.id);
    await h.cuadra.sans.put(s.id);
    const after = (await h.cuadra.sans.receive(s.id)).value;
    expect(after.state).toMatchObject({ putMinor: 800_000, receivedMinor: 2_000_000, owingMinor: 1_200_000, nextMine: { number: 5 } });
  });
});

describe('empezar a llevarlo a mitad', () => {
  it('lo de antes entra como saldo de partida, sin tocar mis cuentas, y solo se pide lo que falta', async () => {
    day('2026-05-20');
    const s = await create({ priorRounds: 5 });
    expect(s.state).toMatchObject({ putMinor: 1_000_000, receivedMinor: 2_000_000, owingMinor: 1_000_000, toPutMinor: 1_000_000, lateRounds: 0 });
    expect(s.contribution!.next!.dueDate).toBe('2026-05-31');
    expect(await balance(cash)).toBe(10_000_000);
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-05-20', to: '2026-12-31' })).every((i) => i.amountMinor === 200_000)).toBe(true);
    expect(await spent()).toEqual([0, 0]);
  });
  it('si mi número no ha salido, me deben lo que llevo puesto', async () => {
    day('2026-04-20');
    expect((await create({ priorRounds: 3 })).state).toMatchObject({ owedMinor: 600_000, nextMine: { number: 4 } });
  });
});

describe('organizarlo', () => {
  it('sin número propio no toca ninguna cuenta; lleva quién puso cada ronda', async () => {
    const s = await create({ mine: [], organizer: true, accountId: undefined, members: [{ number: 1, name: 'Luis' }, { number: 2, name: 'Marta' }], numbers: 3 });
    expect(s).toMatchObject({ state: null, contribution: null, organizer: true });
    await h.cuadra.sans.setPaid(s.id, { round: 1, number: 1, paid: true });
    await h.cuadra.sans.setPaid(s.id, { round: 1, number: 3, paid: true });
    day('2026-03-16');
    let v = await get(s.id);
    expect(v.board!.rounds[0]).toMatchObject({ collectedMinor: 400_000, missing: [2], state: 'late' });
    expect(v.board!.late).toEqual([{ number: 2, rounds: [1] }]);
    expect(v.turns.map((t) => t.name)).toEqual(['Luis', 'Marta', null]);
    await h.cuadra.sans.setPaid(s.id, { round: 1, number: 3, paid: false });
    v = await get(s.id);
    expect(v.board!.rounds[0]!.missing).toEqual([2, 3]);
    await h.cuadra.sans.setMember(s.id, { number: 2, name: '' });
    expect((await get(s.id)).turns[1]!.name).toBeNull();
    expect((await totalsOf(h.driver, ws)).count).toBe(1); // solo el saldo inicial de antes
  });
});

describe('organizarlo con número propio', () => {
  it('poner mi cuota me tacha en el tablero, y mi número no se marca a mano', async () => {
    const s = await create({ organizer: true });
    const mine = s.terms.mine[0]!;
    expect(s.board!.rounds[0]!.missing).toContain(mine);
    const { value } = await h.cuadra.sans.put(s.id);
    expect(value.board!.rounds[0]!.missing).not.toContain(mine);
    expect(value.board!.rounds[1]!.missing).toContain(mine);
    await expect(h.cuadra.sans.setPaid(s.id, { round: 2, number: mine, paid: true })).rejects.toMatchObject({ code: 'san_invalid' });
  });
});

describe('cambiarlo y cerrarlo', () => {
  it('el nombre y la cuenta de donde sale se cambian; la agenda lo sigue', async () => {
    const s = await create();
    await h.cuadra.sans.update(s.id, { name: 'San del trabajo', accountId: bank });
    const [item] = await h.cuadra.schedules.agenda(ws, { from: '2026-03-10', to: '2026-03-20' });
    expect(item).toMatchObject({ description: 'San del trabajo', accountId: bank });
    expect((await h.cuadra.accounts.list(ws, { includeArchived: true })).find((a) => a.heldFor === 'san')!.name).toBe('San del trabajo');
    expect((await h.cuadra.sans.update(s.id, { name: 'San del trabajo' })).auditActionId).toBeNull();
  });
  it('terminado, se cierra solo con un toque y deja de pedirse', async () => {
    const s = await create({ numbers: 2, mine: [1] });
    day('2026-04-01');
    await h.cuadra.sans.put(s.id);
    await h.cuadra.sans.put(s.id);
    await h.cuadra.sans.receive(s.id);
    expect((await get(s.id)).state).toMatchObject({ done: true });
    expect((await h.cuadra.sans.close(s.id)).value.closedAt).not.toBeNull();
    expect(await h.cuadra.sans.list(ws)).toEqual([]);
    expect(await h.cuadra.sans.list(ws, { includeClosed: true })).toHaveLength(1);
    expect(await codeOf(h.cuadra.sans.put(s.id))).toBe('san_closed');
  });
  it('si se cayó con dinero dentro, hay que decir que se da por perdido: ahí sí es un gasto', async () => {
    const s = await create();
    day('2026-03-31');
    await h.cuadra.sans.put(s.id);
    await h.cuadra.sans.put(s.id);
    expect(await codeOf(h.cuadra.sans.close(s.id))).toBe('san_open_position');
    await h.cuadra.sans.close(s.id, { writeOff: true });
    expect(await spent()).toEqual([0, 400_000]);
    expect(await balance(cash)).toBe(9_600_000);
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-03-31', to: '2026-12-31' }))).toEqual([]);
    // Fue un error: vuelve a estar abierto, con la agenda otra vez en marcha.
    const back = (await h.cuadra.sans.reopen(s.id)).value;
    expect(back).toMatchObject({ closedAt: null, state: { putMinor: 400_000, owedMinor: 400_000 } });
    expect(await spent()).toEqual([0, 0]);
    expect(back.contribution!.next!.dueDate).toBe('2026-04-15');
  });
  it('lo imposible no deja nada a medias', async () => {
    expect(await codeOf(h.cuadra.sans.create({ ...base(), mine: [11] }))).toBe('san_invalid');
    expect(await codeOf(h.cuadra.sans.create({ ...base(), mine: [] }))).toBe('san_invalid');
    expect(await codeOf(h.cuadra.sans.create({ ...base(), name: ' ' }))).toBe('name_required');
    expect(await codeOf(h.cuadra.sans.create({ ...base(), accountId: 'nada' }))).toBe('not_found');
    expect(await h.cuadra.accounts.list(ws, { includeArchived: true })).toHaveLength(2);
    expect(await h.cuadra.sans.list(ws)).toEqual([]);
  });
  it('dos sanes con el mismo nombre conviven', async () => {
    await create();
    await create({ numbers: 5 });
    expect((await h.cuadra.sans.list(ws)).map((s) => s.name)).toEqual(['San de Ana', 'San de Ana']);
  });
});

it('propiedad: puesto + por poner = cuota × números, el dinero no se crea ni se pierde y nada es gasto ni ingreso', async () => {
  const r = prng(5);
  for (let i = 0; i < 6; i += 1) {
    const numbers = r.int(2, 8);
    const mine = [r.int(1, numbers)];
    const quotaMinor = r.int(1, 90_000);
    const priorRounds = r.int(0, numbers - 1);
    const s = await create({ name: `San ${i}`, numbers, mine, quotaMinor, priorRounds, freq: 'week', days: [6], startDate: '2026-01-03' });
    const opening = await balance(cash) + await balance(bank) + (s.state!.putMinor - s.state!.receivedMinor);
    for (let step = 0; step < 14; step += 1) {
      const now = await get(s.id);
      const roll = r.next();
      if (roll < 0.55 && now.state!.toPutMinor > 0) await h.cuadra.sans.put(s.id, { accountId: r.pick([cash, bank]) });
      else if (roll < 0.75 && now.state!.toReceiveMinor > 0) await h.cuadra.sans.receive(s.id, { accountId: r.pick([cash, bank]) });
      else if (now.moves.length > 0) await h.cuadra.transactions.void(r.pick(now.moves).transactionId, 'azar');
      const { state } = await get(s.id);
      expect(state!.putMinor + state!.toPutMinor).toBe(quotaMinor * numbers);
      expect(state!.receivedMinor + state!.toReceiveMinor).toBe(quotaMinor * numbers);
      expect(await balance(cash) + await balance(bank) + (state!.putMinor - state!.receivedMinor)).toBe(opening);
      expect(await spent()).toEqual([0, 0]);
    }
  }
}, 30_000);
