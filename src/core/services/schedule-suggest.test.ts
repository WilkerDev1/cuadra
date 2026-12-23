// Sugerencias: pocas y buenas. Cada regla de las que se explican a la persona tiene su prueba.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { addDays } from '../dates';
import type { Id, IsoDate } from '../types';
import { archiveAccount, codeOf, deactivateOption, seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import { baseDescription, commonAmount, detectPattern } from './schedule-suggest';

const every = (from: IsoDate, step: number, times: number): IsoDate[] => Array.from({ length: times }, (_, i) => addDays(from, i * step));

describe('descripción sin lo que cambia cada vez', () => {
  it.each([
    ['Alquiler de junio 2026', 'Alquiler'],
    ['Alquiler del local', 'Alquiler del local'],
    ['Factura de luz #4512', 'Factura de luz'],
    ['Nómina 2.ª quincena', 'Nómina'],
    ['Pago Sept. 2026', 'Pago'],
    ['Mayo', ''],
    ['2026', ''],
  ])('«%s» → «%s»', (from, to) => expect(baseDescription(from)).toBe(to));
});

describe('ritmo', () => {
  it('semanal y cada dos semanas: el mismo día de la semana, sin saltos', () => {
    expect(detectPattern(every('2026-05-01', 7, 5))).toEqual({ pattern: 'weekly', freq: 'week', every: 1, days: [5] });
    expect(detectPattern(every('2026-05-03', 14, 3))).toEqual({ pattern: 'biweekly', freq: 'week', every: 2, days: [7] });
    expect(detectPattern(['2026-05-01', '2026-05-08', '2026-05-16'])).toBeNull();
    expect(detectPattern(['2026-05-01', '2026-05-08', '2026-05-22'])).toBeNull();
  });
  it('mensual: mismo día con 3 de margen; el último día del mes es el último día', () => {
    expect(detectPattern(['2026-03-05', '2026-04-05', '2026-05-07'])).toMatchObject({ pattern: 'monthly', days: [5] });
    expect(detectPattern(['2026-01-31', '2026-02-28', '2026-03-31'])).toMatchObject({ pattern: 'monthly', days: [31] });
    expect(detectPattern(['2026-03-05', '2026-04-09', '2026-05-14'])).toBeNull(); // se va corriendo
    expect(detectPattern(['2026-03-05', '2026-05-05', '2026-06-05'])).toBeNull(); // falta abril
  });
  it('quincenal: uno a mitad de mes y otro al final, alternos', () => {
    expect(detectPattern(['2026-04-15', '2026-04-30', '2026-05-15', '2026-05-30'])).toEqual({ pattern: 'semimonthly', freq: 'month', every: 1, days: [15, 30] });
    expect(detectPattern(['2026-05-01', '2026-05-16', '2026-06-01'])).toMatchObject({ pattern: 'semimonthly', days: [1, 16] });
    expect(detectPattern(['2026-05-08', '2026-05-20', '2026-06-01'])).toBeNull();
  });
  it('dos veces o dos el mismo día no son un ritmo', () => {
    expect(detectPattern(['2026-05-01', '2026-06-01'])).toBeNull();
    expect(detectPattern(['2026-05-01', '2026-05-01', '2026-06-01'])).toBeNull();
    expect(detectPattern([])).toBeNull();
  });
});

describe('monto', () => {
  it('exacto si los tres últimos son iguales (subió el alquiler), estimado si varía, nada si es disparejo', () => {
    expect(commonAmount([1500, 1500, 1800, 1800, 1800])).toEqual({ amountMinor: 1800, estimate: false });
    expect(commonAmount([2500, 3100, 2900])).toEqual({ amountMinor: 2900, estimate: true });
    expect(commonAmount([100, 5000, 900])).toBeNull();
    expect(commonAmount([0, 0, 0])).toBeNull();
  });
});

describe('sugerir', () => {
  let h: TestCuadra;
  let ws: Id;
  let cash: Id;
  let category: SeededField;
  beforeEach(async () => {
    h = await createTestCuadra(); // 2026-06-15
    ws = await seedWorkspace(h);
    cash = await seedAccount(h, ws, { name: 'Caja' });
    category = await seedField(h, ws, { key: 'categoria', type: 'list', options: ['Hogar', 'Otros'] });
  });
  afterEach(() => h.driver.close());

  const suggest = () => h.cuadra.schedules.suggest(ws);
  const option = (name: string) => ({ [category.id]: { type: 'list' as const, optionId: category.options[name]! } });
  const pay = async (description: string, dates: readonly IsoDate[], amounts: number | readonly number[], opts: { kind?: 'income' | 'expense'; account?: Id; values?: ReturnType<typeof option> } = {}) => {
    const drafts = dates.map((date, i) => ({
      accountId: opts.account ?? cash, kind: opts.kind ?? ('expense' as const), amountMinor: typeof amounts === 'number' ? amounts : amounts[i]!, date, description, ...(opts.values ? { values: opts.values } : {}),
    }));
    return (await h.cuadra.transactions.createMany({ workspaceId: ws, drafts, batch: { source: 'capture', accountId: null, label: description }, audit: { action: 'batch_create', message: 'audit.batch.capture' } })).value.ids;
  };
  const RENT = ['2026-04-01', '2026-05-01', '2026-06-01'];

  it('el alquiler de tres meses: borrador completo, listo para crear, y no vuelve a salir', async () => {
    const ids = await pay('Alquiler', RENT, 1_800_000, { values: option('Hogar') });
    const [s, ...rest] = await suggest();
    expect(rest).toEqual([]);
    expect(s).toMatchObject({
      pattern: 'monthly', times: 3, lastDate: '2026-06-01', minMinor: 1_800_000, maxMinor: 1_800_000, transactionIds: ids,
      draft: { workspaceId: ws, kind: 'expense', accountId: cash, amountMinor: 1_800_000, amountIsEstimate: false, description: 'Alquiler', values: option('Hogar'), rule: { freq: 'month', days: [1], startDate: '2026-07-01' }, mode: 'confirm' },
    });
    const made = (await h.cuadra.schedules.create(s!.draft)).value;
    expect(made).toMatchObject({ overdueCount: 0, next: { dueDate: '2026-07-01' } });
    expect(await suggest()).toEqual([]);
    await h.cuadra.schedules.end(made.id); // terminarlo es decir que no
    expect(await suggest()).toEqual([]);
  });

  it('junta «Luz de abril» con «Luz de mayo» y propone un estimado', async () => {
    await pay('Luz de abril', ['2026-04-08'], 280_000);
    await pay('Luz de mayo', ['2026-05-08'], 310_000);
    await pay('Luz de junio', ['2026-06-09'], 295_000);
    expect(await suggest()).toMatchObject([{ draft: { description: 'Luz', amountMinor: 295_000, amountIsEstimate: true, rule: { days: [8], startDate: '2026-07-08' } }, minMinor: 280_000, maxMinor: 310_000 }]);
  });

  it('quincena y semana: la próxima fecha sigue el ritmo', async () => {
    await pay('Salario', ['2026-04-30', '2026-05-15', '2026-05-30', '2026-06-15'], 4_750_000, { kind: 'income' });
    await pay('Limpieza', every('2026-05-21', 7, 4), 100_000);
    expect((await suggest()).map((s) => [s.draft.description, s.pattern, s.draft.rule.startDate, s.draft.kind])).toEqual([
      ['Salario', 'semimonthly', '2026-06-30', 'income'],
      ['Limpieza', 'weekly', '2026-06-18', 'expense'],
    ]);
  });

  it('no propone lo que ya paró, lo suelto, lo diario, lo disparejo ni lo de una cuenta archivada', async () => {
    const old = await seedAccount(h, ws, { name: 'Vieja' });
    await pay('Gimnasio', ['2026-01-10', '2026-02-10', '2026-03-10'], 120_000);
    await pay('Taxi', ['2026-04-03', '2026-04-19', '2026-06-10'], 30_000);
    await pay('Venta del día', every('2026-04-01', 1, 70), 500_000, { kind: 'income' });
    await pay('Compras', RENT, [10_000, 900_000, 45_000]);
    await pay('Renta vieja', RENT, 1_000, { account: old });
    await archiveAccount(h, old);
    expect(await suggest()).toEqual([]);
  });

  it('los anulados no cuentan', async () => {
    const ids = await pay('Alquiler', RENT, 1_800_000);
    await h.cuadra.transactions.void(ids[1]!, 'error');
    expect(await suggest()).toEqual([]);
  });

  it('solo propone campos que se repiten y siguen activos', async () => {
    await pay('Agua', ['2026-04-01', '2026-05-01'], 90_000, { values: option('Hogar') });
    await pay('Agua', ['2026-06-01'], 90_000, { values: option('Otros') });
    await pay('Internet', RENT, 150_000, { values: option('Otros') });
    await deactivateOption(h, category.options['Otros']!);
    const found = await suggest();
    expect(found.map((s) => [s.draft.description, s.draft.values])).toEqual([['Internet', undefined], ['Agua', undefined]]);
  });

  it('si esos pagos abonaban una deuda abierta, el fijo también la abona', async () => {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', initial: { amountMinor: 5_000_000 } })).value.id;
    for (const id of await pay('Cuota', RENT, 100_000)) await h.cuadra.debts.addPayment(debt, { transactionId: id });
    const [s] = await suggest();
    expect(s!.draft.debtId).toBe(debt);
    await h.cuadra.debts.settle(debt, 'forgiven');
    expect((await suggest())[0]!.draft.debtId).toBeUndefined();
  });

  it('como mucho cinco, las de más peso al mes primero, y siempre en el mismo orden', async () => {
    const names = ['Alquiler', 'Colegio', 'Internet', 'Gimnasio', 'Seguro', 'Revista', 'Donativo'];
    for (const [i, n] of names.entries()) await pay(n, RENT, (i + 1) * 10_000);
    const found = await suggest();
    expect(found.map((s) => s.draft.description)).toEqual(names.slice(2).reverse());
    expect(await suggest()).toEqual(found);
  });

  it('un espacio vacío, nada; uno que no existe, error', async () => {
    expect(await suggest()).toEqual([]);
    expect(await codeOf(h.cuadra.schedules.suggest('nada'))).toBe('not_found');
  });
});
