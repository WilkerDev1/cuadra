// Los fijos llevan sus impuestos: los de la última vez, con la tasa de cada fecha y sobre lo que se paga ahora.
import { beforeEach, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id, Tax } from '../types';
import { codeOf, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import type { CreateScheduleInput } from './schedules';

let t: TestCuadra;
let ws: Id;
let caja: Id;
let cat: SeededField;
let tax: Record<string, Tax>;

beforeEach(async () => {
  t = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(t);
  caja = await seedAccount(t, ws);
  cat = await seedField(t, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Alquiler', 'Ventas'] });
  await t.cuadra.taxes.enable(ws);
  tax = Object.fromEntries((await t.cuadra.taxes.list(ws, { includeInactive: true })).map((x) => [x.key, x]));
});

const id = (key: string) => tax[key]!.id;
const taxes = (...keys: string[]) => keys.map((k) => ({ taxId: id(k) }));
const rent = async (over: Partial<CreateScheduleInput> = {}): Promise<Id> =>
  (
    await t.cuadra.schedules.create({
      workspaceId: ws, kind: 'expense', accountId: caja, amountMinor: 118_000, description: 'Alquiler',
      values: { [cat.id]: { type: 'list', optionId: cat.options['Alquiler']! } }, rule: { freq: 'month', startDate: '2026-04-01' }, ...over,
    })
  ).value.id;
const post = async (s: Id, due: string, over = {}) => (await t.cuadra.schedules.post(s, due, over)).value.transaction;

it('cada vez trae los de la anterior, y corregirlos una vez vale para las siguientes', async () => {
  const s = await rent();
  expect((await post(s, '2026-04-01')).taxes).toEqual([]);
  const may = await post(s, '2026-05-01', { taxes: taxes('itbis_18') });
  expect(may.taxes).toEqual([{ taxId: id('itbis_18'), baseMinor: 100_000, amountMinor: 18_000 }]);
  // Otro monto: se calcula sobre lo que se paga ahora.
  expect((await post(s, '2026-06-01', { amountMinor: 236_000 })).taxes).toEqual([{ taxId: id('itbis_18'), baseMinor: 200_000, amountMinor: 36_000 }]);
  // En julio la retención a personas es otra: la hereda con la tasa de su fecha.
  await post(s, '2026-07-01', { taxes: taxes('itbis_18', 'ret_isr_15') });
  expect((await post(s, '2026-08-01')).taxes.map((x) => x.taxId).sort()).toEqual([id('itbis_18'), id('ret_isr_15')].sort());
  // Quitarlos también es una respuesta.
  expect((await post(s, '2026-09-01', { taxes: [] })).taxes).toEqual([]);
  expect((await post(s, '2026-10-01')).taxes).toEqual([]);
  expect((await t.cuadra.integrity.verify(ws)).ok).toBe(true);
});

it('una retención anotada antes del cambio de ley se propone después con la tasa nueva', async () => {
  const s = await rent();
  await post(s, '2026-06-01', { taxes: taxes('ret_isr_10') });
  expect((await post(s, '2026-07-01')).taxes.map((x) => x.taxId)).toEqual([id('ret_isr_15')]);
});

it('la primera vez toma los de su categoría, también si se registra solo o en bloque', async () => {
  await t.cuadra.taxes.setDefaults({ optionId: cat.options['Alquiler']!, direction: 'out', taxIds: [id('itbis_18')] });
  const auto = await rent({ mode: 'auto', rule: { freq: 'month', startDate: '2026-06-15' } });
  const { posted } = await t.cuadra.schedules.runDue(ws);
  expect(posted.map((p) => [p.scheduleId, p.transaction.taxes.map((x) => x.taxId)])).toEqual([[auto, [id('itbis_18')]]]);
  const s = await rent();
  const m = await t.cuadra.schedules.postMany(ws, [{ scheduleId: s, dueDate: '2026-04-01' }, { scheduleId: s, dueDate: '2026-05-01', taxes: [] }, { scheduleId: s, dueDate: '2026-06-01' }]);
  expect(m.value.done.map((p) => p.transaction.taxes.length)).toEqual([1, 0, 1]);
});

it('lo que no lleva impuestos sigue sin llevarlos: transferencias, abonos y montos en cero', async () => {
  await t.cuadra.taxes.setDefaults({ optionId: cat.options['Alquiler']!, direction: 'out', taxIds: [id('itbis_18')] });
  const bank = await seedAccount(t, ws, { name: 'Banco' });
  const transfer = await rent({ kind: 'transfer', toAccountId: bank });
  expect((await post(transfer, '2026-04-01')).taxes).toEqual([]);
  expect(await codeOf(t.cuadra.schedules.post(transfer, '2026-05-01', { taxes: taxes('itbis_18') }))).toBe('tax_not_applicable');
  const debt = (await t.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Préstamo', initial: { kind: 'plain', amountMinor: 500_000, date: '2026-04-01' } })).value;
  expect((await post(await rent({ debtId: debt.id }), '2026-04-01')).taxes).toEqual([]);
  expect((await post(await rent(), '2026-04-01', { amountMinor: 0 })).taxes).toEqual([]);
});

it('sin impuestos en el espacio no cuesta ni un viaje', async () => {
  const other = await createTestCuadra();
  const w = await seedWorkspace(other);
  const a = await seedAccount(other, w);
  const s = (await other.cuadra.schedules.create({ workspaceId: w, kind: 'expense', accountId: a, amountMinor: 100, description: 'Luz', rule: { freq: 'month', startDate: '2026-06-01' } })).value.id;
  const seen: string[] = [];
  const all = other.driver.all.bind(other.driver);
  other.driver.all = ((sql: string, params?: never) => (seen.push(sql), all(sql, params))) as typeof other.driver.all;
  await other.cuadra.schedules.post(s, '2026-06-01');
  expect(seen.filter((q) => /schedule_occurrences o JOIN transactions x/.test(q))).toEqual([]);
});
