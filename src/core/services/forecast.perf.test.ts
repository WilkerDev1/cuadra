// «Por venir» con 100.000 movimientos: abrir la pantalla no puede notarse. Presupuesto holgado para máquinas
// cargadas; los tiempos reales se imprimen.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { addDays } from '../dates';
import type { SqlValue } from '../ports';
import { insertSql, recordValues } from '../sql/rows';
import { buildSearchText } from '../text';
import type { Id } from '../types';
import { prng } from './ledger.fixture';
import { seedAccount, seedWorkspace } from './movements.testkit';
import { cpuNow, underLoad } from '../../test/cpu';

const N = 100_000;
const BUDGET_MS = underLoad(400);
let h: TestCuadra;
let ws: Id;
let accounts: Id[];

beforeAll(async () => {
  h = await createTestCuadra(); // 2026-06-15
  ws = await seedWorkspace(h);
  accounts = [];
  for (const name of ['Caja', 'Banco', 'Ahorro', 'Tarjeta']) accounts.push(await seedAccount(h, ws, { name }));
  // Primero lo que pasa por los servicios: la primera acción de un espacio sella todo lo que ya tenga.
  for (let i = 0; i < 40; i += 1) {
    await h.cuadra.schedules.create({
      workspaceId: ws, kind: i % 5 === 0 ? 'income' : 'expense', accountId: accounts[i % 4]!, amountMinor: 10_000 + i, description: `Fijo ${i}`,
      mode: i % 2 === 0 ? 'auto' : 'confirm', rule: { freq: i % 3 === 0 ? 'week' : 'month', startDate: addDays('2026-06-12', i % 20) },
    });
  }
  for (let i = 0; i < 40; i += 1) {
    const debt = (await h.cuadra.debts.create({ workspaceId: ws, side: i % 2 ? 'owe' : 'owed', name: `Deuda ${i}`, dueDate: '2026-07-20', initial: { amountMinor: 500_000 } })).value.id;
    await h.cuadra.debts.addPayment(debt, { accountId: accounts[0]!, amountMinor: 1_000 });
  }
  const rnd = prng(11);
  const int = (n: number) => Math.floor(rnd() * n);
  const rows: SqlValue[][] = [];
  const now = '2026-06-15T12:00:00.000Z';
  const next = new Map((await h.driver.all<{ id: Id; next_seq: number }>('SELECT id, next_seq FROM accounts')).map((r) => [r.id, Number(r.next_seq)]));
  const seq = accounts.map((a) => next.get(a)! - 1);
  while (rows.length < N) {
    const a = int(accounts.length);
    const income = rnd() < 0.55;
    const description = `${income ? 'Venta' : 'Compra'} ${int(2_000)}`;
    rows.push(
      recordValues('transactions', {
        id: h.ids.next(), workspace_id: ws, account_id: accounts[a]!, seq: (seq[a]! += 1), kind: income ? 'income' : 'expense', direction: income ? 'in' : 'out',
        amount_minor: 100 + int(300_000), date: addDays('2023-06-20', int(1_120)), description, notes: '', search_text: buildSearchText(description, ''),
        status: 'active', void_reason: null, voided_at: null, voided_with_batch: 0, batch_id: null, transfer_group_id: null, recorded_at: now, updated_at: now,
      }),
    );
  }
  await h.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [now]);
    await tx.runMany(insertSql('transactions'), rows);
    for (const [i, a] of accounts.entries()) await tx.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [seq[i]! + 1, a]);
    await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });
}, 120_000);
afterAll(() => h?.driver.close());

it(`con ${N} movimientos, 40 fijos y 40 deudas todo responde al momento`, async () => {
  const ms: Record<string, number> = {};
  const time = async <T,>(name: string, fn: () => Promise<T>, runs = 3): Promise<T> => {
    let value!: T;
    const seen: number[] = [];
    for (let i = 0; i < runs; i += 1) {
      const t0 = cpuNow();
      value = await fn();
      seen.push(cpuNow() - t0);
    }
    ms[name] = Number(seen.sort((a, b) => a - b)[Math.floor(runs / 2)]!.toFixed(1));
    return value;
  };
  const { forecast, schedules, debts, queries } = h.cuadra;
  const f = await time('forecast.get (90 días)', () => forecast.get(ws, { days: 90 }));
  await time('forecast.get (una cuenta)', () => forecast.get(ws, { days: 90, accountIds: [accounts[1]!] }));
  await time('forecast.monthly', () => forecast.monthly(ws));
  await time('schedules.agenda (un mes)', () => schedules.agenda(ws, { from: '2026-06-01', to: '2026-06-30' }));
  await time('schedules.list', () => schedules.list(ws));
  await time('schedules.suggest', () => schedules.suggest(ws));
  await time('debts.list', () => debts.list(ws));
  const run = await time('schedules.runDue (registra)', () => schedules.runDue(ws), 1);
  expect(run.posted.length).toBeGreaterThan(0);
  await time('schedules.runDue (nada nuevo)', () => schedules.runDue(ws));
  console.table(ms);
  expect(f.startMinor).toBe((await queries.balances(ws, { asOf: '2026-06-15' })).totalMinor - run.posted.reduce((s, p) => s + (p.transaction.direction === 'in' ? 1 : -1) * p.transaction.amountMinor, 0));
  for (const [name, value] of Object.entries(ms)) {
    // Cada fijo registrado es su propio guardado (con saldo, historial y sello): se mide por movimiento.
    expect(name.includes('registra') ? value / run.posted.length : value, name).toBeLessThan(BUDGET_MS);
  }
}, 60_000);
