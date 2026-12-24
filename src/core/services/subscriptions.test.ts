// Suscripciones sobre el libro: se detectan con lo anotado, se aceptan de un toque, y dicen lo que nadie avisa.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id } from '../types';
import { codeOf, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

let h: TestCuadra;
let ws: Id;
let bank: Id;
let card: Id;
let category: SeededField;
beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(h);
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  card = await seedAccount(h, ws, { name: 'Visa', type: 'card' });
  category = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Suscripciones', 'Casa'] });
});
afterEach(() => h.driver.close());

const subs = () => h.cuadra.subscriptions;
const pay = async (description: string, dates: string[], amount: number | number[], account = card) => {
  const ids: Id[] = [];
  for (const [i, date] of dates.entries()) {
    ids.push((await h.cuadra.transactions.create({ accountId: account, kind: 'expense', amountMinor: typeof amount === 'number' ? amount : amount[i]!, date, description })).value.id);
  }
  return ids;
};
const monthly = (day: number, startDate = `2026-07-${String(day).padStart(2, '0')}`) => ({ freq: 'month' as const, days: [day], startDate });
const make = (description: string, amountMinor: number, extra = {}) => subs().create({ workspaceId: ws, accountId: card, amountMinor, description, rule: monthly(10), ...extra });

describe('detectarlas', () => {
  it('un servicio conocido basta verlo dos meses, aunque el cargo venga escrito distinto', async () => {
    await pay('NETFLIX.COM 866-579-7172', ['2026-05-10'], 69_500);
    await pay('Netflix', ['2026-06-10'], 69_500);
    const [s, ...rest] = await subs().suggest(ws);
    expect(rest).toEqual([]);
    expect(s).toMatchObject({ service: { name: 'Netflix', kind: 'video' }, pattern: 'monthly', times: 2, draft: { accountId: card, amountMinor: 69_500, description: 'Netflix', rule: { days: [10], startDate: '2026-07-10' } } });
  });
  it('en dólares el monto se mueve con la tasa: sigue siendo la misma', async () => {
    await pay('Spotify', ['2026-04-03', '2026-05-03', '2026-06-04'], [36_100, 36_900, 36_400]);
    expect(await subs().suggest(ws)).toMatchObject([{ service: { key: 'spotify' }, draft: { amountIsEstimate: true } }]);
  });
  it('una vez al año, con dos veces basta', async () => {
    await pay('Dominio de la web', ['2025-02-20', '2026-02-18'], 120_000);
    await pay('Marbete', ['2025-01-10', '2026-01-12'], 150_000);
    const all = await h.cuadra.schedules.suggest(ws);
    expect(all.map((s) => [s.draft.description, s.pattern, s.draft.rule.startDate])).toEqual([['Marbete', 'yearly', '2027-01-12'], ['Dominio de la web', 'yearly', '2027-02-18']]);
    expect(await subs().suggest(ws)).toEqual([]); // no son suscripciones: salen como fijos
  });
  it('lo que lleva la categoría de suscripciones también cuenta, aunque no se conozca', async () => {
    for (const date of ['2026-04-05', '2026-05-05', '2026-06-05']) {
      await h.cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 50_000, date, description: 'Revista del barrio', values: { [category.id]: { type: 'list', optionId: category.options['Suscripciones']! } } });
    }
    expect(await subs().suggest(ws)).toMatchObject([{ service: null, draft: { description: 'Revista del barrio' } }]);
  });
  it('el alquiler no es una suscripción', async () => {
    await pay('Alquiler', ['2026-04-01', '2026-05-01', '2026-06-01'], 1_800_000, bank);
    expect(await subs().suggest(ws)).toEqual([]);
    expect(await h.cuadra.schedules.suggest(ws)).toHaveLength(1);
  });
  it('se acepta con un toque y deja de salir; los cobros vistos son su historia', async () => {
    const ids = await pay('Netflix', ['2026-04-10', '2026-05-10', '2026-06-10'], [59_500, 69_500, 69_500]);
    const [s] = await subs().suggest(ws);
    await subs().accept(ws, s!.key);
    expect(await subs().suggest(ws)).toEqual([]);
    const { active } = await subs().overview(ws);
    expect(active).toMatchObject([{ description: 'Netflix', status: 'active', next: { dueDate: '2026-07-10' }, priceChange: { fromMinor: 59_500, toMinor: 69_500, since: '2026-05-10' } }]);
    expect(active[0]!.charges.map((c) => c.transactionId)).toEqual(ids);
  });
  it('rechazada no vuelve a preguntar, y sobrevive a otro cobro', async () => {
    await pay('Netflix', ['2026-04-10', '2026-05-10'], 69_500);
    const [s] = await subs().suggest(ws);
    await subs().dismiss(ws, s!.key);
    expect(await subs().suggest(ws)).toEqual([]);
    await pay('NETFLIX.COM', ['2026-06-10'], 69_500);
    expect(await subs().suggest(ws)).toEqual([]);
    expect(await codeOf(subs().accept(ws, 'nada'))).toBe('not_found');
    await subs().dismiss(ws, s!.key, false);
    expect(await subs().suggest(ws)).toHaveLength(1);
  });
  it('rechazada sigue rechazada en el espacio que sale de un respaldo', async () => {
    for (const date of ['2026-04-05', '2026-05-05', '2026-06-05']) {
      await h.cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 50_000, date, description: 'Revista: del barrio', values: { [category.id]: { type: 'list', optionId: category.options['Suscripciones']! } } });
    }
    const [s] = await subs().suggest(ws);
    expect(s!.key).toContain(`${bank}|`); // no la conoce el catálogo: su clave lleva la cuenta
    const { blob: before } = await h.cuadra.backup.export({ scope: 'workspace', workspaceId: ws });
    expect(await subs().suggest((await h.cuadra.backup.importWorkspace(before, ws)).value.id)).toHaveLength(1);
    await subs().dismiss(ws, s!.key);
    const { blob } = await h.cuadra.backup.export({ scope: 'workspace', workspaceId: ws });
    expect(await subs().suggest((await h.cuadra.backup.importWorkspace(blob, ws)).value.id)).toEqual([]);
  });
});

describe('lo que suman', () => {
  it('al mes y al año, las de más peso primero; ni la prueba ni la pausada suman', async () => {
    await make('Spotify', 36_000);
    await make('Hosting', 480_000, { rule: { freq: 'year', startDate: '2026-11-02' } });
    await make('Netflix', 69_500);
    await make('Disney+', 50_000, { trialEndsOn: '2026-07-09' });
    const paused = (await make('Gimnasio', 200_000)).value;
    await h.cuadra.schedules.pause(paused.scheduleId);
    const o = await subs().overview(ws);
    expect(o.active.map((s) => [s.description, s.status, s.monthlyMinor, s.yearlyMinor])).toEqual([
      ['Gimnasio', 'paused', 200_000, 2_400_000], ['Netflix', 'active', 69_500, 834_000], ['Disney+', 'trial', 50_000, 600_000], ['Hosting', 'active', 40_000, 480_000], ['Spotify', 'active', 36_000, 432_000],
    ]);
    expect(o).toMatchObject({ monthlyMinor: 145_500, yearlyMinor: 1_746_000, approximate: false });
  });
  it('dos de lo mismo se señalan una a la otra', async () => {
    const a = (await make('Spotify', 36_000)).value.scheduleId;
    const b = (await make('Apple Music', 30_000)).value.scheduleId;
    await make('Netflix', 69_500);
    const { active } = await subs().overview(ws);
    expect(Object.fromEntries(active.map((s) => [s.description, s.sameKindIds]))).toEqual({ Spotify: [b], 'Apple Music': [a], Netflix: [] });
  });
});

describe('prueba gratis', () => {
  it('dice cuántos días quedan; se cambia y se quita', async () => {
    const id = (await make('Disney+', 50_000, { trialEndsOn: '2026-06-20' })).value.scheduleId;
    expect((await subs().overview(ws)).active[0]).toMatchObject({ status: 'trial', trial: { endsOn: '2026-06-20', daysLeft: 5 } });
    h.clock.setToday('2026-06-21');
    expect((await subs().overview(ws)).active[0]).toMatchObject({ status: 'active', trial: { state: 'over' } });
    expect((await subs().setTrial(id, null)).value.trial).toBeNull();
  });
});

describe('cancelarla', () => {
  it('queda en el historial con lo que se deja de pagar, y no se pide más', async () => {
    const id = (await make('Netflix', 69_500)).value.scheduleId;
    const m = await subs().cancel(id);
    expect(m.value).toMatchObject({ status: 'cancelled', cancelledOn: '2026-06-15', next: null, yearlyMinor: 834_000 });
    const o = await subs().overview(ws);
    expect(o).toMatchObject({ active: [], monthlyMinor: 0, savedYearlyMinor: 834_000 });
    expect(o.cancelled).toHaveLength(1);
    expect(await h.cuadra.schedules.agenda(ws, { from: '2026-06-15', to: '2026-12-31' })).toEqual([]);
    expect((await h.cuadra.audit.list(ws, {})).items[0]).toMatchObject({ action: 'end', message: 'audit.subscription.cancel' });
  });
  it('si la cobran después, se ve: con su fecha y su monto', async () => {
    await pay('Netflix', ['2026-04-10', '2026-05-10'], 69_500);
    await subs().accept(ws, (await subs().suggest(ws))[0]!.key);
    const id = (await subs().overview(ws)).active[0]!.scheduleId;
    await subs().cancel(id, { on: '2026-05-20' });
    const [late] = await pay('NETFLIX.COM', ['2026-06-10'], 69_500);
    expect((await subs().overview(ws)).cancelled[0]).toMatchObject({ chargedAfter: [{ transactionId: late, date: '2026-06-10', amountMinor: 69_500 }] });
    // Y no se vuelve a proponer como si fuera nueva.
    expect(await subs().suggest(ws)).toEqual([]);
  });
  it('no se cancela en el futuro ni dos veces; se puede volver a poner en marcha', async () => {
    const id = (await make('Netflix', 69_500)).value.scheduleId;
    expect(await codeOf(subs().cancel(id, { on: '2026-07-01' }))).toBe('invalid_date');
    await subs().cancel(id);
    expect((await subs().cancel(id)).auditActionId).toBeNull();
    h.clock.setToday('2026-08-20');
    const back = (await subs().resume(id)).value;
    expect(back).toMatchObject({ status: 'active', cancelledOn: null, next: { dueDate: '2026-09-10' } });
    // Lo que cayó mientras estaba cancelada no se reclama.
    expect((await h.cuadra.schedules.get(id)).overdueCount).toBe(0);
  });
});

describe('deshacer', () => {
  it('la que se acaba de poner no queda como cancelada ni suma al ahorro', async () => {
    const m = await make('Netflix', 69_500);
    await h.cuadra.schedules.undo(m.auditActionId!);
    expect(await subs().overview(ws)).toMatchObject({ active: [], cancelled: [], monthlyMinor: 0, savedYearlyMinor: 0 });
    expect(await h.cuadra.schedules.list(ws, { includeEnded: true })).toEqual([]);
    expect((await h.cuadra.audit.list(ws, {})).items[0]).toMatchObject({ action: 'end', message: 'audit.schedule.undo_create', params: { description: 'Netflix' } });
    // Repetirlo no cambia nada.
    expect((await h.cuadra.schedules.undo(m.auditActionId!)).auditActionId).toBeNull();
  });
  it('tampoco la aceptada de una sugerencia', async () => {
    await pay('Netflix', ['2026-05-10', '2026-06-10'], 69_500);
    const m = await subs().accept(ws, (await subs().suggest(ws))[0]!.key);
    expect(await subs().suggest(ws)).toEqual([]);
    await h.cuadra.schedules.undo(m.auditActionId!);
    expect(await subs().overview(ws)).toMatchObject({ active: [], cancelled: [], savedYearlyMinor: 0 });
    expect(await subs().suggest(ws)).toHaveLength(1); // se vuelve a proponer
  });
  it('volver a ponerla en marcha: otra vez cancelada en su fecha, con lo que se cobró después y sin fechas omitidas', async () => {
    const id = (await make('Netflix', 69_500, { rule: monthly(10, '2026-06-10') })).value.scheduleId;
    await subs().cancel(id, { on: '2026-06-12' });
    h.clock.setToday('2026-09-20');
    const [late] = await pay('NETFLIX.COM', ['2026-07-10'], 69_500);
    const before = (await subs().overview(ws)).cancelled;
    const back = await subs().resume(id);
    expect((await h.cuadra.schedules.get(id)).occurrences.filter((o) => o.status === 'skipped')).toHaveLength(3);
    await h.cuadra.schedules.undo(back.auditActionId!);
    expect(before[0]).toMatchObject({ cancelledOn: '2026-06-12', chargedAfter: [{ transactionId: late }] });
    expect((await subs().overview(ws)).cancelled).toEqual(before);
    expect((await h.cuadra.schedules.get(id)).occurrences.filter((o) => o.status === 'skipped')).toEqual([]);
  });
});

describe('marcar un fijo que ya existía', () => {
  it('se marca, se desmarca y sigue siendo el mismo fijo', async () => {
    const s = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: card, amountMinor: 30_000, description: 'Google One', rule: monthly(3) })).value;
    expect((await subs().mark(s.id)).value).toMatchObject({ scheduleId: s.id, service: { kind: 'cloud' } });
    expect((await subs().overview(ws)).active).toHaveLength(1);
    await subs().unmark(s.id);
    expect((await subs().overview(ws)).active).toEqual([]);
    expect(await h.cuadra.schedules.list(ws)).toHaveLength(1);
    await subs().mark(s.id);
    expect((await subs().overview(ws)).active).toHaveLength(1);
    const income = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'income', accountId: bank, amountMinor: 1, description: 'Sueldo', rule: monthly(3) })).value;
    expect(await codeOf(subs().mark(income.id))).toBe('schedule_invalid');
    expect(await codeOf(subs().cancel('nada'))).toBe('not_found');
  });
  it('una suscripción no pasa a ser otra cosa; una que dejó de serlo, sí', async () => {
    const s = (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 30_000, description: 'Google One', rule: monthly(3) })).value;
    await subs().mark(s.id);
    await expect(h.cuadra.schedules.update(s.id, { kind: 'income' })).rejects.toMatchObject({ code: 'schedule_invalid', details: { field: 'kind' } });
    await subs().unmark(s.id);
    expect((await h.cuadra.schedules.update(s.id, { kind: 'income' })).value.kind).toBe('income');
  });

  it('un movimiento anulado no es un cobro', async () => {
    const ids = await pay('Netflix', ['2026-04-10', '2026-05-10', '2026-06-10'], [69_500, 69_500, 99_900]);
    await make('Netflix', 69_500);
    expect((await subs().overview(ws)).active[0]!.priceChange).toMatchObject({ toMinor: 99_900 });
    await h.cuadra.transactions.void(ids[2]!, 'error');
    expect((await subs().overview(ws)).active[0]).toMatchObject({ priceChange: null, charges: [{}, {}] });
  });
});

describe('lo que quizá ya no se usa', () => {
  const seen = async () => {
    await pay('Netflix', ['2026-03-10', '2026-04-10', '2026-05-10', '2026-06-10'], 69_500);
    return (await make('Netflix', 69_500)).value.scheduleId;
  };
  const one = async (id: Id) => (await subs().overview(ws)).active.find((v) => v.scheduleId === id)!;

  it('cuánto se lleva pagado, y la pregunta hasta que se contesta', async () => {
    const id = await seen();
    expect(await one(id)).toMatchObject({ paidMinor: 278_000, askUse: true });
    await subs().keep(id);
    expect(await one(id)).toMatchObject({ askUse: false, keptOn: h.clock.today() });
    await subs().keep(id, null);
    expect((await one(id)).askUse).toBe(true);
    // Pasado medio año, otra vez.
    await subs().keep(id);
    h.clock.setToday('2026-12-15');
    expect((await one(id)).askUse).toBe(true);
  });
  it('decir «sí, la sigo pagando» ya contesta: no se pregunta otra vez enseguida', async () => {
    await pay('Netflix', ['2026-03-10', '2026-04-10', '2026-05-10', '2026-06-10'], 69_500);
    const m = await subs().accept(ws, (await subs().suggest(ws))[0]!.key);
    expect(m.value).toMatchObject({ keptOn: h.clock.today(), askUse: false });
    expect(await one(m.value.scheduleId)).toMatchObject({ paidMinor: 278_000, askUse: false });
  });
  it('a prueba o en pausa no se pregunta', async () => {
    const id = await seen();
    await subs().setTrial(id, '2026-07-01');
    expect((await one(id)).askUse).toBe(false);
  });
  it('dos cobros sin verse: dice cuál fue el último', async () => {
    const id = await seen();
    expect((await one(id)).silentSince).toBeNull();
    h.clock.setToday('2026-08-15');
    expect((await one(id)).silentSince).toBe('2026-06-10');
  });
  it('solo de una que se lleva', async () => {
    expect(await codeOf(subs().keep('nada'))).toBe('not_found');
  });
});
