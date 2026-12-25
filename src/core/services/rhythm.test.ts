// El ritmo de un periodo: cuánto entró y salió en cada paso, y en qué. Las sumas son las de la lista, siempre.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Id, TxFilter } from '../types';
import { seedAccount, seedField, seedWorkspace, type SeededField } from './movements.testkit';
import { rhythmUnit } from './rhythm';

let h: TestCuadra;
let ws: Id;
let cash: Id;
let bank: Id;
let category: SeededField;
beforeEach(async () => {
  h = await createTestCuadra(); // hoy es lunes 2026-06-15
  ws = await seedWorkspace(h);
  cash = await seedAccount(h, ws, { name: 'Efectivo', type: 'wallet' });
  bank = await seedAccount(h, ws, { name: 'Banco', type: 'bank' });
  category = await seedField(h, ws, { key: 'categoria', type: 'list', role: 'category', options: ['Ventas', 'Comida', 'Casa'] });
});
afterEach(() => h.driver.close());

const option = (label: string) => category.options[label]!;
const add = async (kind: 'income' | 'expense', amountMinor: number, date: string, cat?: string, accountId = cash) =>
  (await h.cuadra.transactions.create({ accountId, kind, amountMinor, date, description: kind, ...(cat === undefined ? {} : { values: { [category.id]: { type: 'list', optionId: option(cat) } } }) })).value;
const rhythm = (filter: TxFilter = {}) => h.cuadra.rhythm.of(ws, filter);
const step = async (filter: TxFilter, from: string) => (await rhythm(filter)).steps.find((s) => s.from === from);
const JUNE: TxFilter = { period: { preset: 'this_month' } };

describe('el paso del ritmo', () => {
  it('por día hasta mes y medio, por semana hasta medio año, luego por mes y por año', () => {
    expect([1, 31, 45, 46, 184, 185, 366, 1830, 1831].map(rhythmUnit)).toEqual(['day', 'day', 'day', 'week', 'week', 'month', 'month', 'month', 'year']);
  });
});

describe('ritmo', () => {
  it('un paso por día del periodo, también los vacíos y los que faltan por llegar', async () => {
    await add('income', 500_00, '2026-06-03');
    await add('expense', 120_00, '2026-06-03');
    const r = await rhythm(JUNE);
    expect(r.unit).toBe('day');
    expect(r.steps).toHaveLength(30);
    expect(r.steps[2]).toEqual({ from: '2026-06-03', to: '2026-06-03', inMinor: 500_00, outMinor: 120_00, count: 2, later: null });
    expect(r.steps[29]).toEqual({ from: '2026-06-30', to: '2026-06-30', inMinor: 0, outMinor: 0, count: 0, later: null });
  });
  it('no cuenta traspasos, saldos iniciales ni anulados', async () => {
    await h.cuadra.transactions.createTransfer({ fromAccountId: cash, toAccountId: bank, amountMinor: 900_00, date: '2026-06-04', description: 'Depósito' });
    const gone = await add('expense', 70_00, '2026-06-04');
    await h.cuadra.transactions.void(gone.id, 'error');
    expect(await step(JUNE, '2026-06-04')).toMatchObject({ inMinor: 0, outMinor: 0, count: 0 });
    expect(await step({ ...JUNE, status: 'all' }, '2026-06-04')).toMatchObject({ inMinor: 0, outMinor: 0, count: 0 });
  });
  it('lo fechado después de hoy va aparte', async () => {
    await add('expense', 40_00, '2026-06-20');
    expect(await step(JUNE, '2026-06-20')).toMatchObject({ outMinor: 0, count: 0, later: { inMinor: 0, outMinor: 40_00 } });
    // En un periodo que aún no empieza, como en los totales, es lo que hay.
    expect(await step({ period: { from: '2026-06-18', to: '2026-06-25' } }, '2026-06-20')).toMatchObject({ outMinor: 40_00, count: 1, later: null });
  });
  it('la semana empieza donde el libro dice y no se sale del periodo', async () => {
    await add('income', 10_00, '2026-04-01');
    await add('income', 20_00, '2026-04-06');
    const r = await rhythm({ period: { from: '2026-04-01', to: '2026-06-30' } });
    expect(r.unit).toBe('week');
    expect(r.steps[0]).toMatchObject({ from: '2026-04-01', to: '2026-04-05', inMinor: 10_00 });
    expect(r.steps[1]).toMatchObject({ from: '2026-04-06', to: '2026-04-12', inMinor: 20_00 });
    expect(r.steps.at(-1)).toMatchObject({ to: '2026-06-30' });
  });
  it('sin límite, del primero que hay hasta hoy; sin nada, sin pasos', async () => {
    expect((await rhythm({ period: { preset: 'all' } })).steps).toEqual([]);
    await add('expense', 5_00, '2025-02-10');
    const r = await rhythm({ period: { preset: 'all' } });
    expect(r.unit).toBe('month');
    expect(r.steps[0]).toMatchObject({ from: '2025-02-10', to: '2025-02-28', outMinor: 5_00 });
    expect(r.steps.at(-1)).toMatchObject({ from: '2026-06-01', to: '2026-06-15' });
  });
  it('mira solo lo filtrado', async () => {
    await add('expense', 30_00, '2026-06-05', 'Comida');
    await add('expense', 80_00, '2026-06-05', 'Casa', bank);
    expect(await step({ ...JUNE, accountIds: [bank] }, '2026-06-05')).toMatchObject({ outMinor: 80_00, count: 1 });
    expect(await step({ ...JUNE, text: 'nada de esto' }, '2026-06-05')).toMatchObject({ outMinor: 0, count: 0 });
  });
  it('sus pasos suman lo mismo que la lista', async () => {
    for (let i = 0; i < 40; i++) await add(i % 3 === 0 ? 'income' : 'expense', 1_00 + i * 7, `2026-0${3 + (i % 4)}-${String(1 + ((i * 11) % 28)).padStart(2, '0')}`);
    for (const filter of [JUNE, { period: { preset: 'this_year' } }, { period: { preset: 'all' } }, { period: { from: '2026-04-03', to: '2026-05-20' } }] as TxFilter[]) {
      const { cash: sums } = await h.cuadra.queries.listTransactions(ws, { filter });
      const { steps } = await rhythm(filter);
      const total = (f: (s: (typeof steps)[number]) => number) => steps.reduce((n, s) => n + f(s), 0);
      expect([total((s) => s.inMinor), total((s) => s.outMinor)]).toEqual([sums.inMinor, sums.outMinor]);
      expect([total((s) => s.later?.inMinor ?? 0), total((s) => s.later?.outMinor ?? 0)]).toEqual([sums.scheduled?.inMinor ?? 0, sums.scheduled?.outMinor ?? 0]);
    }
  });
  it('un filtro mal formado no se calla', async () => {
    await expect(rhythm({ period: { from: '2026-13-01' } } as TxFilter)).rejects.toThrow();
  });
});

describe('en qué', () => {
  it('reparte lo filtrado por categoría y suma lo mismo que la lista', async () => {
    await add('income', 900_00, '2026-06-02', 'Ventas');
    await add('expense', 200_00, '2026-06-02', 'Comida');
    await add('expense', 50_00, '2026-06-03');
    await add('expense', 999_00, '2026-06-20', 'Casa'); // todavía no ha salido
    const groups = await h.cuadra.rhythm.split(ws, { filter: JUNE, groupBy: { by: 'field', fieldId: category.id } });
    expect(groups.map((g) => [g.key, g.inMinor, g.outMinor, g.count])).toEqual([
      [option('Ventas'), 900_00, 0, 1],
      [option('Comida'), 0, 200_00, 1],
      [null, 0, 50_00, 1],
    ]);
  });
  it('mes a mes y, dentro, por categoría: el mes suma sus partes', async () => {
    await add('expense', 200_00, '2026-05-30', 'Comida');
    await add('expense', 70_00, '2026-06-02', 'Comida');
    await add('expense', 30_00, '2026-06-03', 'Casa');
    await add('expense', 999_00, '2026-06-20', 'Casa'); // todavía no ha salido
    const months = await h.cuadra.rhythm.split(ws, { filter: { period: { from: '2026-05-01', to: '2026-06-30' } }, groupBy: { by: 'period', unit: 'month' }, split: { by: 'field', fieldId: category.id } });
    expect(months.map((m) => [m.key, m.outMinor])).toEqual([['2026-05', 200_00], ['2026-06', 100_00]]);
    expect(months[1]?.split?.filter((g) => g.count > 0).map((g) => [g.key, g.outMinor])).toEqual([[option('Comida'), 70_00], [option('Casa'), 30_00]]);
  });
  it('un espacio que no existe se dice', async () => {
    await expect(h.cuadra.rhythm.split('no-existe', { filter: JUNE, groupBy: { by: 'account' } })).rejects.toThrow();
  });
});
