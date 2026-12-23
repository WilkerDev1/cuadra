// 006_vida_diaria.sql contra SQLite real: un libro de esquema 5 pasa sin perder nada y cada garantía nueva se prueba
// haciendo justo lo que prohíbe.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../core/errors';
import type { SqlDriver, SqlValue } from '../core/ports';
import { migrate } from './migrate';
import { MIGRATIONS } from './migrations';
import { openNodeDriver } from './node/nodeDriver';

const T = '2026-06-15T12:00:00.000Z';
let db: SqlDriver;

type Values = Record<string, SqlValue>;
async function code(sql: string, params: SqlValue[] = []): Promise<string> {
  try {
    await db.run(sql, params);
  } catch (e) {
    return e instanceof DomainError ? e.code : (e as Error).message;
  }
  return 'ok';
}
const insert = (table: string, row: Values): [string, SqlValue[]] => [
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
  Object.values(row),
];
const add = (table: string, row: Values) => db.run(...insert(table, row));
const tryAdd = (table: string, row: Values) => code(...insert(table, row));
const stamps = { created_at: T, updated_at: T };
const schedule = (id: string, extra: Values = {}): Values => ({
  id, workspace_id: 'w1', kind: 'expense', account_id: 'w1-caja', amount_minor: 100, description: 'Netflix', freq: 'month', days: '[10]', start_date: '2026-01-10', ...stamps, ...extra,
});
const san = (id: string, extra: Values = {}): Values => ({
  id, workspace_id: 'w1', account_id: 'w1-san', name: 'San de Ana', quota_minor: 200000, numbers: 10, mine: '[4]', freq: 'month', days: '[15,31]', start_date: '2026-03-15', ...stamps, ...extra,
});

let before: Values[];
beforeEach(async () => {
  db = await openNodeDriver();
  await migrate(db, { migrations: MIGRATIONS.slice(0, 5) });
  for (const w of ['w1', 'w2']) {
    await add('workspaces', { id: w, name: w, ...stamps });
    await add('accounts', { id: `${w}-caja`, workspace_id: w, name: 'Caja', ...stamps });
    await add('accounts', { id: `${w}-visa`, workspace_id: w, name: 'Visa', type: 'card', ...stamps });
    await add('fields', { id: `${w}-f`, workspace_id: w, key: 'contacto', label: 'Contacto', type: 'list', role: 'contact', ...stamps });
    await add('field_options', { id: `${w}-ana`, field_id: `${w}-f`, label: 'Ana', ...stamps });
  }
  await add('schedules', schedule('f1'));
  before = await db.all('SELECT * FROM accounts ORDER BY id');
  await migrate(db);
  await add('accounts', { id: 'w1-san', workspace_id: 'w1', name: 'San de Ana', type: 'other', held_for: 'san', ...stamps });
});
afterEach(async () => {
  await db.close();
});

describe('esquema 6', () => {
  it('conserva las cuentas: ninguna de las que había guarda un san', async () => {
    const now = await db.all("SELECT * FROM accounts WHERE id <> 'w1-san' ORDER BY id");
    expect(now).toEqual(before.map((r) => ({ ...r, held_for: null })));
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('una suscripción marca un fijo de salida, una vez', async () => {
    await add('schedules', schedule('f2', { kind: 'income' }));
    expect(await tryAdd('subscriptions', { schedule_id: 'f2', ...stamps })).toBe('schedule_invalid');
    expect(await tryAdd('subscriptions', { schedule_id: 'f1', trial_ends_on: 'pronto', ...stamps })).toMatch(/CHECK/);
    expect(await tryAdd('subscriptions', { schedule_id: 'f1', trial_ends_on: '2026-07-01', ...stamps })).toBe('ok');
    expect(await tryAdd('subscriptions', { schedule_id: 'f1', ...stamps })).toMatch(/UNIQUE/);
    expect(await code("UPDATE subscriptions SET cancelled_on = '2026-07-02'")).toBe('ok');
    expect(await code("UPDATE subscriptions SET created_at = 'x'")).toBe('immutable_column');
    expect(await code('DELETE FROM subscriptions')).toBe('delete_forbidden');
  });

  it('corte y límite van juntos y son días que existen', async () => {
    expect(await tryAdd('card_terms', { account_id: 'w1-visa', closing_day: 20, ...stamps })).toMatch(/CHECK/);
    expect(await tryAdd('card_terms', { account_id: 'w1-visa', closing_day: 32, due_day: 5, ...stamps })).toMatch(/CHECK/);
    expect(await tryAdd('card_terms', { account_id: 'w1-visa', closing_day: 20, due_day: 14, ...stamps })).toBe('ok');
    expect(await code('UPDATE card_terms SET closing_day = NULL, due_day = NULL')).toBe('ok');
    expect(await code('DELETE FROM card_terms')).toBe('delete_forbidden');
  });

  it('el san usa una cuenta hecha para él, del mismo espacio, y ninguna otra lo es', async () => {
    expect(await tryAdd('sans', san('s1', { account_id: 'w1-caja' }))).toBe('workspace_mismatch');
    expect(await tryAdd('sans', san('s1', { workspace_id: 'w2' }))).toBe('workspace_mismatch');
    expect(await tryAdd('sans', san('s1', { holder_option_id: 'w2-ana' }))).toBe('workspace_mismatch');
    expect(await tryAdd('sans', san('s1', { account_id: null }))).toMatch(/CHECK/);
    expect(await tryAdd('sans', san('s1', { holder_option_id: 'w1-ana' }))).toBe('ok');
    expect(await tryAdd('sans', san('s2'))).toMatch(/UNIQUE/);
    expect(await tryAdd('sans', san('s2', { account_id: null, organizer: 1, mine: '[]' }))).toBe('ok');
    expect(await code("UPDATE accounts SET held_for = 'san' WHERE id = 'w1-caja'")).toBe('immutable_column');
    expect(await code("UPDATE accounts SET held_for = NULL WHERE id = 'w1-san'")).toBe('immutable_column');
  });

  it('el trato no cambia; el nombre, quién lo lleva y cerrarlo, sí', async () => {
    await add('sans', san('s1'));
    for (const set of ['quota_minor = 1', 'numbers = 12', "mine = '[5]'", "start_date = '2026-04-01'", 'prior_rounds = 2', "freq = 'week'"]) {
      expect(await code(`UPDATE sans SET ${set}`), set).toBe('immutable_column');
    }
    expect(await code("UPDATE sans SET name = 'El san del trabajo', holder_option_id = 'w1-ana', closed_at = ?", [T])).toBe('ok');
    expect(await code("UPDATE sans SET holder_option_id = 'w2-ana'")).toBe('workspace_mismatch');
  });

  it('números y rondas dentro del san; desmarcar no borra', async () => {
    await add('sans', san('s1'));
    expect(await tryAdd('san_members', { san_id: 's1', number: 11, name: 'Luis', updated_at: T })).toBe('san_invalid');
    expect(await tryAdd('san_members', { san_id: 's1', number: 2, name: 'Luis', updated_at: T })).toBe('ok');
    expect(await tryAdd('san_payments', { san_id: 's1', round: 11, number: 2, paid_on: '2026-03-15', updated_at: T })).toBe('san_invalid');
    expect(await tryAdd('san_payments', { san_id: 's1', round: 1, number: 2, paid_on: '2026-03-15', updated_at: T })).toBe('ok');
    expect(await code('UPDATE san_payments SET paid_on = NULL')).toBe('ok');
    for (const table of ['san_payments', 'san_members', 'sans']) expect(await code(`DELETE FROM ${table}`), table).toBe('delete_forbidden');
    await add('settings', { scope_id: '', key: 'sys.maintenance', value: 'true', updated_at: T });
    for (const table of ['san_payments', 'san_members', 'sans']) expect(await code(`DELETE FROM ${table}`), table).toBe('ok');
  });
});
