// 009_fijos.sql contra SQLite real: un libro de esquema 8 pasa igual, una fecha registrada solo vuelve a pedirse con su
// movimiento anulado o si se enlazó a mano, y lo que fue suscripción vuelve a entrar al restaurar.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../core/errors';
import type { SqlDriver, SqlValue } from '../core/ports';
import { migrate } from './migrate';
import { MIGRATIONS } from './migrations';
import { openNodeDriver } from './node/nodeDriver';

const T = '2026-06-15T12:00:00.000Z';
let db: SqlDriver;

type Values = Record<string, SqlValue>;
const add = (table: string, row: Values) =>
  db.run(`INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`, Object.values(row));
async function code(sql: string, params: SqlValue[] = []): Promise<string> {
  try {
    await db.run(sql, params);
  } catch (e) {
    return e instanceof DomainError ? e.code : (e as Error).message;
  }
  return 'ok';
}
const stamps = { created_at: T, updated_at: T };
const reopen = (due: string) => code("UPDATE schedule_occurrences SET status = 'pending', transaction_id = NULL WHERE schedule_id = 'f' AND due_date = ?", [due]);

beforeEach(async () => {
  db = await openNodeDriver();
  await migrate(db, { migrations: MIGRATIONS.slice(0, 8) });
  await add('workspaces', { id: 'w', name: 'w', ...stamps });
  await add('accounts', { id: 'caja', workspace_id: 'w', name: 'Caja', ...stamps });
  await add('schedules', { id: 'f', workspace_id: 'w', kind: 'expense', account_id: 'caja', amount_minor: 100, description: 'Luz', freq: 'month', days: '[10]', start_date: '2026-01-10', ...stamps });
  for (const [n, id] of ['viva', 'anulada', 'enlazada'].entries()) {
    const due = `2026-0${n + 1}-10`;
    await db.run("UPDATE accounts SET next_seq = next_seq + 1 WHERE id = 'caja'");
    await add('transactions', { id, workspace_id: 'w', account_id: 'caja', seq: n + 1, kind: 'expense', direction: 'out', amount_minor: 100, date: due, description: 'Luz', recorded_at: T, updated_at: T });
    await add('schedule_occurrences', { schedule_id: 'f', due_date: due, status: 'posted', transaction_id: id, resolved_at: T });
  }
  await db.run("UPDATE transactions SET status = 'voided', voided_at = ? WHERE id = 'anulada'", [T]);
});
afterEach(() => db.close());

describe('esquema 9', () => {
  it('no toca lo registrado', async () => {
    const rows = () => db.all('SELECT * FROM schedule_occurrences ORDER BY due_date');
    const before = await rows();
    await migrate(db);
    expect(await rows()).toEqual(before);
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('con el movimiento vivo es definitiva; anulado, vuelve a pedirse', async () => {
    await migrate(db);
    expect(await reopen('2026-01-10')).toBe('immutable_column');
    expect(await reopen('2026-02-10')).toBe('ok');
  });

  it('enlazada a mano, vuelve a pedirse y el movimiento se queda', async () => {
    await migrate(db);
    expect(await reopen('2026-03-10')).toBe('immutable_column');
    await add('audit_log', { id: 'a', workspace_id: 'w', at: T, action: 'edit', entity_type: 'schedule', entity_id: 'f', message: 'audit.schedule.link' });
    await add('audit_log_changes', { action_id: 'a', ord: 0, entity_id: 'f', path: 'occurrence:2026-03-10', old_value: null, new_value: '"enlazada"' });
    expect(await reopen('2026-03-10')).toBe('ok');
    expect(await db.get("SELECT status FROM transactions WHERE id = 'enlazada'")).toEqual({ status: 'active' });
  });

  it('registrada nunca pasa a omitida', async () => {
    await migrate(db);
    expect(await code("UPDATE schedule_occurrences SET status = 'skipped', transaction_id = NULL WHERE due_date = '2026-02-10'")).toBe('immutable_column');
  });

  it('solo al restaurar entra como suscripción un fijo que ya no es un gasto', async () => {
    await migrate(db);
    await add('schedules', { id: 'g', workspace_id: 'w', kind: 'income', account_id: 'caja', amount_minor: 100, description: 'Sueldo', freq: 'month', days: '[10]', start_date: '2026-01-10', ...stamps });
    const mark = () => code('INSERT INTO subscriptions (schedule_id, unmarked_at, created_at, updated_at) VALUES (?, ?, ?, ?)', ['g', T, T, T]);
    expect(await mark()).toBe('schedule_invalid');
    await add('settings', { scope_id: '', key: 'sys.maintenance', value: '1', updated_at: T });
    expect(await mark()).toBe('ok');
  });
});
