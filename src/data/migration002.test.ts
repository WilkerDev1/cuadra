// 002_porvenir_y_control.sql contra SQLite real: un libro de la 0.1 con datos pasa a la 0.2 sin perder nada, y
// cada garantía nueva del esquema se prueba haciendo justo lo que prohíbe.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../core/errors';
import type { SqlDriver, SqlExecutor, SqlValue } from '../core/ports';
import { migrate } from './migrate';
import { MIGRATIONS } from './migrations';
import { openNodeDriver } from './node/nodeDriver';

const T = '2026-06-15T12:00:00.000Z';
let db: SqlDriver;

const SEED_V1: Array<[string, SqlValue[]]> = [
  ['INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['w1', 'Colmado', T, T]],
  ['INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['w2', 'Casa', T, T]],
  ['INSERT INTO accounts (id, workspace_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', ['a1', 'w1', 'Caja', T, T]],
  ['INSERT INTO accounts (id, workspace_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', ['a2', 'w1', 'Banco', T, T]],
  ['INSERT INTO accounts (id, workspace_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', ['b1', 'w2', 'Cartera', T, T]],
  ["INSERT INTO fields (id, workspace_id, key, label, type, created_at, updated_at) VALUES (?, ?, ?, ?, 'list', ?, ?)", ['f1', 'w1', 'categoria', 'Categoría', T, T]],
  ["INSERT INTO fields (id, workspace_id, key, label, type, created_at, updated_at) VALUES (?, ?, ?, ?, 'text', ?, ?)", ['f2', 'w1', 'nota', 'Nota', T, T]],
  ['INSERT INTO field_options (id, field_id, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', ['o1', 'f1', 'Luz', T, T]],
];

async function addTx(ex: SqlExecutor, id: string, date: string, opts: { account?: string; ws?: string } = {}): Promise<void> {
  const account = opts.account ?? 'a1';
  const row = await ex.get<{ seq: number }>('UPDATE accounts SET next_seq = next_seq + 1 WHERE id = ? RETURNING next_seq - 1 AS seq', [account]);
  await ex.run(
    `INSERT INTO transactions (id, workspace_id, account_id, seq, kind, direction, amount_minor, date, description, recorded_at, updated_at)
     VALUES (?, ?, ?, ?, 'expense', 'out', 1500, ?, 'Luz', ?, ?)`,
    [id, opts.ws ?? 'w1', account, row!.seq, date, T, T],
  );
}

async function addAudit(ex: SqlExecutor, id: string, action = 'create', entity = 'transaction'): Promise<void> {
  await ex.run('INSERT INTO audit_log (id, workspace_id, at, action, entity_type, entity_id, message) VALUES (?, ?, ?, ?, ?, ?, ?)', [
    id, 'w1', T, action, entity, 't1', 'audit.tx.create',
  ]);
}

async function codeOf(promise: Promise<unknown>): Promise<string> {
  try {
    await promise;
  } catch (e) {
    return e instanceof DomainError ? e.code : (e as Error).message;
  }
  return 'ok';
}
const code = (sql: string, params: SqlValue[] = []) => codeOf(db.run(sql, params));

const close = (id: string, through: string, ws = 'w1') =>
  db.run('INSERT INTO period_closings (id, workspace_id, through_date, snapshot, closed_at) VALUES (?, ?, ?, ?, ?)', [id, ws, through, '{}', T]);
const maintenance = (on: boolean) =>
  on
    ? db.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [T])
    : db.run("DELETE FROM settings WHERE key = 'sys.maintenance'");

beforeEach(async () => {
  db = await openNodeDriver();
  await migrate(db, { migrations: MIGRATIONS.slice(0, 1) });
  for (const [sql, params] of SEED_V1) await db.run(sql, params);
  await db.transaction(async (tx) => {
    await addTx(tx, 't1', '2026-01-10');
    await tx.run("INSERT INTO transaction_field_values (transaction_id, field_id, value_option_id) VALUES ('t1', 'f1', 'o1')");
    await addAudit(tx, 'h1');
    await addAudit(tx, 'h2', 'edit');
    await tx.run("INSERT INTO audit_log_changes (action_id, ord, entity_id, path, old_value, new_value) VALUES ('h2', 0, 't1', 'amount_minor', '1400', '1500')");
  });
});
afterEach(async () => {
  await db.close();
});

describe('de la 0.1 a la 0.2', () => {
  it('conserva historial y movimientos, y deja las claves foráneas y los triggers en su sitio', async () => {
    const before = {
      log: await db.all('SELECT * FROM audit_log ORDER BY id'),
      changes: await db.all('SELECT * FROM audit_log_changes ORDER BY action_id, ord'),
      tx: await db.all('SELECT * FROM transactions ORDER BY id'),
    };
    await migrate(db);
    expect({
      log: await db.all('SELECT * FROM audit_log ORDER BY id'),
      changes: await db.all('SELECT * FROM audit_log_changes ORDER BY action_id, ord'),
      tx: await db.all('SELECT * FROM transactions ORDER BY id'),
    }).toEqual(before);

    expect(await db.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(await db.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' });
    // Las líneas siguen colgando de audit_log (no de la tabla provisional) y no quedan restos.
    expect(await db.get("SELECT \"table\" AS t FROM pragma_foreign_key_list('audit_log_changes')")).toEqual({ t: 'audit_log' });
    expect(await db.all("SELECT name FROM sqlite_master WHERE name LIKE '%\\_v2' ESCAPE '\\'")).toEqual([]);
    expect(await code("INSERT INTO audit_log_changes (action_id, ord, path) VALUES ('nadie', 0, 'x')")).toMatch(/FOREIGN KEY/);
    expect(await code("UPDATE audit_log SET message = 'x' WHERE id = 'h1'")).toBe('audit_append_only');
    expect(await code("DELETE FROM audit_log_changes WHERE action_id = 'h2'")).toBe('audit_append_only');
    expect(await code("DELETE FROM audit_log WHERE id = 'h1'")).toBe('audit_append_only');
    const indexes = (await db.all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'audit%'")).map((r) => r.name).sort();
    expect(indexes).toEqual(['audit_account', 'audit_action', 'audit_changes_entity', 'audit_entity', 'audit_review_once', 'audit_seals_action', 'audit_ws_at']);
  });

  it('el historial admite acciones nuevas con forma de clave y rechaza texto libre', async () => {
    await migrate(db);
    expect(await codeOf(addAudit(db, 'h3', 'close', 'closing'))).toBe('ok');
    expect(await codeOf(addAudit(db, 'h4', 'Cierre de mes'))).toMatch(/CHECK/);
    expect(await codeOf(addAudit(db, 'h5', 'close', 'DROP'))).toMatch(/CHECK/);
  });
});

describe('garantías nuevas del esquema', () => {
  beforeEach(async () => {
    await migrate(db);
  });

  it('un periodo cerrado no admite altas, cambios, valores ni anulaciones; el día siguiente, sí', async () => {
    await db.transaction((tx) => addTx(tx, 't2', '2026-02-01'));
    await close('c1', '2026-01-31');
    expect(await codeOf(db.transaction((tx) => addTx(tx, 'x1', '2026-01-31')))).toBe('period_closed');
    expect(await codeOf(db.transaction((tx) => addTx(tx, 't3', '2026-02-02')))).toBe('ok');
    expect(await code("UPDATE transactions SET amount_minor = 1 WHERE id = 't1'")).toBe('period_closed');
    expect(await code("UPDATE transactions SET status = 'voided', voided_at = ? WHERE id = 't1'", [T])).toBe('period_closed');
    expect(await code("UPDATE transactions SET date = '2026-01-15' WHERE id = 't2'")).toBe('period_closed'); // colarlo dentro
    expect(await code("UPDATE transactions SET date = '2026-02-15' WHERE id = 't1'")).toBe('period_closed'); // sacarlo fuera
    expect(await code("DELETE FROM transaction_field_values WHERE transaction_id = 't1'")).toBe('period_closed');
    expect(await code("INSERT INTO transaction_field_values (transaction_id, field_id, value_text) VALUES ('t1', 'f2', 'x')")).toBe('period_closed');
    expect(await code("UPDATE transactions SET amount_minor = 1 WHERE id = 't2'")).toBe('ok');
    // El otro espacio no se entera.
    expect(await codeOf(db.transaction((tx) => addTx(tx, 'y1', '2026-01-05', { account: 'b1', ws: 'w2' })))).toBe('ok');
  });

  it('reabrir exige motivo, solo se hace una vez y devuelve el periodo', async () => {
    await close('c1', '2026-01-31');
    expect(await code("UPDATE period_closings SET reopened_at = ? WHERE id = 'c1'", [T])).toMatch(/CHECK/);
    expect(await code("UPDATE period_closings SET reopened_at = ?, reopen_reason = '  ' WHERE id = 'c1'", [T])).toMatch(/CHECK/);
    expect(await code("UPDATE period_closings SET through_date = '2025-12-31' WHERE id = 'c1'")).toBe('immutable_column');
    expect(await code("UPDATE period_closings SET reopened_at = ?, reopen_reason = 'faltó una factura' WHERE id = 'c1'", [T])).toBe('ok');
    expect(await code("UPDATE period_closings SET reopened_at = NULL, reopen_reason = NULL WHERE id = 'c1'")).toBe('immutable_column');
    expect(await code("UPDATE transactions SET amount_minor = 1 WHERE id = 't1'")).toBe('ok');
  });

  const schedule = (over: Record<string, SqlValue> = {}) => {
    const row: Record<string, SqlValue> = {
      id: 's1', workspace_id: 'w1', kind: 'expense', account_id: 'a1', amount_minor: 150000, description: 'Alquiler',
      freq: 'month', days: '[1]', start_date: '2026-01-01', mode: 'auto', created_at: T, updated_at: T, ...over,
    };
    const cols = Object.keys(row);
    return code(`INSERT INTO schedules (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`, Object.values(row));
  };

  it('fijos: coherencia del espacio, de la transferencia y del monto estimado', async () => {
    expect(await schedule()).toBe('ok');
    expect(await schedule({ id: 's2', account_id: 'b1' })).toBe('workspace_mismatch');
    expect(await schedule({ id: 's3', kind: 'transfer', to_account_id: 'b1' })).toBe('workspace_mismatch');
    expect(await schedule({ id: 's4', kind: 'transfer' })).toMatch(/CHECK/);
    expect(await schedule({ id: 's5', kind: 'transfer', to_account_id: 'a1' })).toMatch(/CHECK/);
    expect(await schedule({ id: 's6', kind: 'transfer', to_account_id: 'a2' })).toBe('ok');
    expect(await schedule({ id: 's7', amount_is_estimate: 1 })).toMatch(/CHECK/); // estimado y automático no van juntos
    expect(await schedule({ id: 's8', end_date: '2025-12-31' })).toMatch(/CHECK/);
    expect(await code("UPDATE schedules SET account_id = 'b1' WHERE id = 's1'")).toBe('workspace_mismatch');
    expect(await code("DELETE FROM schedules WHERE id = 's1'")).toBe('delete_forbidden');
  });

  it('una fecha de un fijo se registra una sola vez, y registrada es definitiva', async () => {
    await schedule();
    const post = (due: string, tx: string) =>
      code("INSERT INTO schedule_occurrences (schedule_id, due_date, status, transaction_id, resolved_at) VALUES ('s1', ?, 'posted', ?, ?)", [due, tx, T]);
    await db.transaction((tx) => addTx(tx, 't2', '2026-02-01'));
    expect(await post('2026-01-01', 't1')).toBe('ok');
    expect(await post('2026-01-01', 't2')).toMatch(/UNIQUE|PRIMARY/);
    expect(await post('2026-02-01', 't1')).toMatch(/UNIQUE/); // un movimiento no cubre dos fechas
    expect(await code("UPDATE schedule_occurrences SET status = 'pending', transaction_id = NULL")).toBe('immutable_column');
    await code("INSERT INTO schedule_occurrences (schedule_id, due_date, status, resolved_at) VALUES ('s1', '2026-02-01', 'skipped', ?)", [T]);
    expect(await code("UPDATE schedule_occurrences SET status = 'posted', transaction_id = 't2' WHERE due_date = '2026-02-01'")).toBe('ok');
  });

  it('deudas: una línea no se reescribe y un movimiento no paga dos deudas a la vez', async () => {
    const debt = (id: string) => code("INSERT INTO debts (id, workspace_id, side, name, created_at, updated_at) VALUES (?, 'w1', 'owe', 'Cooperativa', ?, ?)", [id, T, T]);
    const entry = (id: string, debtId: string, amount: number | null, tx: string | null) =>
      code("INSERT INTO debt_entries (id, debt_id, kind, amount_minor, date, transaction_id, created_at) VALUES (?, ?, 'payment', ?, '2026-01-10', ?, ?)", [id, debtId, amount, tx, T]);
    await debt('d1');
    await debt('d2');
    expect(await entry('e0', 'd1', null, null)).toMatch(/CHECK/);
    expect(await entry('e1', 'd1', null, 't1')).toBe('ok');
    expect(await entry('e2', 'd2', 500, 't1')).toMatch(/UNIQUE/);
    expect(await code("UPDATE debt_entries SET amount_minor = 1 WHERE id = 'e1'")).toBe('immutable_column');
    expect(await code("UPDATE debt_entries SET voided_at = ? WHERE id = 'e1'", [T])).toBe('ok');
    expect(await entry('e3', 'd2', 500, 't1')).toBe('ok');
  });

  it('todo cambio en un movimiento queda por sellar, también con upsert, y en mantenimiento no', async () => {
    const pending = async () => (await db.all<{ id: string }>('SELECT transaction_id AS id FROM sys_unsealed ORDER BY 1')).map((r) => r.id);
    expect(await pending()).toEqual([]);
    await db.run("UPDATE transactions SET notes = 'x' WHERE id = 't1'");
    const upsert = `INSERT INTO transaction_field_values (transaction_id, field_id, value_text) VALUES ('t1', 'f2', ?)
      ON CONFLICT (transaction_id, field_id) DO UPDATE SET value_text = excluded.value_text`;
    await db.run(upsert, ['uno']);
    await db.run(upsert, ['dos']);
    await db.transaction((tx) => addTx(tx, 't2', '2026-02-01'));
    expect(await pending()).toEqual(['t1', 't2']);
    await db.run('DELETE FROM sys_unsealed');
    await maintenance(true);
    await db.run("UPDATE transactions SET notes = 'y' WHERE id = 't1'");
    await maintenance(false);
    expect(await pending()).toEqual([]);
  });

  it('lo pendiente de sellar recuerda cómo estaba el movimiento antes del primer cambio', async () => {
    type Image = { t: { amount_minor: number; notes: string }; v: Array<{ field_id: string; value_text: string | null; value_number: string | null }> };
    const before = async (id: string) => {
      const row = await db.get<{ before: string | null }>('SELECT before FROM sys_unsealed WHERE transaction_id = ?', [id]);
      return row!.before === null ? null : (JSON.parse(row!.before) as Image);
    };
    await db.run("UPDATE transactions SET amount_minor = 900 WHERE id = 't1'");
    await db.run("UPDATE transactions SET notes = 'después' WHERE id = 't1'");
    await db.run("DELETE FROM transaction_field_values WHERE transaction_id = 't1'");
    const image = (await before('t1'))!;
    expect(image.t).toMatchObject({ amount_minor: 1500, notes: '' });
    expect(image.v.map((v) => v.field_id)).toEqual(['f1']);

    await db.run('DELETE FROM sys_unsealed');
    await db.run("DELETE FROM transaction_field_values WHERE transaction_id = 't1' AND field_id = 'f1'");
    await db.run("INSERT INTO transaction_field_values (transaction_id, field_id, value_text) VALUES ('t1', 'f2', 'uno')");
    await db.run('DELETE FROM sys_unsealed');
    await db.run("UPDATE transaction_field_values SET value_text = 'dos' WHERE transaction_id = 't1' AND field_id = 'f2'");
    expect((await before('t1'))!.v).toMatchObject([{ field_id: 'f2', value_text: 'uno' }]);

    await db.transaction((tx) => addTx(tx, 't2', '2026-02-01'));
    await db.run("UPDATE transactions SET notes = 'x' WHERE id = 't2'");
    expect(await before('t2')).toBeNull(); // nuevo en esta misma transacción: no hay un antes
  });

  it('la imagen de un movimiento conserva todas las cifras de un número', async () => {
    await db.run("INSERT INTO fields (id, workspace_id, key, label, type, created_at, updated_at) VALUES ('f3', 'w1', 'km', 'Km', 'number', ?, ?)", [T, T]);
    const value = 0.1 + 0.2;
    await db.run("INSERT INTO transaction_field_values (transaction_id, field_id, value_number) VALUES ('t1', 'f3', ?)", [value]);
    const row = await db.get<{ image: string }>("SELECT image FROM sys_movement_image WHERE transaction_id = 't1'");
    const { v } = JSON.parse(row!.image) as { v: Array<{ field_id: string; value_number: string | null }> };
    expect(Number(v.find((x) => x.field_id === 'f3')!.value_number)).toBe(value);
  });

  it('cadena, sellos, arqueos y códigos solo crecen', async () => {
    const hash = 'a'.repeat(64);
    await db.run("INSERT INTO audit_chain (action_id, scope, pos, prev_hash, hash) VALUES ('h1', 'w1', 1, '', ?)", [hash]);
    await db.run("INSERT INTO audit_seals (transaction_id, action_id, hash) VALUES ('t1', 'h1', ?)", ['b'.repeat(32)]);
    await db.run("INSERT INTO cash_counts (id, workspace_id, account_id, date, expected_minor, counted_minor, created_at) VALUES ('k1', 'w1', 'a1', '2026-01-10', 100, 90, ?)", [T]);
    await db.run("INSERT INTO verification_codes (id, workspace_id, code, kind, title, content, chain_pos, chain_hash, created_at) VALUES ('v1', 'w1', '7K2M9QXC4DPA', 'report', 'Enero', '{}', 1, ?, ?)", [hash, T]);
    expect(await code("INSERT INTO audit_chain (action_id, scope, pos, prev_hash, hash) VALUES ('h2', 'w1', 1, '', ?)", [hash])).toMatch(/UNIQUE/);
    for (const sql of [
      "UPDATE audit_chain SET hash = '" + 'c'.repeat(64) + "'",
      "UPDATE audit_seals SET hash = '" + 'c'.repeat(32) + "'",
      'UPDATE cash_counts SET counted_minor = 100',
      "UPDATE verification_codes SET content = '[]'",
      'DELETE FROM audit_chain',
      'DELETE FROM audit_seals',
    ]) {
      expect(await code(sql)).toBe('audit_append_only');
    }
    expect(await code('DELETE FROM cash_counts')).toBe('delete_forbidden');
    expect(await code('DELETE FROM verification_codes')).toBe('delete_forbidden');
  });
});
