// Presupuesto (docs/ARCHITECTURE.md 3.13): un tope por categoría que rige hasta que se cambie, y lo que queda este mes.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Cuadra } from '../index';
import type { FieldValues, Id } from '../types';
import { paceOf, type BudgetDue } from './budgets';
import { prng } from './ledger.fixture';
import { codeOf, countRows } from './movements.testkit';

const DOP = { code: 'DOP', minorDigits: 2 } as const;
let h: TestCuadra; // hoy es 2026-06-15
let c: Cuadra;
let ws: Id;
let bank: Id;
let category: Id;
let o: Record<string, Id>;

beforeEach(async () => {
  h = await createTestCuadra();
  c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Casa', currency: DOP })).value.id;
  bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank' })).value.id;
  const field = (await c.fields.create({
    workspaceId: ws, label: 'Categoría', type: 'list', role: 'category',
    options: [{ label: 'Comida', appliesTo: 'out' }, { label: 'Luz', appliesTo: 'out' }, { label: 'Ventas', appliesTo: 'in' }, { label: 'Varios' }],
  })).value;
  category = field.id;
  o = Object.fromEntries(field.options.map((x) => [x.label, x.id]));
});
afterEach(async () => {
  await h.driver.close();
});

const values = (label: string | null): FieldValues => (label === null ? {} : { [category]: { type: 'list', optionId: o[label]! } });
const tx = (kind: 'income' | 'expense', label: string | null, amountMinor: number, date = '2026-06-10') =>
  c.transactions.create({ accountId: bank, kind, amountMinor, date, description: `${label ?? 'algo'} ${amountMinor}`, values: values(label) });
const spend = (label: string | null, amountMinor: number, date?: string) => tx('expense', label, amountMinor, date);
const cap = (label: string, amountMinor: number, fromMonth?: string) =>
  c.budgets.set(ws, { optionId: o[label]!, amountMinor, ...(fromMonth === undefined ? {} : { fromMonth }) });
const month = (m?: string) => c.budgets.month(ws, m);
const row = async (label: string, m?: string) => (await month(m)).out.rows.find((r) => r.optionId === o[label])!;

describe('el tope rige hasta que se cambia', () => {
  it('vale desde su mes en adelante, no antes; el más reciente manda; cero lo quita', async () => {
    await cap('Comida', 10_000, '2026-04');
    await cap('Comida', 12_000, '2026-06');
    const at = async (m: string) => (await row('Comida', m))?.amountMinor ?? null;
    expect([await at('2026-03'), await at('2026-04'), await at('2026-05'), await at('2026-06'), await at('2027-01')]).toEqual([null, 10_000, 10_000, 12_000, 12_000]);
    await cap('Comida', 0, '2026-08');
    expect([await at('2026-07'), await at('2026-08')]).toEqual([12_000, null]);
    expect((await row('Comida', '2026-07')).fromMonth).toBe('2026-06');
  });

  it('solo ese mes: al siguiente vuelve lo de antes, y lo que ya estuviera puesto manda', async () => {
    await cap('Comida', 10_000, '2026-04');
    await cap('Luz', 5_000, '2026-04');
    await cap('Luz', 6_000, '2026-07');
    const at = async (label: string, m: string) => (await row(label, m))?.amountMinor ?? null;
    const m = await c.budgets.setMany(ws, { once: true, items: [{ optionId: o['Comida']!, amountMinor: 13_000 }, { optionId: o['Luz']!, amountMinor: 2_000 }] });
    expect(m.auditActionId).not.toBeNull();
    expect([await at('Comida', '2026-05'), await at('Comida', '2026-06'), await at('Comida', '2026-07')]).toEqual([10_000, 13_000, 10_000]);
    expect([await at('Luz', '2026-05'), await at('Luz', '2026-06'), await at('Luz', '2026-07')]).toEqual([5_000, 2_000, 6_000]);
    // Y se deshace igual.
    await c.budgets.setMany(ws, { once: true, items: [{ optionId: o['Comida']!, amountMinor: 10_000 }, { optionId: o['Luz']!, amountMinor: 5_000 }] });
    expect([await at('Comida', '2026-06'), await at('Comida', '2026-08'), await at('Luz', '2026-06'), await at('Luz', '2026-08')]).toEqual([10_000, 10_000, 5_000, 6_000]);
  });

  it('cambiar el mismo mes no crea otra línea; guardar lo que ya rige no escribe nada', async () => {
    await cap('Comida', 10_000);
    await cap('Comida', 11_000);
    expect(await countRows(h.driver, 'budget_lines')).toBe(1);
    const same = await cap('Comida', 11_000, '2026-07');
    expect(same.auditActionId).toBeNull();
    expect(await countRows(h.driver, 'budget_lines')).toBe(1);
    // Quitar algo que no tiene tope tampoco.
    expect((await cap('Luz', 0)).auditActionId).toBeNull();
  });

  it('un cambio hacia atrás solo llega hasta el siguiente cambio ya puesto', async () => {
    await cap('Comida', 12_000, '2026-06');
    await cap('Comida', 9_000, '2026-04');
    expect([(await row('Comida', '2026-05')).amountMinor, (await row('Comida', '2026-06')).amountMinor]).toEqual([9_000, 12_000]);
  });

  it('rechaza montos, meses y opciones que no valen', async () => {
    for (const amountMinor of [-1, 1.5, Number.NaN]) expect(await codeOf(cap('Comida', amountMinor))).toBe('budget_invalid');
    for (const m of ['2026-13', '2026-6', '', '2026-06-01']) expect(await codeOf(cap('Comida', 1, m))).toBe('budget_invalid');
    expect(await codeOf(c.budgets.set(ws, { optionId: 'nadie', amountMinor: 1 }))).toBe('not_found');
    const other = (await c.fields.create({ workspaceId: ws, label: 'Zona', type: 'list', options: [{ label: 'Norte' }] })).value;
    expect(await codeOf(c.budgets.set(ws, { optionId: other.options[0]!.id, amountMinor: 1 }))).toBe('budget_invalid');
    await c.fields.deactivateOption(o['Luz']!);
    expect(await codeOf(cap('Luz', 1))).toBe('option_inactive');
    expect(await countRows(h.driver, 'budget_lines')).toBe(0);
  });

  it('un mes que ya está cerrado no cambia de tope; uno abierto sí', async () => {
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await codeOf(cap('Comida', 1, '2026-05'))).toBe('period_closed');
    await cap('Comida', 1, '2026-06');
  });

  it('varios a la vez: todo o nada, con una sola acción que dice cuántos', async () => {
    const before = await countRows(h.driver, 'audit_log');
    expect(await codeOf(c.budgets.setMany(ws, { items: [{ optionId: o['Comida']!, amountMinor: 5 }, { optionId: o['Luz']!, amountMinor: -5 }] }))).toBe('budget_invalid');
    expect(await countRows(h.driver, 'budget_lines')).toBe(0);
    await c.budgets.setMany(ws, { items: [{ optionId: o['Comida']!, amountMinor: 5 }, { optionId: o['Luz']!, amountMinor: 7 }] });
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    const [entry] = (await c.audit.list(ws, { entityType: 'budget' })).items;
    expect(entry).toMatchObject({ action: 'budget', message: 'audit.budget.set_many', params: { count: 2, month: '2026-06' } });
    await cap('Comida', 6);
    expect((await c.audit.list(ws, { entityType: 'budget' })).items[0]).toMatchObject({
      message: 'audit.budget.set', params: { label: 'Comida', amountMinor: 6 }, changes: [{ entityId: o['Comida'], path: 'budget:out:2026-06', old: 5, new: 6 }],
    });
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });
});

describe('gastado, comprometido y lo que queda', () => {
  it('queda = tope − gastado − lo que ya tiene dueño este mes', async () => {
    await cap('Comida', 20_000);
    await spend('Comida', 6_000);
    await spend('Comida', 1_500, '2026-06-20'); // anotado a futuro
    await spend('Comida', 9_999, '2026-05-31'); // otro mes
    await spend('Comida', 9_999, '2026-07-01');
    await c.schedules.create({
      workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 2_000, description: 'Colmado', values: values('Comida'),
      rule: { freq: 'month', startDate: '2026-06-28', every: 1 }, mode: 'confirm',
    });
    expect(await row('Comida')).toMatchObject({ amountMinor: 20_000, usedMinor: 6_000, committedMinor: 3_500, remainingMinor: 10_500, state: 'on_track' });
  });

  it('un fijo ya registrado cuenta una vez; uno en pausa no compromete; uno atrasado sí', async () => {
    await cap('Luz', 10_000);
    const s = (await c.schedules.create({
      workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 3_000, description: 'Luz', values: values('Luz'),
      rule: { freq: 'month', startDate: '2026-06-10', every: 1 }, mode: 'confirm',
    })).value;
    expect(await row('Luz')).toMatchObject({ usedMinor: 0, committedMinor: 3_000, remainingMinor: 7_000 });
    await c.schedules.pause(s.id);
    expect(await row('Luz')).toMatchObject({ committedMinor: 0, remainingMinor: 10_000 });
    await c.schedules.resume(s.id);
    expect((await row('Luz')).committedMinor).toBe(3_000);
    await c.schedules.post(s.id, '2026-06-10');
    expect(await row('Luz')).toMatchObject({ usedMinor: 3_000, committedMinor: 0, remainingMinor: 7_000 });
  });

  it('un reembolso resta del gasto; anulados y transferencias no cuentan', async () => {
    const cash = (await c.accounts.create({ workspaceId: ws, name: 'Efectivo', type: 'cash' })).value.id;
    await cap('Comida', 10_000);
    await spend('Comida', 8_000);
    await tx('income', 'Comida', 3_000);
    await c.transactions.void((await spend('Comida', 5_000)).value.id);
    await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 4_000, date: '2026-06-10', description: 'Retiro', values: values('Comida') });
    expect(await row('Comida')).toMatchObject({ usedMinor: 5_000, remainingMinor: 5_000 });
    const m = await month();
    expect(m.out.usedMinor).toBe(5_000);
    expect(m.in.usedMinor + m.in.unbudgetedMinor).toBe(0);
  });

  it('un reembolso mayor que lo gastado deja más que el tope, sin negativos raros', async () => {
    await cap('Comida', 10_000);
    await tx('income', 'Comida', 3_000);
    expect(await row('Comida')).toMatchObject({ usedMinor: -3_000, remainingMinor: 13_000, state: 'on_track' });
  });

  it('lo gastado sin tope se ve: por categoría y lo que no tiene categoría', async () => {
    await cap('Comida', 10_000);
    await spend('Comida', 1_000);
    await spend('Luz', 2_500);
    await spend(null, 700);
    await tx('income', null, 50);
    const m = await month();
    expect(m.out.unbudgeted.map((u) => [u.label, u.usedMinor])).toEqual([['Luz', 2_500], [null, 700]]);
    expect(m.out).toMatchObject({ amountMinor: 10_000, usedMinor: 1_000, unbudgetedMinor: 3_200 });
    expect(m.in.unbudgeted.map((u) => [u.label, u.usedMinor])).toEqual([[null, 50]]);
  });

  it('meta de ingreso: lo que entró menos lo devuelto, y si se llegó', async () => {
    await cap('Ventas', 10_000);
    await tx('income', 'Ventas', 9_000);
    const goal = async () => (await month()).in.rows[0]!;
    expect(await goal()).toMatchObject({ direction: 'in', amountMinor: 10_000, usedMinor: 9_000, remainingMinor: 1_000 });
    await tx('income', 'Ventas', 2_000);
    expect(await goal()).toMatchObject({ usedMinor: 11_000, remainingMinor: -1_000, state: 'reached' });
    await spend('Ventas', 4_000); // devolución a un cliente
    expect(await goal()).toMatchObject({ usedMinor: 7_000 });
  });

  it('una categoría de ida y vuelta puede tener tope y meta: cada uno cuenta su lado', async () => {
    await c.budgets.set(ws, { optionId: o['Varios']!, direction: 'out', amountMinor: 5_000 });
    await c.budgets.set(ws, { optionId: o['Varios']!, direction: 'in', amountMinor: 8_000 });
    await spend('Varios', 1_000);
    await tx('income', 'Varios', 3_000);
    const m = await month();
    expect([m.out.rows[0]!.usedMinor, m.in.rows[0]!.usedMinor]).toEqual([1_000, 3_000]);
  });

  it('el neto del mes por categorías es siempre el de los totales', async () => {
    const next = prng(11);
    const labels = ['Comida', 'Luz', 'Ventas', 'Varios', null];
    await cap('Comida', 10_000);
    await cap('Ventas', 5_000);
    await c.budgets.set(ws, { optionId: o['Varios']!, direction: 'out', amountMinor: 500 });
    await c.budgets.set(ws, { optionId: o['Varios']!, direction: 'in', amountMinor: 500 });
    for (let i = 0; i < 80; i += 1) {
      const label = labels[Math.floor(next() * labels.length)]!;
      await tx(next() < 0.5 ? 'income' : 'expense', label, 1 + Math.floor(next() * 9_000), `2026-06-${String(1 + Math.floor(next() * 15)).padStart(2, '0')}`);
    }
    const m = await month();
    const t = await c.queries.totals(ws, { period: { preset: 'this_month' } });
    expect(m.in.usedMinor + m.in.unbudgetedMinor - m.out.usedMinor - m.out.unbudgetedMinor).toBe(t.inMinor - t.outMinor);
  });
});

describe('«Por salir»: la cifra y su lista', () => {
  /** Lo que la lista suma a un lado: lo que va en el otro sentido resta. */
  const listed = (side: 'in' | 'out', due: readonly BudgetDue[]) => due.reduce((n, d) => n + ((d.kind === 'income') === (side === 'in') ? d.amountMinor : -d.amountMinor), 0);
  const fixed = (label: string, amountMinor: number, startDate: string, kind: 'income' | 'expense' = 'expense') =>
    c.schedules.create({ workspaceId: ws, kind, accountId: bank, amountMinor, description: `Fijo ${label} ${amountMinor}`, values: values(label), rule: { freq: 'month', startDate, every: 1 }, mode: 'confirm' });

  it('lista lo anotado con fecha por venir junto a los fijos, de más a menos', async () => {
    await cap('Comida', 20_000);
    await spend('Comida', 1_500, '2026-06-20');
    await spend('Luz', 9_999, '2026-06-20'); // sin tope: ni en la cifra ni en la lista
    await fixed('Comida', 2_000, '2026-06-28');
    const { out } = await month();
    expect(out.due.map((d) => [d.description, d.date, d.amountMinor, d.transactionId === null])).toEqual([
      ['Fijo Comida 2000', '2026-06-28', 2_000, true],
      ['Comida 1500', '2026-06-20', 1_500, false],
    ]);
    expect(out.committedMinor).toBe(3_500);
  });

  it('suman lo mismo siempre, con devoluciones, anulados, transferencias, pausas y categorías fusionadas', async () => {
    const cash = (await c.accounts.create({ workspaceId: ws, name: 'Efectivo', type: 'cash' })).value.id;
    const next = prng(7);
    const pick = <T,>(list: readonly T[]) => list[Math.floor(next() * list.length)]!;
    const labels = ['Comida', 'Luz', 'Ventas', 'Varios'] as const;
    const day = () => `2026-${pick(['06', '07'])}-${String(1 + Math.floor(next() * 28)).padStart(2, '0')}`;
    await cap('Comida', 10_000);
    await cap('Ventas', 5_000);
    await c.budgets.set(ws, { optionId: o['Varios']!, direction: 'out', amountMinor: 500 });
    await c.budgets.set(ws, { optionId: o['Varios']!, direction: 'in', amountMinor: 500 });
    for (let i = 0; i < 90; i += 1) {
      const made = await tx(pick(['income', 'expense'] as const), pick([...labels, null]), 1 + Math.floor(next() * 9_000), day());
      if (next() < 0.1) await c.transactions.void(made.value.id);
    }
    await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 4_000, date: '2026-06-22', description: 'Retiro', values: values('Comida') });
    for (let i = 0; i < 12; i += 1) {
      const made = await fixed(pick(labels), 1 + Math.floor(next() * 3_000), day(), pick(['income', 'expense', 'expense'] as const));
      if (i % 5 === 0) await c.schedules.pause(made.value.id);
    }
    await c.fields.mergeOptions(o['Luz']!, o['Comida']!);
    let checked = 0;
    for (const m of ['2026-05', '2026-06', '2026-07']) {
      const b = await month(m);
      for (const side of ['out', 'in'] as const) {
        const { rows, due, committedMinor } = b[side];
        expect(listed(side, due)).toBe(committedMinor);
        for (const r of rows) expect(listed(side, due.filter((d) => d.optionId === r.optionId))).toBe(r.committedMinor);
        checked += due.length;
      }
    }
    expect(checked).toBeGreaterThan(20);
  });
});

describe('ritmo: una regla que se puede explicar', () => {
  const pace = (over: Partial<Parameters<typeof paceOf>[0]> = {}) =>
    paceOf({ direction: 'out', amountMinor: 10_000, usedMinor: 0, committedMinor: 0, looseMinor: 0, looseCount: 5, dayOfMonth: 15, daysInMonth: 30, ...over });

  it('pasado, ya comprometido de más, a este ritmo no llega, y va bien', () => {
    expect(pace({ usedMinor: 10_001 }).state).toBe('over');
    expect(pace({ usedMinor: 10_000 }).state).not.toBe('over');
    expect(pace({ usedMinor: 6_000, committedMinor: 4_001 }).state).toBe('committed_over');
    expect(pace({ usedMinor: 6_000, looseMinor: 6_000 })).toMatchObject({ state: 'at_risk', projectedMinor: 12_000 });
    expect(pace({ usedMinor: 4_000, looseMinor: 4_000 })).toMatchObject({ state: 'on_track', projectedMinor: 8_000 });
  });
  it('lo fijo no se multiplica: el alquiler pagado el día 1 no hace prever treinta', () => {
    expect(pace({ usedMinor: 9_000, looseMinor: 0, dayOfMonth: 10 })).toMatchObject({ state: 'on_track', projectedMinor: 9_000 });
  });
  it('con menos de siete días o de tres compras no se adivina', () => {
    expect(pace({ usedMinor: 6_000, looseMinor: 6_000, dayOfMonth: 6 })).toMatchObject({ state: 'on_track', projectedMinor: null });
    expect(pace({ usedMinor: 6_000, looseMinor: 6_000, looseCount: 2 })).toMatchObject({ state: 'on_track', projectedMinor: null });
  });
  it('cuánto se puede gastar al día en lo que resta, contando hoy', () => {
    expect(pace({ usedMinor: 2_000, committedMinor: 1_600 }).perDayMinor).toBe(400); // 6 400 entre 16 días
    expect(pace({ usedMinor: 12_000 }).perDayMinor).toBe(0);
    expect(pace({ dayOfMonth: null }).perDayMinor).toBeNull();
  });
  it('a buen paso: lo que se llevaría gastado hoy yendo justo al tope, con lo fijo aparte', () => {
    expect(pace({ usedMinor: 4_000, looseMinor: 4_000 }).evenMinor).toBe(5_000); // la mitad del mes, la mitad del tope
    expect(pace({ dayOfMonth: 30 }).evenMinor).toBe(10_000);
    // Alquiler de 6 000 ya pagado: de los 4 000 sueltos toca la mitad, no de los 10 000.
    expect(pace({ usedMinor: 7_000, looseMinor: 1_000 }).evenMinor).toBe(8_000);
    // Uno que aún no ha salido no adelanta a nadie: baja lo que se puede ir gastando.
    expect(pace({ usedMinor: 1_000, looseMinor: 1_000, committedMinor: 6_000 }).evenMinor).toBe(2_000);
  });
  it('sin nada suelto que gastar no hay paso que llevar', () => {
    expect(pace({ usedMinor: 10_000, looseMinor: 0 }).evenMinor).toBeNull();
    expect(pace({ usedMinor: 0, committedMinor: 12_000 }).evenMinor).toBeNull();
    expect(pace({ dayOfMonth: null }).evenMinor).toBeNull();
    expect(pace({ direction: 'in', usedMinor: 2_000, looseMinor: 2_000 }).evenMinor).toBeNull();
  });
  it('en una meta de ingreso pasarse es bueno', () => {
    expect(pace({ direction: 'in', usedMinor: 10_000 }).state).toBe('reached');
    expect(pace({ direction: 'in', usedMinor: 6_000, committedMinor: 4_000 }).state).toBe('on_track');
    expect(pace({ direction: 'in', usedMinor: 2_000, looseMinor: 2_000 })).toMatchObject({ state: 'behind', projectedMinor: 4_000 });
    expect(pace({ direction: 'in', usedMinor: 6_000, looseMinor: 6_000 }).state).toBe('on_track');
  });
  it('el mes entero: su paso, cómo acaba y cuánto queda por día salen de sus categorías', async () => {
    await cap('Comida', 30_000);
    await cap('Luz', 5_000);
    for (const d of ['2026-06-02', '2026-06-05', '2026-06-09']) await spend('Comida', 6_000, d);
    await spend('Luz', 5_000, '2026-06-03');
    const { out, daysInMonth } = await c.budgets.month(ws);
    expect(daysInMonth).toBe(30);
    // Comida: 18 000 en 15 días, 36 000 al acabar. Luz: una sola compra no se multiplica.
    expect(out).toMatchObject({ usedMinor: 23_000, projectedMinor: 41_000, perDayMinor: 750 });
    expect(out.evenMinor).toBe(15_000 + 2_500);
    const before = (await c.budgets.month(ws, '2026-05')).out;
    expect(before).toMatchObject({ projectedMinor: null, perDayMinor: null, evenMinor: null });
  });
  it('lo que sobra en una categoría no paga lo que falta en otra: al día se cuenta sin las pasadas', async () => {
    await cap('Comida', 16_000);
    await cap('Luz', 5_000);
    await spend('Luz', 9_000, '2026-06-03');
    expect((await c.budgets.month(ws)).out).toMatchObject({ remainingMinor: 12_000, perDayMinor: 1_000 });
  });
  it('un mes pasado solo dice si se cumplió, y uno por venir solo lo comprometido', async () => {
    await cap('Comida', 5_000, '2026-04');
    await spend('Comida', 6_000, '2026-05-10');
    await spend('Comida', 1_000, '2026-07-10');
    expect(await row('Comida', '2026-05')).toMatchObject({ usedMinor: 6_000, committedMinor: 0, state: 'over', perDayMinor: null, projectedMinor: null });
    expect(await row('Comida', '2026-07')).toMatchObject({ usedMinor: 0, committedMinor: 1_000, remainingMinor: 4_000, state: 'on_track', perDayMinor: null });
  });
  it('lo registrado por un fijo no entra en el ritmo', async () => {
    await cap('Luz', 5_000);
    const s = (await c.schedules.create({
      workspaceId: ws, kind: 'expense', accountId: bank, amountMinor: 4_000, description: 'Luz', values: values('Luz'),
      rule: { freq: 'month', startDate: '2026-06-02', every: 1 }, mode: 'confirm',
    })).value;
    await c.schedules.post(s.id, '2026-06-02');
    for (const day of ['03', '04', '05']) await spend('Luz', 100, `2026-06-${day}`);
    // 4 000 fijos + 300 sueltos en 15 días → 600 en el mes.
    expect(await row('Luz')).toMatchObject({ usedMinor: 4_300, projectedMinor: 4_600, state: 'on_track' });
  });
});

describe('categorías fusionadas o desactivadas', () => {
  it('al fusionar, los topes se suman en el destino mes a mes; cambiarlo después manda sobre los dos', async () => {
    await cap('Comida', 10_000, '2026-04');
    await cap('Luz', 3_000, '2026-05');
    await spend('Luz', 500);
    await c.fields.mergeOptions(o['Luz']!, o['Comida']!);
    expect((await month('2026-04')).out.rows.map((r) => [r.label, r.amountMinor])).toEqual([['Comida', 10_000]]);
    expect((await month()).out.rows.map((r) => [r.label, r.amountMinor, r.usedMinor])).toEqual([['Comida', 13_000, 500]]);
    await cap('Comida', 12_000);
    expect((await row('Comida')).amountMinor).toBe(12_000);
    expect((await row('Comida', '2026-05')).amountMinor).toBe(13_000);
    await cap('Comida', 0, '2026-07');
    expect(await row('Comida', '2026-07')).toBeUndefined();
    expect(await codeOf(cap('Luz', 1))).toBe('option_inactive');
  });

  it('una categoría desactivada conserva su tope y su gasto, marcada; solo se le puede quitar', async () => {
    await cap('Luz', 3_000);
    await spend('Luz', 500);
    await c.fields.deactivateOption(o['Luz']!);
    expect(await row('Luz')).toMatchObject({ active: false, amountMinor: 3_000, usedMinor: 500 });
    await cap('Luz', 0);
    expect((await month()).out.unbudgeted).toMatchObject([{ label: 'Luz', active: false, usedMinor: 500 }]);
  });

  it('sin campo de categoría no hay presupuesto, pero sí se ve lo que se gastó', async () => {
    await cap('Comida', 3_000);
    await spend('Comida', 500);
    await c.fields.deactivate(category);
    const m = await month();
    expect(m.field).toBeNull();
    expect(m.out).toMatchObject({ rows: [], unbudgetedMinor: 500 });
  });
});

describe('proponer topes (no guarda nada)', () => {
  it('con la mediana de los últimos meses completos, hacia arriba y a tres cifras', async () => {
    for (const [m, n] of [['01', 10_010], ['02', 99_999], ['03', 12_345], ['04', 12_000], ['05', 12_351]] as const) await spend('Comida', n, `2026-${m}-10`);
    await spend('Comida', 500_000); // el mes en curso no cuenta
    await spend('Luz', 4_000, '2026-03-05'); // un mes de cinco: no es de todos los meses
    await cap('Comida', 9_000);
    const p = await c.budgets.propose(ws, { from: 'median' });
    expect(p).toMatchObject({ month: '2026-06', monthsUsed: 5 });
    expect(p.items).toEqual([{ optionId: o['Comida'], label: 'Comida', direction: 'out', amountMinor: 12_400, currentMinor: 9_000 }]);
    expect(await countRows(h.driver, 'budget_lines')).toBe(1);
    await c.budgets.setMany(ws, { items: p.items });
    expect((await row('Comida')).amountMinor).toBe(12_400);
  });
  it('sin meses anteriores no propone nada', async () => {
    await spend('Comida', 500);
    expect(await c.budgets.propose(ws, { from: 'median' })).toMatchObject({ monthsUsed: 0, items: [] });
  });
  it('copiar el mes pasado: sus topes, o lo que de verdad se gastó', async () => {
    await cap('Comida', 9_000, '2026-05');
    await cap('Luz', 1_000, '2026-05');
    await cap('Comida', 5_000, '2026-06');
    await cap('Luz', 0, '2026-06');
    await spend('Luz', 1_234, '2026-05-05');
    expect((await c.budgets.propose(ws, { from: 'last_month' })).items.map((i) => [i.label, i.amountMinor, i.currentMinor])).toEqual([['Comida', 9_000, 5_000], ['Luz', 1_000, 0]]);
    expect((await c.budgets.propose(ws, { from: 'last_month_used' })).items.map((i) => [i.label, i.amountMinor])).toEqual([['Luz', 1_240]]);
  });
});
