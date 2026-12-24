// Apartados (docs/ARCHITECTURE.md 3.13): dinero separado dentro de una cuenta sin moverlo, y la única definición del
// disponible (saldo − apartado) que usan cuentas, inicio, proyección y avisos.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import type { Cuadra } from '../index';
import type { Id, Warning } from '../types';
import { arrivalMonth, goalPace, goalPlan, paceToArrive } from './goals';
import { prng } from './ledger.fixture';
import { codeOf, countRows } from './movements.testkit';

const DOP = { code: 'DOP', minorDigits: 2 } as const;
let h: TestCuadra;
let c: Cuadra;
let ws: Id;
let bank: Id;
let cash: Id;

beforeEach(async () => {
  h = await createTestCuadra();
  c = h.cuadra;
  ws = (await c.workspaces.create({ name: 'Casa', currency: DOP })).value.id;
  bank = (await c.accounts.create({ workspaceId: ws, name: 'Banco', type: 'bank', opening: { amountMinor: 100_000, direction: 'in', date: '2026-01-01' } })).value.id;
  cash = (await c.accounts.create({ workspaceId: ws, name: 'Efectivo', type: 'cash' })).value.id;
});
afterEach(async () => {
  await h.driver.close();
});

const newGoal = async (over: Partial<Parameters<Cuadra['goals']['create']>[0]> = {}) =>
  (await c.goals.create({ workspaceId: ws, accountId: bank, name: 'Vacaciones', ...over })).value;
const account = (id: Id) => c.accounts.get(id);
const codes = (warnings: readonly Warning[]) => warnings.map((w) => w.code);

describe('meter y sacar', () => {
  it('apartar no mueve dinero: el saldo sigue igual y baja el disponible', async () => {
    const g = await newGoal();
    const m = await c.goals.put(g.id, { amountMinor: 30_000 });
    expect(m.value.savedMinor).toBe(30_000);
    expect(await account(bank)).toMatchObject({ balanceMinor: 100_000, reservedMinor: 30_000, availableMinor: 70_000 });
    expect(await account(cash)).toMatchObject({ balanceMinor: 0, reservedMinor: 0, availableMinor: 0 });
    expect(await countRows(h.driver, 'transactions')).toBe(1);
    await c.goals.take(g.id, { amountMinor: 10_000, note: 'Pasajes' });
    expect((await account(bank)).availableMinor).toBe(80_000);
    const d = await c.goals.get(g.id);
    expect(d.moves.map((x) => [x.amountMinor, x.note])).toEqual([[-10_000, 'Pasajes'], [30_000, '']]);
  });

  it('no se aparta más de lo disponible, contando los otros apartados', async () => {
    const a = await newGoal();
    const b = await newGoal({ name: 'Emergencias' });
    await c.goals.put(a.id, { amountMinor: 80_000 });
    const over = c.goals.put(b.id, { amountMinor: 20_001 });
    await expect(over).rejects.toMatchObject({ code: 'goal_exceeds_balance', details: { availableMinor: 20_000 } });
    await c.goals.put(b.id, { amountMinor: 20_000 });
    expect((await account(bank)).availableMinor).toBe(0);
  });

  it('no se saca más de lo que hay, tampoco con fecha anterior a cuando se metió', async () => {
    const g = await newGoal();
    await c.goals.put(g.id, { amountMinor: 5_000, date: '2026-06-10' });
    await expect(c.goals.take(g.id, { amountMinor: 5_001 })).rejects.toMatchObject({ code: 'goal_exceeds_balance', details: { reason: 'saved', savedMinor: 5_000 } });
    expect(await codeOf(c.goals.take(g.id, { amountMinor: 1, date: '2026-06-09' }))).toBe('goal_exceeds_balance');
    await c.goals.take(g.id, { amountMinor: 5_000, date: '2026-06-10' });
    expect((await c.goals.get(g.id)).savedMinor).toBe(0);
  });

  it('montos y fechas: cero, decimales, futuro y fechas inventadas se rechazan sin escribir', async () => {
    const g = await newGoal();
    for (const amountMinor of [0, -5, 1.5, Number.NaN]) expect(await codeOf(c.goals.put(g.id, { amountMinor }))).toBe('invalid_amount');
    expect(await codeOf(c.goals.put(g.id, { amountMinor: 1, date: '2026-06-16' }))).toBe('invalid_date');
    expect(await codeOf(c.goals.put(g.id, { amountMinor: 1, date: '2026-02-30' }))).toBe('invalid_date');
    expect(await countRows(h.driver, 'goal_moves')).toBe(0);
  });

  it('un periodo cerrado no cambia por dentro: ni meter ni sacar con esa fecha', async () => {
    const g = await newGoal();
    await c.closings.close(ws, { throughDate: '2026-05-31' });
    expect(await codeOf(c.goals.put(g.id, { amountMinor: 1_000, date: '2026-05-31' }))).toBe('period_closed');
    await c.goals.put(g.id, { amountMinor: 1_000, date: '2026-06-01' });
    expect(await codeOf(c.goals.take(g.id, { amountMinor: 1_000, date: '2026-05-20' }))).toBe('period_closed');
  });
});

describe('objetivo y fecha', () => {
  const plan = (over: Partial<Parameters<typeof goalPlan>[0]> = {}) =>
    goalPlan({ targetMinor: 60_000, targetDate: '2026-11-30', savedMinor: 0, thisMonthMinor: 0, closed: false, today: '2026-06-15', ...over });

  it('cuánto al mes: lo que faltaba al empezar el mes entre los meses que quedan, contando este', () => {
    expect(plan()).toMatchObject({ state: 'open', remainingMinor: 60_000, monthsLeft: 6, monthlyMinor: 10_000, dueThisMonthMinor: 10_000, percent: 0 });
    // Meter dinero este mes no cambia la cuota: baja lo que falta del mes.
    expect(plan({ savedMinor: 4_000, thisMonthMinor: 4_000 })).toMatchObject({ monthlyMinor: 10_000, dueThisMonthMinor: 6_000, remainingMinor: 56_000, percent: 6 });
    expect(plan({ savedMinor: 15_000, thisMonthMinor: 15_000 })).toMatchObject({ monthlyMinor: 10_000, dueThisMonthMinor: 0 });
  });
  it('redondea hacia arriba: siguiendo la cuota se llega', () => {
    const p = plan({ targetMinor: 100, targetDate: '2026-08-01' });
    expect(p).toMatchObject({ monthsLeft: 3, monthlyMinor: 34 });
    expect(p.monthlyMinor! * p.monthsLeft!).toBeGreaterThanOrEqual(100);
  });
  it('este mes es el último: falta todo ahora; pasada la fecha, atrasado', () => {
    expect(plan({ targetDate: '2026-06-30' })).toMatchObject({ state: 'open', monthsLeft: 1, monthlyMinor: 60_000 });
    expect(plan({ targetDate: '2026-06-14', savedMinor: 10_000 })).toMatchObject({ state: 'overdue', monthsLeft: 0, monthlyMinor: 50_000, dueThisMonthMinor: 50_000 });
  });
  it('sin fecha o sin objetivo no se inventa una cuota', () => {
    expect(plan({ targetDate: null })).toMatchObject({ state: 'open', remainingMinor: 60_000, monthsLeft: null, monthlyMinor: null, dueThisMonthMinor: null });
    expect(plan({ targetMinor: null })).toMatchObject({ state: 'open', remainingMinor: null, percent: null, monthlyMinor: null });
  });
  it('completado al llegar, y sigue completado si se pasa; cerrado manda', () => {
    expect(plan({ savedMinor: 60_000 })).toMatchObject({ state: 'completed', remainingMinor: 0, percent: 100, monthlyMinor: 0, dueThisMonthMinor: 0 });
    expect(plan({ savedMinor: 70_000 })).toMatchObject({ state: 'completed', remainingMinor: 0, percent: 100 });
    expect(plan({ savedMinor: 59_999 })).toMatchObject({ state: 'open', percent: 99 });
    expect(plan({ savedMinor: 10, closed: true })).toMatchObject({ state: 'closed', monthlyMinor: null });
  });
  it('siguiendo la cuota cada mes se llega justo, sin pasarse ni quedarse corto', () => {
    const next = prng(7);
    for (let i = 0; i < 200; i += 1) {
      const target = 1 + Math.floor(next() * 5_000_000);
      const months = 1 + Math.floor(next() * 24);
      let saved = 0;
      for (let m = 0; m < months; m += 1) {
        const month = 6 + m;
        const today = `${2026 + Math.floor((month - 1) / 12)}-${String(((month - 1) % 12) + 1).padStart(2, '0')}-15`;
        const last = 6 + months - 1;
        const targetDate = `${2026 + Math.floor((last - 1) / 12)}-${String(((last - 1) % 12) + 1).padStart(2, '0')}-28`;
        saved += plan({ targetMinor: target, targetDate, savedMinor: saved, today }).dueThisMonthMinor!;
      }
      expect(saved).toBe(target);
    }
  });
  it('el servicio cuenta lo metido este mes con el reloj del equipo', async () => {
    const g = await newGoal({ targetMinor: 60_000, targetDate: '2026-11-30', initialMinor: 6_000 });
    expect(g).toMatchObject({ savedMinor: 6_000, thisMonthMinor: 6_000, monthlyMinor: 10_000, dueThisMonthMinor: 4_000 });
    h.clock.setToday('2026-07-02');
    expect((await c.goals.list(ws))[0]).toMatchObject({ thisMonthMinor: 0, monthsLeft: 5, monthlyMinor: 10_800, dueThisMonthMinor: 10_800 });
  });
});

describe('a este paso', () => {
  const months = (...xs: Array<[string, number]>) => xs.map(([month, minor]) => ({ month, minor }));

  it('es lo que se mete al mes, contando los meses en que no se metió nada', () => {
    expect(goalPace(months(['2026-04', 3_000], ['2026-05', 3_000], ['2026-06', 3_000]), '2026-06')).toBe(3_000);
    expect(goalPace(months(['2026-03', 6_000], ['2026-06', 6_000]), '2026-06')).toBe(3_000);
  });
  it('este mes aún no cuenta si no se ha metido nada: queda tiempo', () => {
    expect(goalPace(months(['2026-04', 3_000], ['2026-05', 3_000]), '2026-06')).toBe(3_000);
    expect(goalPace(months(['2026-06', 2_000]), '2026-06')).toBe(2_000);
  });
  it('mira los últimos seis meses, no lo de hace un año', () => {
    expect(goalPace(months(['2025-01', 90_000], ['2026-01', 1_000], ['2026-06', 5_000]), '2026-06')).toBe(1_000);
  });
  it('lo sacado resta; si se saca más de lo que se mete, o no se mete nada, no hay paso', () => {
    expect(goalPace(months(['2026-05', 5_000], ['2026-06', -1_000]), '2026-06')).toBe(2_000);
    expect(goalPace(months(['2026-05', 5_000], ['2026-06', -6_000]), '2026-06')).toBeNull();
    expect(goalPace([], '2026-06')).toBeNull();
    expect(goalPace(months(['2025-06', 5_000]), '2026-06')).toBeNull();
  });

  it('en qué mes se llega: con lo de este mes ya puesto, se empieza a contar el que viene', () => {
    const at = (over: Partial<Parameters<typeof arrivalMonth>[0]> = {}) => arrivalMonth({ remainingMinor: 9_000, monthlyMinor: 1_000, thisMonthMinor: 1_000, month: '2026-06', ...over });
    expect(at()).toBe('2027-03');
    expect(at({ thisMonthMinor: 0 })).toBe('2027-02');
    expect(at({ thisMonthMinor: 0, monthlyMinor: 9_000 })).toBe('2026-06');
    // Subir el paso a mitad de mes: lo que falta de este mes también se puede poner.
    expect(at({ monthlyMinor: 3_000 })).toBe('2026-09');
    expect(at({ monthlyMinor: 10_000 })).toBe('2026-06');
    expect(at({ remainingMinor: 0 })).toBeNull();
    expect(at({ monthlyMinor: 0 })).toBeNull();
    // A cien años vista no es una fecha, es un no.
    expect(at({ monthlyMinor: 1 })).toBeNull();
  });
  it('cuánto al mes para llegar en un mes dado es la vuelta de lo anterior', () => {
    for (const month of ['2026-06', '2026-07', '2026-12', '2028-01']) {
      const monthlyMinor = paceToArrive({ remainingMinor: 9_001, thisMonthMinor: 700, month: '2026-06', by: month });
      expect(arrivalMonth({ remainingMinor: 9_001, monthlyMinor, thisMonthMinor: 700, month: '2026-06' })).toBe(month);
      expect(arrivalMonth({ remainingMinor: 9_001, monthlyMinor: monthlyMinor - 1, thisMonthMinor: 700, month: '2026-06' })! > month).toBe(true);
    }
  });

  it('el servicio lo cuenta con sus líneas: mes a mes, el paso y cuándo llega', async () => {
    const g = await newGoal({ targetMinor: 60_000 });
    for (const date of ['2026-04-10', '2026-05-10', '2026-06-10']) await c.goals.put(g.id, { amountMinor: 5_000, date });
    const [view] = await c.goals.list(ws);
    expect(view).toMatchObject({ paceMinor: 5_000, arrivesIn: '2027-03', months: [{ month: '2026-04', minor: 5_000 }, { month: '2026-05', minor: 5_000 }, { month: '2026-06', minor: 5_000 }] });
    const free = await newGoal({ name: 'Sin meta' });
    expect(await c.goals.get(free.id)).toMatchObject({ paceMinor: null, arrivesIn: null, months: [] });
  });
});

describe('crear, cambiar, cerrar y reabrir', () => {
  it('nombre obligatorio y sin repetir entre los abiertos; el objetivo tiene que ser un monto', async () => {
    expect(await codeOf(c.goals.create({ workspaceId: ws, accountId: bank, name: '  ' }))).toBe('name_required');
    await newGoal();
    expect(await codeOf(c.goals.create({ workspaceId: ws, accountId: cash, name: 'vacaciones' }))).toBe('duplicate_label');
    expect(await codeOf(c.goals.create({ workspaceId: ws, accountId: bank, name: 'X', targetMinor: 0 }))).toBe('invalid_amount');
    expect(await codeOf(c.goals.create({ workspaceId: ws, accountId: bank, name: 'X', targetDate: '2026-13-01' }))).toBe('invalid_date');
  });

  it('con monto inicial se crea y se mete en un solo guardado, con una sola acción', async () => {
    const before = await countRows(h.driver, 'audit_log');
    const m = await c.goals.create({ workspaceId: ws, accountId: bank, name: 'Nevera', initialMinor: 2_500 });
    expect(m.value.savedMinor).toBe(2_500);
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect(await codeOf(c.goals.create({ workspaceId: ws, accountId: bank, name: 'Carro', initialMinor: 97_501 }))).toBe('goal_exceeds_balance');
    expect(await countRows(h.driver, 'goals')).toBe(1);
  });

  it('cerrar devuelve el dinero al disponible y guarda lo que se había juntado; reabrir lo vuelve a apartar', async () => {
    const g = await newGoal({ initialMinor: 40_000 });
    const closed = (await c.goals.close(g.id)).value;
    expect(closed).toMatchObject({ savedMinor: 40_000, state: 'closed' });
    expect((await account(bank)).availableMinor).toBe(100_000);
    expect(await c.goals.list(ws)).toEqual([]);
    expect(await c.goals.list(ws, { includeClosed: true })).toHaveLength(1);
    for (const p of [c.goals.put(g.id, { amountMinor: 1 }), c.goals.take(g.id, { amountMinor: 1 }), c.goals.update(g.id, { name: 'Y' }), c.goals.close(g.id)]) {
      expect(await codeOf(p)).toBe('goal_closed');
    }
    await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 70_000, date: '2026-06-15', description: 'Boletos' });
    const again = await c.goals.reopen(g.id);
    expect(again.warnings).toEqual([{ code: 'reserved_over_balance', accountId: bank, availableMinor: -10_000 }]);
    expect((await account(bank))).toMatchObject({ balanceMinor: 30_000, reservedMinor: 40_000, availableMinor: -10_000 });
  });

  it('pasarlo a otra cuenta exige que allí haya disponible', async () => {
    const g = await newGoal({ initialMinor: 40_000 });
    expect(await codeOf(c.goals.update(g.id, { accountId: cash }))).toBe('goal_exceeds_balance');
    await c.transactions.createTransfer({ fromAccountId: bank, toAccountId: cash, amountMinor: 50_000, date: '2026-06-15', description: 'Retiro' });
    await c.goals.update(g.id, { accountId: cash });
    expect([(await account(bank)).availableMinor, (await account(cash)).availableMinor]).toEqual([50_000, 10_000]);
  });

  it('guardar sin cambios no deja historial; cada cambio deja una acción con su antes y su después', async () => {
    const g = await newGoal();
    const before = await countRows(h.driver, 'audit_log');
    expect((await c.goals.update(g.id, { name: 'Vacaciones' })).auditActionId).toBeNull();
    expect(await countRows(h.driver, 'audit_log')).toBe(before);
    await c.goals.update(g.id, { targetMinor: 90_000 });
    await c.goals.put(g.id, { amountMinor: 100 });
    const [put, edit] = (await c.audit.list(ws, { entityType: 'goal' })).items;
    expect(put).toMatchObject({ action: 'reserve', message: 'audit.goal.put', params: { name: 'Vacaciones', amountMinor: 100 } });
    expect(edit).toMatchObject({ action: 'edit', changes: [{ path: 'target_minor', old: null, new: 90_000 }] });
    expect((await c.integrity.verify(ws)).ok).toBe(true);
  });

  it('ordenar', async () => {
    const a = await newGoal();
    const b = await newGoal({ name: 'B' });
    await c.goals.reorder(ws, [b.id, a.id]);
    expect((await c.goals.list(ws)).map((g) => g.name)).toEqual(['B', 'Vacaciones']);
  });
});

describe('cuando el saldo baja o la cuenta se archiva', () => {
  it('lo fechado para después todavía no se puede apartar', async () => {
    await c.transactions.create({ accountId: cash, kind: 'income', amountMinor: 9_000, date: '2026-06-30', description: 'Quincena' });
    await expect(newGoal({ accountId: cash, initialMinor: 1 })).rejects.toMatchObject({ code: 'goal_exceeds_balance', details: { availableMinor: 0 } });
  });

  it('gastar por debajo de lo apartado se permite y se avisa; sin apartados no', async () => {
    await newGoal({ initialMinor: 90_000 });
    const ok = await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 10_000, date: '2026-06-15', description: 'Luz' });
    expect(codes(ok.warnings)).toEqual([]);
    const over = await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 1, date: '2026-06-15', description: 'Pan' });
    expect(over.warnings).toEqual([{ code: 'reserved_over_balance', accountId: bank, availableMinor: -1 }]);
    // En negativo manda ese aviso, que es peor.
    const red = await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 95_000, date: '2026-06-15', description: 'Taller' });
    expect(codes(red.warnings)).toEqual(['negative_balance']);
  });

  it('también al anular una entrada y al guardar un lote', async () => {
    const pay = (await c.transactions.create({ accountId: cash, kind: 'income', amountMinor: 5_000, date: '2026-06-15', description: 'Venta' })).value;
    await newGoal({ accountId: cash, initialMinor: 5_000 });
    const batch = await c.batches.capture({ workspaceId: ws, accountId: cash, kind: 'expense', date: '2026-06-15', rows: [{ amount: 100, description: 'a' }, { amount: 100, description: 'b' }] });
    expect(batch.status === 'saved' && batch.warnings.flatMap((r) => r.warnings).some((w) => w.code === 'reserved_over_balance' && w.availableMinor < 0)).toBe(true);
    expect(codes((await c.transactions.void(pay.id)).warnings)).toContain('negative_balance');
  });

  it('con apartados abiertos la cuenta no se archiva ni pasa a tarjeta: antes hay que cerrarlos o moverlos', async () => {
    const g = await newGoal({ initialMinor: 1_000 });
    await expect(c.accounts.archive(bank)).rejects.toMatchObject({ code: 'goal_exceeds_balance', details: { reason: 'archive', goals: [{ id: g.id, name: 'Vacaciones' }] } });
    expect(await codeOf(c.accounts.update(bank, { type: 'card' }))).toBe('goal_exceeds_balance');
    await c.goals.close(g.id);
    await c.accounts.archive(bank);
    expect(await codeOf(c.goals.reopen(g.id))).toBe('account_archived');
    expect(await codeOf(c.goals.create({ workspaceId: ws, accountId: bank, name: 'Z' }))).toBe('account_archived');
  });

  it('en una tarjeta no hay disponible ni apartados', async () => {
    const card = (await c.accounts.create({ workspaceId: ws, name: 'Tarjeta', type: 'card', opening: { amountMinor: 20_000, direction: 'out', date: '2026-06-01' } })).value.id;
    expect(await account(card)).toMatchObject({ balanceMinor: -20_000, reservedMinor: 0, availableMinor: null });
    await expect(newGoal({ accountId: card })).rejects.toMatchObject({ code: 'goal_exceeds_balance', details: { reason: 'card' } });
    // Lo que se debe en la tarjeta baja el total, no el disponible de las demás.
    expect((await c.queries.dashboard(ws)).balance).toMatchObject({ totalMinor: 80_000, availableMinor: 100_000 });
    expect((await c.forecast.get(ws, { days: 30 })).availableMinor).toBe(100_000);
  });
});

describe('proponer cuánto apartar de lo que entró', () => {
  it('reparte la cuota del mes por fecha de objetivo, sin pasar de lo que entró ni de lo disponible', async () => {
    const late = await newGoal({ name: 'Carro', targetMinor: 600_000, targetDate: '2027-05-31' }); // 50 000 al mes
    const soon = await newGoal({ name: 'Matrícula', targetMinor: 30_000, targetDate: '2026-08-15' }); // 10 000 al mes
    await newGoal({ name: 'Colchón' }); // sin objetivo: no se propone
    await newGoal({ name: 'Otra cuenta', accountId: cash, targetMinor: 1_000, targetDate: '2026-08-15' });
    const items = await c.goals.propose(ws, { accountId: bank, amountMinor: 25_000 });
    expect(items).toEqual([
      { goalId: soon.id, name: 'Matrícula', amountMinor: 10_000 },
      { goalId: late.id, name: 'Carro', amountMinor: 15_000 },
    ]);
    const before = await countRows(h.driver, 'audit_log');
    const m = await c.goals.putMany(ws, items.map(({ goalId, amountMinor }) => ({ goalId, amountMinor })));
    expect(m.value.map((g) => g.savedMinor)).toEqual([10_000, 15_000]);
    expect(await countRows(h.driver, 'audit_log')).toBe(before + 1);
    expect(await c.goals.propose(ws, { accountId: bank, amountMinor: 5_000 })).toEqual([{ goalId: late.id, name: 'Carro', amountMinor: 5_000 }]);
  });

  it('varios a la vez es todo o nada', async () => {
    const a = await newGoal();
    const b = await newGoal({ name: 'B' });
    expect(await codeOf(c.goals.putMany(ws, [{ goalId: a.id, amountMinor: 60_000 }, { goalId: b.id, amountMinor: 60_000 }]))).toBe('goal_exceeds_balance');
    expect(await countRows(h.driver, 'goal_moves')).toBe(0);
  });
});

describe('disponible = saldo − apartado, en todas partes', () => {
  it('cuentas, inicio y proyección dicen lo mismo tras cualquier secuencia', async () => {
    for (const seed of [1, 2, 3]) {
      const next = prng(seed);
      const pick = <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)]!;
      const goals: Id[] = [];
      for (const name of ['A', 'B', 'C']) goals.push((await newGoal({ name: `${name}${seed}`, accountId: pick([bank, cash]) })).id);
      const movements: Id[] = [];
      for (let i = 0; i < 60; i += 1) {
        const op = next();
        const amountMinor = 1 + Math.floor(next() * 20_000);
        try {
          if (op < 0.35) {
            movements.push((await c.transactions.create({ accountId: pick([bank, cash]), kind: next() < 0.6 ? 'income' : 'expense', amountMinor, date: '2026-06-14', description: `m${i}` })).value.id);
          } else if (op < 0.6) await c.goals.put(pick(goals), { amountMinor });
          else if (op < 0.75) await c.goals.take(pick(goals), { amountMinor });
          else if (op < 0.85 && movements.length > 0) await c.transactions.void(pick(movements));
          else if (op < 0.92) await c.goals.close(pick(goals));
          else await c.goals.reopen(pick(goals));
        } catch (error) {
          expect((error as { name?: string }).name).toBe('DomainError');
        }
      }
      const accounts = await c.accounts.list(ws, { includeArchived: true });
      const open = await c.goals.list(ws);
      for (const a of accounts) {
        const reserved = open.filter((g) => g.accountId === a.id).reduce((s, g) => s + g.savedMinor, 0);
        expect(a.reservedMinor).toBe(reserved);
        expect(a.availableMinor).toBe(a.balanceMinor - reserved);
        const f = await c.forecast.get(ws, { days: 30, accountIds: [a.id] });
        expect([f.startMinor, f.reservedMinor, f.availableMinor]).toEqual([a.balanceMinor, a.reservedMinor, a.availableMinor]);
      }
      for (const g of open) expect(g.savedMinor).toBeGreaterThanOrEqual(0);
      const d = await c.queries.dashboard(ws);
      expect(d.accounts.map((a) => [a.id, a.reservedMinor, a.availableMinor])).toEqual(accounts.map((a) => [a.id, a.reservedMinor, a.availableMinor]));
      const total = accounts.reduce((s, a) => s + a.availableMinor!, 0);
      const home = await c.queries.home(ws);
      const f = await c.forecast.get(ws, { days: 30 });
      expect([d.balance.availableMinor, home.availableMinor, f.availableMinor]).toEqual([total, total, total]);
      expect(d.balance.totalMinor - d.balance.reservedMinor).toBe(total);
      for (const id of goals) await c.goals.close(id).catch(() => undefined);
    }
  });

  it('a una fecha pasada solo cuenta lo que ya se había apartado', async () => {
    const g = await newGoal();
    await c.goals.put(g.id, { amountMinor: 1_000, date: '2026-05-10' });
    await c.goals.put(g.id, { amountMinor: 2_000, date: '2026-06-10' });
    const at = async (asOf: string) => (await c.accounts.list(ws, { asOf })).find((a) => a.id === bank)!.reservedMinor;
    expect([await at('2026-05-09'), await at('2026-05-10'), await at('2026-06-15')]).toEqual([0, 1_000, 3_000]);
  });

  it('la proyección dice el primer día en que habría que tocar lo apartado', async () => {
    await newGoal({ initialMinor: 60_000 });
    await c.transactions.create({ accountId: bank, kind: 'expense', amountMinor: 50_000, date: '2026-06-20', description: 'Alquiler' });
    const f = await c.forecast.get(ws, { days: 30 });
    expect(f).toMatchObject({ availableMinor: 40_000, reservedMinor: 60_000, firstBelowReserved: '2026-06-20', reservedShortfallMinor: 10_000, firstNegative: null });
  });
});
