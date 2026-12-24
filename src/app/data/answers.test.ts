// Registrar un fijo de un toque desde Buscar: solo lo que ya toca, con su monto y sin nada que mirar antes.
import { afterEach, beforeEach, expect, it } from 'vitest';
import type { CreateScheduleInput, Id } from '../../core';
import { seedAccount, seedWorkspace } from '../../core/services/movements.testkit';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { dueNow } from './answers';

let h: TestCuadra;
let ws: Id;
let bank: Id;
const today = '2026-06-15';
beforeEach(async () => {
  h = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(h);
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
});
afterEach(() => h.driver.close());

const make = async (over: Partial<CreateScheduleInput> = {}): Promise<Id> =>
  (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 185_000, description: 'Internet', rule: { freq: 'month', startDate: '2026-05-05' }, ...over })).value.id;
const due = (id: Id) => dueNow(h.cuadra, ws, id, today);

it('solo la única que toca y de este mes: con varias, o con una atrasada de otro mes, el toque no diría cuál', async () => {
  const id = await make();
  expect(await due(id)).toBeNull(); // mayo y junio sin registrar
  await h.cuadra.schedules.post(id, '2026-05-05');
  expect(await due(id)).toEqual({ scheduleId: id, dueDate: '2026-06-05' });
  await h.cuadra.schedules.post(id, '2026-06-05');
  // La de julio no se adelanta sin verla.
  expect(await due(id)).toBeNull();
  expect(await due(await make({ description: 'Vieja cuota', rule: { freq: 'year', startDate: '2026-05-31' } }))).toBeNull();
});

it('la de hoy cuenta; la que cambia de monto, la que algo impide y la que ya parece anotada se miran en su ficha', async () => {
  expect(await due(await make({ rule: { freq: 'month', startDate: today } }))).toMatchObject({ dueDate: today });
  expect(await due(await make({ description: 'Luz', amountIsEstimate: true, rule: { freq: 'month', startDate: today } }))).toBeNull();
  const water = await make({ description: 'Agua', amountMinor: 60_000, rule: { freq: 'month', startDate: '2026-06-10' } });
  await h.cuadra.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 60_000, date: '2026-06-10', description: 'Agua' });
  expect(await due(water)).toBeNull();
  const gym = await make({ description: 'Gimnasio', rule: { freq: 'month', startDate: today }, accountId: await seedAccount(h, ws, { name: 'Vieja', type: 'bank' }) });
  const old = (await h.cuadra.schedules.get(gym)).accountId;
  await h.cuadra.accounts.archive(old);
  expect(await due(gym)).toBeNull();
});
