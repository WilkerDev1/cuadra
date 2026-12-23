// Los avisos salen de la misma lista: lo que sonará un día es lo que Pendientes pedirá ese día.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { addDays } from '../dates';
import { PLAN_DAYS, ringDays, ringsBetween, type Ring } from '../notices/rings';
import type { AttentionItem, AttentionKind, Id } from '../types';
import type { CreateScheduleInput } from './schedules';
import { seedAccount, seedWorkspace } from './movements.testkit';

const T = '2026-06-01T00:00:00.000Z';
const TODAY = '2026-06-15'; // lunes
let h: TestCuadra;
let ws: Id;
let cash: Id;

beforeEach(async () => {
  h = await createTestCuadra();
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' });
  await h.cuadra.settings.set('backup.lastVerifiedAt', '2026-06-14T12:00:00.000Z');
});
afterEach(() => h.driver.close());

const fixed = async (input: Partial<CreateScheduleInput> = {}) =>
  (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 5_000, description: 'Alquiler', rule: { freq: 'month', startDate: '2026-06-20' }, ...input })).value.id;
const debt = async (side: 'owe' | 'owed', name: string, dueDate: string, amountMinor = 70_707) =>
  (await h.cuadra.debts.create({ workspaceId: ws, side, name, dueDate, initial: { amountMinor, date: '2026-06-01' } })).value.id;
const invoice = async (name: string, dueDate: string) => {
  const contactId = (await h.cuadra.contacts.create({ workspaceId: ws, name })).value.id;
  const draft = await h.cuadra.invoices.create({ workspaceId: ws, contactId, issueDate: '2026-06-01', dueDate, lines: [{ description: 'Trabajo', unitPriceMinor: 80_808 }] });
  return (await h.cuadra.invoices.issue(draft.value.id)).value.id;
};
const declares = () =>
  h.driver.run("INSERT INTO fiscal_profiles (workspace_id, legal_name, person, regime, size, billing, has_employees, created_at, updated_at) VALUES (?, 'X', 'company', 'ordinary', 'small', 'paper', 0, ?, ?)", [ws, T, T]);
const rings = () => h.cuadra.notices.rings();
const days = (list: readonly Ring[], kind: AttentionKind) => list.filter((r) => r.kind === kind).map((r) => r.on);

describe('cuándo suena cada cosa', () => {
  const item = (kind: AttentionKind, date: string | null, facts: AttentionItem['facts'] = {}): AttentionItem => ({
    key: `${kind}:x`, kind, destination: 'upcoming', urgency: 'now', count: 1, amountMinor: 1, date, ref: null, facts,
  });
  it.each([
    ['un fijo: el día y tres después', item('schedule_due', '2026-06-20'), ['2026-06-20', '2026-06-23']],
    ['lo que me deben: el día y a la semana', item('debt_due', '2026-06-20', { side: 'owed' }), ['2026-06-20', '2026-06-27']],
    ['lo que debo: tres días antes y el día', item('debt_due', '2026-06-20', { side: 'owe' }), ['2026-06-17', '2026-06-20']],
    ['el corte de una tarjeta, como lo que debo', item('card_due', '2026-06-20'), ['2026-06-17', '2026-06-20']],
    ['una factura: al día siguiente y a los quince', item('invoice_overdue', '2026-06-20'), ['2026-06-21', '2026-07-05']],
    ['el dinero que no alcanza: tres días antes', item('forecast_short', '2026-06-20'), ['2026-06-17']],
    // El 20 cae sábado: se avisa desde la fecha de la regla, y el viernes, no el lunes al que se corre.
    ['un plazo: cinco días antes y el laborable anterior a la fecha de la regla', item('filing_due', '2026-06-22', { nominal: '2026-06-20' }), ['2026-06-15', '2026-06-19']],
    ['un mes sin cerrar: el día 5', item('period_open', '2026-06-01'), ['2026-06-05']],
    ['el respaldo: al cumplirse', item('backup_overdue', '2026-06-20'), ['2026-06-20']],
  ] as const)('%s', (_, it, expected) => expect(ringDays(it)).toEqual(expected));

  it('lo demás se ve y no suena', () => {
    for (const kind of ['schedule_held', 'account_negative', 'integrity_failed', 'question_open', 'goal_over_balance', 'statement_open', 'batch_unbalanced', 'duplicate', 'signal', 'cash_uncounted', 'account_unreconciled'] as const)
      expect(ringDays(item(kind, '2026-06-20')), kind).toEqual([]);
    expect(ringDays(item('schedule_due', null))).toEqual([]);
  });

  it('pospuesto, suena el día en que vuelve', () => {
    const late = item('schedule_due', '2026-06-10');
    const source = { workspaceId: 'w', itemsOn: () => [late, item('duplicate', '2026-06-10')], snoozed: { [late.key]: '2026-06-18', 'duplicate:x': '2026-06-18' } };
    expect(ringsBetween(source, '2026-06-15', '2026-06-20').map((r) => [r.key, r.on])).toEqual([[late.key, '2026-06-18']]);
  });
});

describe('una sola lista', () => {
  it('el corte de una tarjeta suena antes y el día, y el siguiente también cae en los 35 días', async () => {
    const card = await seedAccount(h, ws, { name: 'Visa', type: 'card' });
    const spend = (amountMinor: number, date: string) => h.cuadra.transactions.create({ accountId: card, kind: 'expense', amountMinor, date, description: 'Compra' });
    await h.cuadra.cards.setTerms(card, { closingDay: 25, dueDay: 30 });
    await spend(18_000, '2026-05-20');
    await spend(9_000, '2026-06-10'); // entra en el corte del 25 de junio
    const plan = (await rings()).filter((r) => r.kind === 'card_due');
    expect(plan.map((r) => [r.on, r.dueOn, r.facts['name']])).toEqual([
      ['2026-06-27', '2026-06-30', 'Visa'],
      ['2026-06-30', '2026-06-30', 'Visa'],
    ]);
    for (const on of plan.map((r) => r.on)) {
      h.clock.setToday(on);
      const seen = (await h.cuadra.attention.list(ws)).filter((i) => i.kind === 'card_due');
      expect(seen.map((i) => [i.key, i.date]), on).toEqual([[`card_due:${card}`, '2026-06-30']]);
    }
    h.clock.setToday(TODAY);
  });

  it('cada aviso de los próximos 35 días está ese día en Pendientes, y lo que se resuelve deja de sonar', async () => {
    await declares();
    const rent = await fixed();
    await fixed({ description: 'Luz', amountIsEstimate: true, rule: { freq: 'week', startDate: '2026-06-17' } });
    await fixed({ description: 'Internet', mode: 'auto', rule: { freq: 'month', startDate: '2026-06-18' } });
    await h.cuadra.schedules.pause(await fixed({ description: 'Gimnasio' }));
    await debt('owe', 'Suplidor', '2026-06-25');
    await debt('owed', 'Juana', '2026-06-22');
    await debt('owed', 'Sin fecha', '2026-12-31');
    await invoice('Pedro', '2026-06-30');
    await fixed({ description: 'Colegio', amountMinor: 1_500_000, rule: { freq: 'month', startDate: '2026-07-10' } });
    await h.cuadra.settings.set('backup.lastVerifiedAt', '2026-06-01T12:00:00.000Z');
    const plan = await rings();
    expect(new Set(plan.map((r) => r.kind))).toEqual(new Set<AttentionKind>(['schedule_due', 'debt_due', 'invoice_overdue', 'filing_due', 'forecast_short', 'period_open', 'backup_overdue']));
    expect(plan.every((r) => r.on >= TODAY && r.on <= addDays(TODAY, PLAN_DAYS - 1))).toBe(true);
    expect(plan.filter((r) => r.facts['description'] === 'Internet' || r.facts['description'] === 'Gimnasio')).toEqual([]);
    for (const on of new Set(plan.map((r) => r.on))) {
      h.clock.setToday(on);
      await h.cuadra.schedules.runDue(ws);
      const seen = new Set((await h.cuadra.attention.list(ws)).map((i) => i.key));
      expect(plan.filter((r) => r.on === on && !seen.has(r.key)).map((r) => r.key), on).toEqual([]);
    }
    h.clock.setToday(TODAY);
    await h.cuadra.schedules.post(rent, '2026-06-20');
    expect((await rings()).filter((r) => r.key === `schedule_due:${rent}:2026-06-20`)).toEqual([]);
  });

  it('ningún monto en lo que se guarda para avisar', async () => {
    await declares();
    await fixed({ amountMinor: 1_234_567 });
    await debt('owe', 'Suplidor', '2026-06-25');
    await invoice('Pedro', '2026-06-30');
    const text = JSON.stringify(await rings());
    expect(text).toContain('Suplidor');
    for (const amount of ['1234567', '70707', '80808']) expect(text).not.toContain(amount);
  });
});

it('un espacio callado o archivado no suena, y el respaldo suena una vez aunque haya varios', async () => {
  const other = await seedWorkspace(h, { name: 'Casa' });
  const box = await seedAccount(h, other, { name: 'Caja' });
  await h.cuadra.transactions.create({ accountId: box, kind: 'income', amountMinor: 1, date: '2026-06-10', description: 'x' });
  await h.cuadra.schedules.create({ workspaceId: other, kind: 'expense', accountId: box, amountMinor: 5, description: 'Luz', rule: { freq: 'month', startDate: '2026-06-20' } });
  expect(days(await rings(), 'schedule_due')).toEqual(['2026-06-20', '2026-06-23']);
  expect((await rings()).filter((r) => r.kind === 'backup_overdue')).toMatchObject([{ workspaceId: null, on: '2026-07-14' }]);
  await h.cuadra.settings.setWs(other, 'attention.muted', true);
  expect(days(await rings(), 'schedule_due')).toEqual([]);
  await h.cuadra.settings.setWs(other, 'attention.muted', false);
  await h.cuadra.workspaces.archive(other);
  expect(days(await rings(), 'schedule_due')).toEqual([]);
});

it('leer lo que viene no escribe nada', async () => {
  await fixed();
  const events: unknown[] = [];
  const off = h.cuadra.subscribe((e) => events.push(e));
  await rings();
  expect(events).toEqual([]);
  off();
});
