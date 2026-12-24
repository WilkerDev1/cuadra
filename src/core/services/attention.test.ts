// El registro de lo pendiente: qué sale, cuánto apura, a dónde lleva y cuándo se calla.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { AttentionItem, AttentionKind, Id } from '../types';
import type { CreateScheduleInput } from './schedules';
import { attentionAmount, attentionTotals, waitingCount } from './attention';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';

const T = '2026-06-01T00:00:00.000Z';
let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let card: Id;
let category: SeededField;

beforeEach(async () => {
  h = await createTestCuadra(); // lunes 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Caja' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  card = await seedAccount(h, ws, { name: 'Tarjeta', type: 'card' });
  category = await seedField(h, ws, { key: 'categoria', label: 'Categoría', type: 'list', role: 'category', options: ['Ventas', 'Compras'] });
  await h.cuadra.transactions.setOpening(cash, { amountMinor: 1_000_000, direction: 'in', date: '2026-01-01' });
  await h.cuadra.settings.set('backup.lastVerifiedAt', '2026-06-14T12:00:00.000Z');
});
afterEach(() => h.driver.close());

const list = () => h.cuadra.attention.list(ws);
const closing = (from: string | null = '2026-05-01', to = '2026-05-31') => h.cuadra.attention.closing(ws, { from, to }).then((r) => r.items);
const of = (items: AttentionItem[], kind: AttentionKind) => items.filter((i) => i.kind === kind);
const add = async (kind: 'income' | 'expense', amountMinor: number, opts: { accountId?: Id; date?: string; description?: string; loose?: boolean } = {}) =>
  (await h.cuadra.transactions.create({
    accountId: opts.accountId ?? cash, kind, amountMinor, date: opts.date ?? '2026-06-10', description: opts.description ?? `${kind} ${amountMinor}`,
    ...(opts.loose === true ? {} : { values: { [category.id]: { type: 'list', optionId: category.options[kind === 'income' ? 'Ventas' : 'Compras']! } } }),
  })).value.id;
const fixed = async (input: Partial<CreateScheduleInput> = {}) =>
  (await h.cuadra.schedules.create({ workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 5_000, description: 'Alquiler', rule: { freq: 'month', startDate: '2026-04-05' }, ...input })).value.id;
const run = (sql: string, params: Array<string | number | null>) => h.driver.run(sql, params);
const statement = async (accountId: Id, through: string, status: 'open' | 'done') => {
  const id = h.ids.next();
  await run('INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, status, done_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, 0, ?, ?, ?, ?)', [id, ws, accountId, 'manual', through, status, status === 'done' ? T : null, T, T]);
  return id;
};

it('un libro al día no pide nada, y uno vacío tampoco', async () => {
  expect(await list()).toEqual([]);
  const empty = await createTestCuadra();
  const id = await seedWorkspace(empty);
  expect(await empty.cuadra.attention.list(id)).toEqual([]);
  await empty.driver.close();
  await expect(h.cuadra.attention.list('no-existe')).rejects.toMatchObject({ code: 'not_found' });
});

describe('fijos', () => {
  it('una por fecha sin resolver, con la fecha en la clave y la más atrasada delante', async () => {
    const id = await fixed();
    const items = await list();
    expect(items.map((i) => i.key)).toEqual(['2026-04-05', '2026-05-05', '2026-06-05'].map((d) => `schedule_due:${id}:${d}`));
    expect(items[0]).toEqual({
      key: `schedule_due:${id}:2026-04-05`, kind: 'schedule_due', destination: 'upcoming', urgency: 'now', count: 1, amountMinor: 5_000, date: '2026-04-05',
      ref: { type: 'schedule', id, dueDate: '2026-04-05' }, facts: { description: 'Alquiler', kind: 'expense', estimate: 0, reason: 'confirm' },
    });
    await h.cuadra.schedules.skip(id, '2026-04-05');
    await h.cuadra.schedules.post(id, '2026-05-05');
    expect(await list()).toMatchObject([{ count: 1, date: '2026-06-05', amountMinor: 5_000 }]);
    await h.cuadra.schedules.post(id, '2026-06-05');
    expect(await list()).toEqual([]);
  });

  it('lo que suman varias fechas lo dice el núcleo, en enteros y sin pasarse del tope', async () => {
    await fixed({ amountMinor: 333 });
    const items = await list();
    expect(attentionAmount(items)).toBe(999);
    expect(attentionAmount([])).toBe(0);
    expect(attentionAmount(items.map((i) => ({ ...i, amountMinor: Number.MAX_SAFE_INTEGER })))).toBeLessThanOrEqual(Number.MAX_SAFE_INTEGER);
  });

  it('por cobrar y por pagar: lo que llega y lo que sale, sin lo que se mueve entre cuentas ni lo que descuadra un lote', async () => {
    const [due] = await fixed({ amountMinor: 333 }).then(list);
    const with_ = (kind: AttentionKind, amountMinor: number, facts: AttentionItem['facts'] = {}): AttentionItem => ({ ...due!, kind, amountMinor, facts });
    expect(
      attentionTotals([
        with_('schedule_due', 10, { kind: 'income' }), with_('schedule_held', 20, { kind: 'expense' }), with_('schedule_due', 4_000, { kind: 'transfer' }),
        with_('debt_due', 1, { side: 'owed' }), with_('debt_due', 2, { side: 'owe' }), with_('invoice_overdue', 100), with_('card_due', 200),
        with_('batch_unbalanced', -9_000), with_('account_negative', -9_000), with_('duplicate', 9_000, { kind: 'expense' }), with_('filing_due', 0),
      ]),
    ).toEqual({ inMinor: 111, outMinor: 222 });
  });

  it('si algo lo impide lo dice, y con qué motivo', async () => {
    const id = await fixed({ accountId: bank, rule: { freq: 'month', startDate: '2026-06-05' } });
    await h.cuadra.accounts.archive(bank);
    expect(await list()).toMatchObject([{ key: `schedule_held:${id}:2026-06-05`, urgency: 'now', facts: { reason: 'account_archived' } }]);
  });

  it('un automático se registra solo: no se pide; en pausa tampoco insiste, y lo de mañana aún no toca', async () => {
    await fixed({ mode: 'auto', rule: { freq: 'month', startDate: '2026-06-05' } });
    const paused = await fixed({ description: 'En pausa' });
    await h.cuadra.schedules.pause(paused);
    await fixed({ description: 'Mañana', rule: { freq: 'month', startDate: '2026-06-16' } });
    expect(await list()).toEqual([]);
  });

  it('el cierre y Por venir dicen los mismos fijos del periodo', async () => {
    const id = await fixed({ rule: { freq: 'week', startDate: '2026-05-04' } });
    const agenda = (await h.cuadra.schedules.agenda(ws, { from: '2026-05-01', to: '2026-05-31' })).filter((i) => i.source === 'schedule');
    expect(agenda).toHaveLength(4);
    expect(of(await closing(), 'schedule_due').map((i) => [i.ref!.id, i.date, i.amountMinor])).toEqual(agenda.map((i) => [id, i.date, i.amountMinor]));
    expect(of(await closing('2026-06-01', '2026-06-15'), 'schedule_due')).toHaveLength(3);
  });
});

describe('deudas y facturas', () => {
  const debt = async (side: 'owe' | 'owed', name: string, amountMinor: number, dueDate: string) =>
    (await h.cuadra.debts.create({ workspaceId: ws, side, name, dueDate, initial: { amountMinor, date: '2026-05-01' } })).value.id;
  /** Factura a crédito, con su cargo en la libreta de ese contacto. */
  const invoice = async (contactId: Id, totalMinor: number, dueDate: string) => {
    const draft = await h.cuadra.invoices.create({ workspaceId: ws, contactId, issueDate: '2026-05-01', dueDate, lines: [{ description: 'Trabajo', unitPriceMinor: totalMinor }] });
    return (await h.cuadra.invoices.issue(draft.value.id)).value;
  };
  const contact = async (name: string) => (await h.cuadra.contacts.create({ workspaceId: ws, name })).value.id;

  it('lo que debo sale en Por venir; lo que me deben, en Personas; lo que vence después, en ninguno', async () => {
    const mine = await debt('owe', 'Suplidor', 30_000, '2026-06-15');
    const theirs = await debt('owed', 'Juana', 20_000, '2026-06-01');
    await debt('owed', 'Pedro', 20_000, '2026-06-20');
    await h.cuadra.debts.addPayment(theirs, { accountId: cash, amountMinor: 5_000 });
    expect(of(await list(), 'debt_due').map((i) => [i.ref, i.destination, i.amountMinor, i.date])).toEqual([
      [{ type: 'debt', id: theirs }, 'people', 15_000, '2026-06-01'],
      [{ type: 'debt', id: mine }, 'upcoming', 30_000, '2026-06-15'],
    ]);
  });

  it('con el fijo que la paga en pausa, la deuda vencida se dice', async () => {
    const id = await debt('owe', 'Coop', 5_000, '2026-06-10');
    const pays = await fixed({ debtId: id, amountMinor: 5_000, description: 'Cuota', rule: { freq: 'month', startDate: '2026-06-05' } });
    expect((await list()).map((i) => i.kind)).toEqual(['schedule_due']);
    await h.cuadra.schedules.pause(pays);
    expect((await list()).map((i) => [i.kind, i.ref, i.amountMinor])).toEqual([['debt_due', { type: 'debt', id }, 5_000]]);
  });

  it('lo que debo se dice tres días antes, sin contar todavía; lo que me deben, no', async () => {
    const mine = await debt('owe', 'Suplidor', 30_000, '2026-06-18');
    await debt('owe', 'Más tarde', 30_000, '2026-06-19');
    await debt('owed', 'Juana', 20_000, '2026-06-18');
    expect(await list()).toMatchObject([{ key: `debt_due:${mine}`, urgency: 'soon', date: '2026-06-18' }]);
    h.clock.setToday('2026-06-18');
    expect(of(await list(), 'debt_due').map((i) => [i.facts['name'], i.urgency])).toEqual([['Suplidor', 'now'], ['Juana', 'now'], ['Más tarde', 'soon']]);
  });

  it('una factura vencida se dice una vez: su parte no se repite en la deuda', async () => {
    const { id, debtId } = await invoice(await contact('Juana'), 20_000, '2026-06-01');
    expect(await list()).toMatchObject([{ key: `invoice_overdue:${id}`, destination: 'people', amountMinor: 20_000, facts: { name: 'Juana', number: 1 } }]);
    // Fía 5,000 más sin factura: eso sí es de la deuda.
    await h.cuadra.debts.addCharge(debtId!, { amountMinor: 5_000, date: '2026-05-20' });
    await h.cuadra.debts.update(debtId!, { dueDate: '2026-06-01' });
    expect((await list()).map((i) => [i.kind, i.amountMinor])).toEqual([['debt_due', 5_000], ['invoice_overdue', 20_000]]);
  });

  it('un abono baja la factura más vieja, y lo que se dice es lo mismo que dice Facturas', async () => {
    const juana = await contact('Juana');
    const first = await invoice(juana, 20_000, '2026-06-01');
    const second = await invoice(juana, 9_000, '2026-06-10');
    await h.cuadra.debts.addPayment(first.debtId!, { accountId: cash, amountMinor: 8_000 });
    expect((await list()).map((i) => [i.ref, i.amountMinor])).toEqual([
      [{ type: 'invoice', id: first.id }, 12_000],
      [{ type: 'invoice', id: second.id }, 9_000],
    ]);
    expect((await h.cuadra.invoices.list(ws, { states: ['overdue'] })).totals.overdueMinor).toBe(21_000);
    await h.cuadra.debts.addPayment(first.debtId!, { accountId: cash, amountMinor: 12_000 });
    expect(of(await list(), 'invoice_overdue').map((i) => i.amountMinor)).toEqual([9_000]);
  });

  it('una factura vence al día siguiente de su fecha', async () => {
    await invoice(await contact('Juana'), 20_000, '2026-06-15');
    expect(await list()).toEqual([]);
  });
});

describe('cuentas', () => {
  it('en negativo avisa; una tarjeta con deuda, no; lo ya fechado para mañana, tampoco', async () => {
    await add('expense', 3_000, { accountId: bank });
    await add('expense', 90_000, { accountId: card });
    await add('expense', 2_000_000, { date: '2026-06-16' });
    expect(of(await list(), 'account_negative')).toMatchObject([{ key: `account_negative:${bank}`, destination: 'accounts', urgency: 'now', amountMinor: -3_000, facts: { name: 'Banco' } }]);
  });

  it('el dinero no alcanza: una semana antes, y no donde se vende casi a diario', async () => {
    const short = async () => of(await list(), 'forecast_short');
    await fixed({ amountMinor: 1_100_000, rule: { freq: 'month', startDate: '2026-06-23' } });
    expect(await short()).toEqual([]);
    h.clock.setToday('2026-06-16');
    expect(await short()).toMatchObject([{ key: `forecast_short:${ws}`, destination: 'upcoming', urgency: 'soon', date: '2026-06-23', amountMinor: null }]);
    const id = await add('income', 200_000, { date: '2026-06-16' });
    expect(await short()).toEqual([]);
    await h.cuadra.transactions.void(id);
    expect(await short()).toHaveLength(1);
    for (let day = 2; day <= 16; day += 1) await add('income', 100, { date: `2026-06-${String(day).padStart(2, '0')}` });
    expect(await short()).toEqual([]);
  });

  it('en un libro sin nada anotado no se anuncia: no se sabe cuánto hay', async () => {
    const other = await seedWorkspace(h, { name: 'Casa' });
    const box = await seedAccount(h, other, { name: 'Efectivo' });
    await fixed({ workspaceId: other, accountId: box, rule: { freq: 'month', startDate: '2026-06-18' } });
    const short = async () => of(await h.cuadra.attention.list(other), 'forecast_short');
    expect(await short()).toEqual([]);
    await h.cuadra.transactions.setOpening(box, { amountMinor: 100, direction: 'in', date: '2026-06-01' });
    expect(await short()).toMatchObject([{ date: '2026-06-18' }]);
  });

  it('si ya se está bajo cero no hay nada que anunciar: lo dice la cuenta', async () => {
    await add('expense', 1_500_000);
    await fixed({ rule: { freq: 'month', startDate: '2026-06-18' } });
    expect((await list()).map((i) => i.kind)).toEqual(['account_negative']);
  });

  it('apartado por encima del saldo: lo que falta', async () => {
    const goal = (await h.cuadra.goals.create({ workspaceId: ws, name: 'Viaje', accountId: cash, targetMinor: 900_000 })).value.id;
    await h.cuadra.goals.put(goal, { amountMinor: 800_000 });
    expect(await list()).toEqual([]);
    await add('expense', 500_000);
    expect(await list()).toMatchObject([{ key: `goal_over_balance:${cash}`, urgency: 'soon', amountMinor: 300_000, facts: { reservedMinor: 800_000, balanceMinor: 500_000 } }]);
  });

  it('una conciliación a medias, hasta terminarla', async () => {
    const id = await statement(bank, '2026-05-31', 'open');
    expect(await list()).toMatchObject([{ key: `statement_open:${id}`, destination: 'accounts', urgency: 'soon', date: '2026-05-31', facts: { name: 'Banco', since: '2026-06-01' } }]);
  });
});

describe('tarjetas', () => {
  const owe = async () => {
    await add('expense', 18_000, { accountId: card, date: '2026-05-20' });
  };
  const terms = (dueDay: number) => h.cuadra.cards.setTerms(card, { closingDay: 1, dueDay });

  it('el corte vencido sale como en la agenda, descontando lo ya programado; pagado, se calla', async () => {
    await owe();
    expect(of(await list(), 'card_due')).toEqual([]); // sin corte puesto
    await terms(10);
    expect(of(await list(), 'card_due')).toEqual([
      { key: `card_due:${card}`, kind: 'card_due', destination: 'upcoming', urgency: 'now', count: 1, amountMinor: 18_000, date: '2026-06-10', ref: { type: 'account', id: card }, facts: { name: 'Tarjeta' } },
    ]);
    await h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: card, amountMinor: 8_000, date: '2026-06-12', description: 'Pago' });
    expect(of(await list(), 'card_due')).toMatchObject([{ amountMinor: 10_000 }]);
    await h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: card, amountMinor: 10_000, date: '2026-06-15', description: 'Pago' });
    expect(of(await list(), 'card_due')).toEqual([]);
  });

  it('antes de vencer no cuenta en la insignia, y a más de una semana aún no se dice', async () => {
    await owe();
    await terms(20);
    expect(of(await list(), 'card_due')).toMatchObject([{ urgency: 'soon', date: '2026-06-20' }]);
    await terms(28);
    expect(of(await list(), 'card_due')).toEqual([]);
  });
});

describe('movimientos', () => {
  it('un descuadre aceptado al guardar no avisa; si el lote se descuadra después, sí, hasta que cuadre', async () => {
    const saved = await h.cuadra.batches.capture({
      workspaceId: ws, accountId: cash, kind: 'income', date: '2026-06-10', controlTotalMinor: 5_000, acceptControlMismatch: true,
      rows: [{ amount: 1_000, description: 'uno' }, { amount: 3_500, description: 'dos' }],
    } as never);
    if (saved.status !== 'saved') throw new Error(saved.status);
    expect(await list()).toEqual([]);
    // La ficha lo sigue diciendo.
    expect((await h.cuadra.batches.get(saved.batchId)).paper).toMatchObject({ sumMinor: 4_500, differenceMinor: -500, accepted: true });
    const row = (await h.driver.get<{ id: string }>('SELECT id FROM transactions WHERE batch_id = ? AND amount_minor = 3500', [saved.batchId]))!.id;
    await h.cuadra.transactions.void(row);
    expect(await list()).toMatchObject([{ key: `batch_unbalanced:${saved.batchId}`, destination: 'movements', urgency: 'soon', amountMinor: -4_000 }]);
    await h.cuadra.transactions.restore(row);
    expect(await list()).toEqual([]);
    await h.cuadra.transactions.update(row, { amountMinor: 4_000 });
    expect(await list()).toEqual([]);
  });

  it('un posible duplicado lleva la clave de su señal: revisarla lo quita de aquí', async () => {
    const first = await add('expense', 45_000, { description: 'Ferretería' });
    const second = await add('expense', 45_000, { description: 'Ferretería' });
    const [line] = await list();
    expect(line).toMatchObject({ kind: 'duplicate', urgency: 'soon', ref: { type: 'movement', id: second }, facts: { earlierId: first, laterId: second } });
    expect(line!.key).toMatch(/^duplicate:/);
    await h.cuadra.signals.review(line!.key);
    expect(await list()).toEqual([]);
  });
});

describe('control y respaldo', () => {
  it('la última verificación con problemas, hasta la siguiente limpia', async () => {
    await h.cuadra.settings.setWs(ws, 'integrity.last', { checkedAt: T, problemCount: 2 });
    expect(await list()).toMatchObject([{ kind: 'integrity_failed', destination: 'control', urgency: 'now', count: 2 }]);
    await h.cuadra.settings.setWs(ws, 'integrity.last', { checkedAt: T, problemCount: 0 });
    expect(await list()).toEqual([]);
    await expect(h.cuadra.settings.setWs(ws, 'integrity.last', { checkedAt: 'ayer', problemCount: -1 })).rejects.toMatchObject({ code: 'invalid_setting' });
  });

  it('un mes terminado sin cerrar, solo a quien cierra', async () => {
    const open = async () => of(await list(), 'period_open');
    await add('income', 100, { date: '2026-05-10' });
    expect(await open()).toEqual([]);
    await h.cuadra.closings.close(ws, { throughDate: '2026-04-30' });
    expect(await open()).toMatchObject([{ key: 'period_open:2026-05', destination: 'control', urgency: 'soon', date: '2026-06-01', facts: { month: '2026-05' } }]);
    await h.cuadra.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await open()).toEqual([]);
  });

  it('respaldo: a los 30 días; sin ninguno, cuando ya hay algo que perder', async () => {
    await h.cuadra.settings.set('backup.lastVerifiedAt', '2026-05-10T12:00:00.000Z');
    expect(await list()).toMatchObject([{ key: 'backup_overdue:app', destination: 'settings', urgency: 'soon', date: '2026-06-09', facts: { daysSince: 36, reminderDays: 30 } }]);
    await h.cuadra.settings.set('backup.lastVerifiedAt', null);
    for (let i = 1; i < 19; i += 1) await add('income', i);
    h.clock.setToday('2026-06-22');
    expect(await list()).toEqual([]); // una semana, pero 19 movimientos
    await add('income', 19);
    expect((await list())[0]?.facts).toEqual({ reminderDays: 30 });
    h.clock.setToday('2026-06-21');
    expect(await list()).toEqual([]); // 20 movimientos, pero seis días
  });
});

describe('posponer', () => {
  const snooze = async (keys: string[], until: string | null) => (await h.cuadra.attention.snooze(ws, keys, until)).value;

  it('esconde el asunto, baja el número y vuelve solo ese día, sin mover el vencimiento', async () => {
    const id = await fixed({ rule: { freq: 'month', startDate: '2026-05-15' } });
    const [may, june] = (await list()).map((i) => i.key) as [string, string];
    await snooze([may], '2026-06-17');
    expect((await list()).map((i) => i.key)).toEqual([june]);
    expect(waitingCount(await list())).toBe(1);
    // Quien lo pide lo ve, con el día en que vuelve: así nadie más lo trae antes.
    expect((await h.cuadra.attention.list(ws, { snoozed: true })).map((i) => [i.key, i.snoozedUntil])).toEqual([[may, '2026-06-17'], [june, undefined]]);
    expect((await h.cuadra.schedules.agenda(ws, { from: '2026-06-15', to: '2026-06-15' })).map((i) => i.dueDate)).toEqual(['2026-05-15', '2026-06-15']);
    h.clock.setToday('2026-06-17');
    expect((await list()).map((i) => i.key)).toEqual([may, june]);
    await h.cuadra.schedules.post(id, '2026-05-15');
    expect((await list()).map((i) => i.key)).toEqual([june]);
  });

  it('se deshace con lo que devuelve, y una fecha nueva no hereda lo pospuesto', async () => {
    await fixed({ rule: { freq: 'week', startDate: '2026-06-10' } });
    const [first] = (await list()).map((i) => i.key) as [string];
    expect(await snooze([first], '2026-06-18')).toEqual({ [first]: null });
    expect(await snooze([first], '2026-06-20')).toEqual({ [first]: '2026-06-18' });
    h.clock.setToday('2026-06-17');
    expect(await list()).toMatchObject([{ date: '2026-06-17' }]);
    await snooze([first], null);
    expect(await list()).toHaveLength(2);
  });

  it('una semana como mucho; una verificación fallida no se pospone; al cerrar se dice todo', async () => {
    for (const day of ['2026-06-15', '2026-06-23', 'mañana']) await expect(snooze(['x:1'], day)).rejects.toMatchObject({ code: 'invalid_date' });
    await h.cuadra.settings.setWs(ws, 'integrity.last', { checkedAt: T, problemCount: 2 });
    await fixed({ rule: { freq: 'month', startDate: '2026-05-20' } });
    const keys = (await list()).map((i) => i.key);
    expect(keys[0]).toBe(`integrity_failed:${ws}`);
    await snooze(keys, '2026-06-20');
    expect((await list()).map((i) => i.key)).toEqual([keys[0]]);
    expect(of(await closing(), 'schedule_due')).toHaveLength(1);
  });

  it('el respaldo es de todos: pospuesto en un espacio, pospuesto en los demás', async () => {
    const other = await seedWorkspace(h, { name: 'Casa' });
    const box = await seedAccount(h, other, { name: 'Caja' });
    await h.cuadra.transactions.create({ accountId: box, kind: 'income', amountMinor: 1, date: '2026-06-10', description: 'x' });
    await h.cuadra.settings.set('backup.lastVerifiedAt', '2026-05-01T12:00:00.000Z');
    const events: Array<Id | null> = [];
    const off = h.cuadra.subscribe((e) => events.push(e.workspaceId));
    await snooze(['backup_overdue:app'], '2026-06-16');
    off();
    // El cambio no es de un espacio: la pantalla vuelve a leer también lo que ya tenía de los otros.
    expect(events).toEqual([null]);
    expect(await h.cuadra.attention.list(other)).toEqual([]);
    h.clock.setToday('2026-06-16');
    expect(await h.cuadra.attention.list(other)).toHaveLength(1);
  });
});

it('lo que espera en los demás espacios es lo mismo que su insignia; uno callado no cuenta', async () => {
  const other = await seedWorkspace(h, { name: 'Casa' });
  const box = await seedAccount(h, other, { name: 'Caja' });
  await h.cuadra.schedules.create({ workspaceId: other, kind: 'expense', accountId: box, amountMinor: 5, description: 'Luz', rule: { freq: 'month', startDate: '2026-05-05' } });
  expect(await h.cuadra.attention.waiting({ except: ws })).toEqual([{ workspaceId: other, name: 'Casa', count: 2 }]);
  expect(await h.cuadra.attention.waiting()).toHaveLength(2);
  await h.cuadra.settings.setWs(other, 'attention.muted', true);
  expect(await h.cuadra.attention.waiting({ except: ws })).toEqual([]);
});

it('primero lo de ahora; cada clave, una vez; un espacio archivado no pide nada', async () => {
  await fixed();
  await add('expense', 3_000, { accountId: bank });
  await add('expense', 45_000, { description: 'Ferretería' });
  await add('expense', 45_000, { description: 'Ferretería' });
  await h.cuadra.settings.set('backup.lastVerifiedAt', '2026-01-01T12:00:00.000Z');
  const items = await list();
  expect(items.map((i) => i.kind)).toEqual(['schedule_due', 'schedule_due', 'schedule_due', 'account_negative', 'duplicate', 'backup_overdue']);
  expect(new Set(items.map((i) => i.key)).size).toBe(items.length);
  await h.cuadra.workspaces.archive(ws);
  expect(await list()).toEqual([]);
});

describe('el contador y lo que se declara', () => {
  const profile = () =>
    run("INSERT INTO fiscal_profiles (workspace_id, legal_name, person, regime, size, billing, has_employees, created_at, updated_at) VALUES (?, 'X', 'company', 'ordinary', 'small', 'paper', 0, ?, ?)", [ws, T, T]);

  it('las preguntas sin contestar, en una línea; en la copia que se revisa no, porque contesta el cliente', async () => {
    const tx = await add('expense', 100);
    const q = (await h.cuadra.questions.ask({ workspaceId: ws, transactionIds: [tx], text: '¿De qué fue?' })).value;
    await h.cuadra.questions.ask({ workspaceId: ws, transactionIds: [tx], text: '¿Tienes el comprobante?' });
    expect(await list()).toMatchObject([{ key: 'question_open:all', destination: 'control', urgency: 'now', count: 2 }]);
    await h.cuadra.questions.answer(q.id, { text: 'Hielo' });
    expect(await list()).toMatchObject([{ key: 'question_open:all', count: 1 }]);
    await run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, 'review.copy', '{}', ?)", [ws, T]);
    expect(of(await list(), 'question_open')).toEqual([]);
    expect(of(await closing(), 'question_open')).toMatchObject([{ count: 1 }]);
  });

  it('lo que vence este mes o en siete días, hasta marcarlo; sin perfil fiscal, nada', async () => {
    expect(of(await list(), 'filing_due')).toEqual([]);
    await profile();
    const due = of(await list(), 'filing_due');
    expect(due.length).toBeGreaterThan(0);
    for (const i of due) {
      expect(i).toMatchObject({ key: `filing_due:${i.facts['obligation']}:${i.facts['period']}`, destination: 'analysis', ref: null });
      expect(i.date! >= '2026-06-01' && i.date! <= '2026-06-22', i.key).toBe(true);
      expect(i.urgency, i.key).toBe(i.facts['confirmed'] === 1 && i.date! <= '2026-06-15' ? 'now' : 'soon');
    }
    const first = due[0]!.facts;
    await run("INSERT INTO filings (id, workspace_id, obligation, period, status, filed_at, created_at) VALUES (?, ?, ?, ?, 'filed', '2026-06-15', ?)", [h.ids.next(), ws, first['obligation']!, first['period']!, T]);
    expect(of(await list(), 'filing_due')).toHaveLength(due.length - 1);
  });

  it('con el módulo Impuestos quitado no se avisa de lo que vence: la pantalla ya no está', async () => {
    await profile();
    expect(of(await list(), 'filing_due').length).toBeGreaterThan(0);
    await h.cuadra.settings.setWs(ws, 'modules', { taxes: false });
    expect(of(await list(), 'filing_due')).toEqual([]);
    expect(of(await closing(), 'filing_due')).toEqual([]);
    expect((await h.cuadra.attention.closing(ws, { from: '2026-05-01', to: '2026-05-31' })).applies).not.toContain('filing_due');
  });

  it('quien declara ve todos sus bancos sin conciliar; quien no, solo los que ya concilió', async () => {
    await add('income', 100, { date: '2026-05-10', accountId: bank });
    expect(of(await closing(), 'account_unreconciled')).toEqual([]);
    await profile();
    expect(of(await closing(), 'account_unreconciled')).toMatchObject([{ ref: { type: 'account', id: bank } }]);
    await statement(bank, '2026-05-15', 'done'); // corta a mitad de mes: vale
    expect(of(await closing(), 'account_unreconciled')).toEqual([]);
  });
});

describe('al cerrar', () => {
  it('cajas sin contar y cuentas que se conciliaban y este mes no', async () => {
    await add('income', 100, { date: '2026-05-10' });
    await add('income', 100, { date: '2026-05-10', accountId: bank });
    await statement(bank, '2026-04-30', 'done');
    expect((await closing()).map((i) => [i.kind, i.ref, i.urgency, i.date])).toEqual([
      ['account_unreconciled', { type: 'account', id: bank }, 'closing', '2026-04-30'],
      ['cash_uncounted', { type: 'account', id: cash }, 'closing', null],
    ]);
    // Desde el principio del libro cuenta el último mes, no cualquier conciliación vieja.
    expect(of(await closing(null), 'account_unreconciled')).toHaveLength(1);
    await h.cuadra.cash.count({ accountId: cash, countedMinor: 1_000_100 });
    await statement(bank, '2026-05-31', 'done');
    expect(await closing()).toEqual([]);
  });

  it('una conciliación a medias se dice como tal, no como cuenta sin conciliar', async () => {
    await add('income', 100, { date: '2026-05-10', accountId: bank });
    await statement(bank, '2026-04-30', 'done');
    await statement(bank, '2026-05-31', 'open');
    expect((await closing()).map((i) => i.kind)).toEqual(['statement_open']);
  });

  it('salidas con impuesto y sin comprobante: un número anulado no vale', async () => {
    const tax = h.ids.next();
    await run('INSERT INTO taxes (id, workspace_id, name, kind, rate_bp, created_at, updated_at) VALUES (?, ?, ?, ?, 1800, ?, ?)', [tax, ws, 'ITBIS', 'vat', T, T]);
    const ids = [await add('expense', 11_800, { date: '2026-05-10', accountId: bank }), await add('expense', 23_600, { date: '2026-05-11', accountId: bank })];
    for (const id of ids) await run('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, 1000, 180)', [id, tax]);
    await add('expense', 100, { date: '2026-05-12', accountId: bank });
    expect(of(await closing(), 'receipt_missing')).toMatchObject([{ count: 2, amountMinor: 35_400, destination: 'movements', ref: null }]);
    const voucher = h.ids.next();
    await run("INSERT INTO vouchers (id, workspace_id, side, number, doc_date, report_month, created_at, updated_at) VALUES (?, ?, 'received', 'B0100000001', '2026-05-10', '2026-05', ?, ?)", [voucher, ws, T, T]);
    await run('INSERT INTO voucher_links (id, voucher_id, transaction_id, created_at) VALUES (?, ?, ?, ?)', [h.ids.next(), voucher, ids[0]!, T]);
    expect(of(await closing(), 'receipt_missing')).toMatchObject([{ count: 1, amountMinor: 23_600 }]);
    await run('UPDATE vouchers SET voided_at = ? WHERE id = ?', [T, voucher]);
    expect(of(await closing(), 'receipt_missing')).toMatchObject([{ count: 2 }]);
  });

  it('movimientos sin categoría: los mismos que trae el filtro, y nada si el espacio no lleva categorías', async () => {
    await add('expense', 100, { date: '2026-05-10', accountId: bank, loose: true });
    await add('expense', 200, { date: '2026-06-01', accountId: bank, loose: true });
    const [line] = of(await closing(), 'movement_unclassified');
    expect(line).toMatchObject({ count: 1, urgency: 'closing', ref: null, amountMinor: -100 });
    const { totals } = await h.cuadra.queries.listTransactions(ws, { filter: { incomplete: true, period: { from: '2026-05-01', to: '2026-05-31' } } });
    expect(totals).toMatchObject({ count: line!.count, netMinor: line!.amountMinor });
    await h.cuadra.fields.deactivate(category.id);
    expect(of(await closing(), 'movement_unclassified')).toEqual([]);
  });

  it('sin un solo movimiento ese mes; dice también qué le toca a este espacio', async () => {
    expect(of(await closing(), 'book_missing')).toMatchObject([{ key: 'book_missing:2026-05', destination: 'movements', urgency: 'closing' }]);
    expect((await h.cuadra.attention.closing(ws, { from: null, to: '2026-05-31' })).applies).toEqual(['book_missing', 'signal', 'cash_uncounted', 'movement_unclassified']);
    await add('income', 100, { date: '2026-05-10' });
    expect(of(await closing(), 'book_missing')).toEqual([]);
  });

  it('las señales del periodo, y solo al cerrar', async () => {
    await add('expense', 45_000, { description: 'Ferretería', date: '2026-04-10', accountId: bank });
    await add('expense', 45_000, { description: 'Ferretería', date: '2026-04-10', accountId: bank });
    expect(of(await list(), 'duplicate')).toEqual([]); // más de 30 días
    const [line] = of(await closing('2026-04-01', '2026-04-30'), 'signal');
    expect(line).toMatchObject({ destination: 'control', urgency: 'closing', facts: { rule: 'duplicate' }, ref: { type: 'signal' } });
    expect(of(await closing(), 'signal')).toEqual([]);
  });
});
