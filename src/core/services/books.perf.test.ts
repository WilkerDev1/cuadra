// Los libros con 100.000 movimientos. Presupuesto muy holgado: solo avisa de una regresión grande en una máquina cargada;
// los tiempos reales se imprimen (docs/RENDIMIENTO.md). Los planes, sin cronómetro, están en queryPlans.test.ts.
import { afterAll, beforeAll, expect, it } from 'vitest';
import { booksKit, type BooksKit } from '../../test/booksKit';
import { prng } from '../../test/prng';
import { addDays } from '../dates';
import type { SqlValue } from '../ports';
import { insertSql, recordValues } from '../sql/rows';
import { buildSearchText } from '../text';
import type { Id } from '../types';
import { cpuNow } from '../../test/cpu';

const N = 100_000;
const SCREEN_MS = 2_000;
let k: BooksKit;

beforeAll(async () => {
  k = await booksKit(); // 2026-06-15
  const { debts, books } = k.cuadra;
  const accounts = Object.values(k.acc);
  const rng = prng(11);
  // Primero lo que pasa por los servicios: la primera acción de un espacio sella todo lo que ya tenga.
  for (let i = 0; i < 200; i += 1) {
    const id = (await debts.create({ workspaceId: k.ws, side: i % 2 === 0 ? 'owed' : 'owe', name: `Deuda ${i}`, initial: { amountMinor: 50_000, date: '2025-12-01', categoryOptionId: k.cat[i % 2 === 0 ? 'ventas' : 'mercancia']! } })).value.id;
    await debts.addPayment(id, { accountId: accounts[0]!, amountMinor: 20_000, principalMinor: 18_000, date: '2026-02-01' });
    if (i % 20 === 0) await debts.settle(id, 'forgiven');
  }
  const { accounts: chart } = await books.catalog(k.ws);
  const by = (key: string) => chart.find((a) => a.systemKey === key)!.id;
  for (let i = 0; i < 40; i += 1) {
    await books.adjust({ workspaceId: k.ws, date: addDays('2025-01-31', i * 12), memo: 'Depreciación', lines: [{ ledgerAccountId: by('depreciation'), debitMinor: 1_000 }, { ledgerAccountId: by('accumulated_depreciation'), creditMinor: 1_000 }] });
  }

  const vat = k.ids.next();
  const now = '2026-06-15T12:00:00.000Z';
  const next = new Map((await k.driver.all<{ id: Id; next_seq: number }>('SELECT id, next_seq FROM accounts')).map((r) => [r.id, Number(r.next_seq)]));
  const seq = accounts.map((a) => next.get(a)! - 1);
  const [ins, outs] = [['ventas', 'servicios', 'otros_ingresos'], ['mercancia', 'alquiler', 'suministros', 'agua', 'publicidad']].map((keys) => keys.map((x) => k.cat[x]!)) as [Id[], Id[]];
  const rows: SqlValue[][] = [];
  const values: SqlValue[][] = [];
  const taxes: SqlValue[][] = [];
  const valueSql = insertSql('transaction_field_values');
  const push = (a: number, kind: 'income' | 'expense' | 'transfer', direction: 'in' | 'out', amount: number, date: string, group: Id | null): Id => {
    const id = k.ids.next();
    const description = `Movimiento ${rng.int(0, 2_000)}`;
    rows.push(recordValues('transactions', {
      id, workspace_id: k.ws, account_id: accounts[a]!, seq: (seq[a]! += 1), kind, direction, amount_minor: amount, date, description, notes: '', search_text: buildSearchText(description, ''),
      status: 'active', void_reason: null, voided_at: null, voided_with_batch: 0, batch_id: null, transfer_group_id: group, recorded_at: now, updated_at: now,
    }));
    return id;
  };
  while (rows.length < N) {
    const a = rng.int(0, accounts.length - 1);
    const amount = rng.int(100, 300_000);
    const date = addDays('2023-06-20', rng.int(0, 1_090)); // tres años
    if (rng.chance(0.06)) {
      const group = k.ids.next();
      push(a, 'transfer', 'out', amount, date, group);
      push((a + 1) % accounts.length, 'transfer', 'in', amount, date, group);
      continue;
    }
    const income = rng.chance(0.55);
    const id = push(a, income ? 'income' : 'expense', income ? 'in' : 'out', amount, date, null);
    if (rng.chance(0.95)) values.push(recordValues('transaction_field_values', { transaction_id: id, field_id: k.categoryField, value_option_id: rng.pick(income ? ins : outs), value_text: null, value_number: null, value_date: null, value_bool: null }));
    if (rng.chance(0.4)) taxes.push([id, vat, amount, Math.floor((amount * 18) / 118)]);
  }
  await k.driver.transaction(async (tx) => {
    await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [now]);
    await tx.run(insertSql('taxes'), recordValues('taxes', { id: vat, workspace_id: k.ws, key: 'itbis', name: 'ITBIS', kind: 'vat', rate_bp: 1800, applies_to: 'both', sort_order: 0, deactivated_at: null, created_at: now, updated_at: now, valid_from: null, valid_to: null }));
    await tx.runMany(insertSql('transactions'), rows);
    await tx.runMany(valueSql, values);
    await tx.runMany('INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor) VALUES (?, ?, ?, ?)', taxes);
    for (const [i, a] of accounts.entries()) await tx.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [seq[i]! + 1, a]);
    await tx.run("DELETE FROM settings WHERE scope_id = '' AND key = 'sys.maintenance'");
  });
}, 120_000);
afterAll(() => k?.driver.close());

it(`con ${N} movimientos en tres años, los libros se abren al momento`, async () => {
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
  const { books } = k.cuadra;
  const trial = await time('balanza (el año)', () => books.trialBalance(k.ws));
  const all = await time('balanza (todo)', () => books.trialBalance(k.ws, { from: null }));
  await time('resultados (el año)', () => books.incomeStatement(k.ws));
  await time('resultados (el mes)', () => books.incomeStatement(k.ws, { from: '2026-06-01' }));
  await time('resultados (con el año pasado)', () => books.incomeStatement(k.ws, { compare: 'last_year' }));
  const sheet = await time('balance general', () => books.balanceSheet(k.ws));
  await time('balance general (con el año pasado)', () => books.balanceSheet(k.ws, { compareTo: 'last_year' }));
  const flow = await time('flujo de efectivo (el año)', () => books.cashFlow(k.ws));
  await time('comprobador', () => books.check(k.ws));
  const first = await time('diario (primera página)', () => books.journal(k.ws, { from: null }));
  await time('diario (página siguiente)', () => books.journal(k.ws, { from: null, cursor: first.nextCursor! }));
  const sales = trial.rows.find((r) => r.name === 'Ventas')!;
  await time('mayor de Ventas (el año)', () => books.ledger(k.ws, { accountIds: [sales.accountId] }));
  await time('mayor de Caja (todo)', () => books.ledger(k.ws, { accountIds: [all.rows[0]!.accountId], from: null }));
  await time('catálogo y enlaces', () => books.links(k.ws));
  const screens = { ...ms };
  const pack = await time('paquete para exportar (el año)', () => books.pack(k.ws), 1);
  console.table(ms);

  expect(all.balanced && trial.balanced && sheet.balanced).toBe(true);
  const { byAccount } = await k.cuadra.queries.balances(k.ws, { asOf: '2026-06-15' });
  expect(flow.closing.minor).toBe(byAccount[k.acc['caja']!]! + byAccount[k.acc['banco']!]!);
  expect(pack.journal.entries.reduce((s, e) => s + e.totalMinor, 0)).toBe(trial.totals.debitMinor);
  for (const [name, value] of Object.entries(screens)) expect(value, name).toBeLessThan(SCREEN_MS);
}, 60_000);
