// 004_contabilidad.sql contra SQLite real: un libro de la 0.2 temprana pasa sin perder nada y cada garantía nueva
// se prueba haciendo justo lo que prohíbe.
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { DomainError } from '../core/errors';
import type { SqlDriver, SqlValue } from '../core/ports';
import { migrate } from './migrate';
import { MIGRATIONS } from './migrations';
import { openNodeDriver } from './node/nodeDriver';

const T = '2026-06-15T12:00:00.000Z';
let db: SqlDriver;

const run = (sql: string, params: SqlValue[] = []) => db.run(sql, params);
async function code(sql: string, params: SqlValue[] = []): Promise<string> {
  try {
    await db.run(sql, params);
  } catch (e) {
    return e instanceof DomainError ? e.code : (e as Error).message;
  }
  return 'ok';
}
const insert = (table: string, row: Record<string, SqlValue>): [string, SqlValue[]] => [
  `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
  Object.values(row),
];
const add = (table: string, row: Record<string, SqlValue>) => run(...insert(table, row));
const tryAdd = (table: string, row: Record<string, SqlValue>) => code(...insert(table, row));

const stamps = { created_at: T, updated_at: T };
async function addTx(id: string, account: string, ws: string, date = '2026-03-10', amount = 1180): Promise<void> {
  const row = await db.get<{ seq: number }>('UPDATE accounts SET next_seq = next_seq + 1 WHERE id = ? RETURNING next_seq - 1 AS seq', [account]);
  await add('transactions', {
    id, workspace_id: ws, account_id: account, seq: row!.seq, kind: 'expense', direction: 'out', amount_minor: amount, date,
    description: 'Compra', recorded_at: T, updated_at: T,
  });
}
const invoice = (id: string, extra: Record<string, SqlValue> = {}) => ({
  id, workspace_id: 'w1', kind: 'invoice', contact_option_id: 'c1', issue_date: '2026-03-10', subtotal_minor: 1000, tax_minor: 180, total_minor: 1180,
  ...stamps, ...extra,
});
const closeMarch = () =>
  add('period_closings', { id: 'z1', workspace_id: 'w1', through_date: '2026-03-31', snapshot: '{}', closed_at: T });
const maintenance = () => add('settings', { scope_id: '', key: 'sys.maintenance', value: 'true', updated_at: T });

beforeEach(async () => {
  db = await openNodeDriver();
  await migrate(db, { migrations: MIGRATIONS.slice(0, 3) });
  for (const w of ['w1', 'w2']) {
    await add('workspaces', { id: w, name: w, ...stamps });
    await add('accounts', { id: `${w}-caja`, workspace_id: w, name: 'Caja', ...stamps });
    await add('accounts', { id: `${w}-banco`, workspace_id: w, name: 'Banco', ...stamps });
  }
  await add('fields', { id: 'fc', workspace_id: 'w1', key: 'contacto', label: 'Contacto', type: 'list', role: 'contact', ...stamps });
  await add('fields', { id: 'fk', workspace_id: 'w1', key: 'categoria', label: 'Categoría', type: 'list', role: 'category', ...stamps });
  await add('field_options', { id: 'c1', field_id: 'fc', label: 'Doña Ana', ...stamps });
  await add('field_options', { id: 'k1', field_id: 'fk', label: 'Compras', ...stamps });
  await add('debts', { id: 'd1', workspace_id: 'w1', side: 'owed', name: 'Doña Ana', ...stamps });
  await add('debt_entries', { id: 'e1', debt_id: 'd1', kind: 'charge', amount_minor: 1180, date: '2026-03-10', created_at: T });
  await addTx('t1', 'w1-caja', 'w1');
  await addTx('t2', 'w2-caja', 'w2');
  await migrate(db);
  await db.run('DELETE FROM sys_unsealed');
  await add('taxes', { id: 'x1', workspace_id: 'w1', name: 'ITBIS 18 %', kind: 'vat', rate_bp: 1800, ...stamps });
});
afterEach(async () => {
  await db.close();
});

describe('esquema 4', () => {
  it('conserva deudas y deja las claves foráneas en su sitio', async () => {
    expect(await db.all('SELECT id, contact_option_id FROM debts')).toEqual([{ id: 'd1', contact_option_id: null }]);
    expect(await db.all('SELECT id, amount_minor, category_option_id FROM debt_entries')).toEqual([{ id: 'e1', amount_minor: 1180, category_option_id: null }]);
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('la ficha es de un contacto, no de cualquier opción, y del mismo espacio', async () => {
    const card = { workspace_id: 'w1', kind: 'customer', ...stamps };
    expect(await tryAdd('contacts', { option_id: 'k1', ...card })).toBe('workspace_mismatch');
    expect(await tryAdd('contacts', { option_id: 'c1', ...card, workspace_id: 'w2' })).toBe('workspace_mismatch');
    expect(await tryAdd('contacts', { option_id: 'c1', ...card, tax_id: '101000000' })).toMatch(/CHECK/);
    expect(await tryAdd('contacts', { option_id: 'c1', ...card, tax_id: '101000000', tax_id_kind: 'rnc' })).toBe('ok');
    expect(await code("DELETE FROM contacts WHERE option_id = 'c1'")).toBe('delete_forbidden');
    expect(await code("UPDATE debts SET contact_option_id = 'c1' WHERE id = 'd1'")).toBe('ok');
  });

  it('los impuestos son contenido del movimiento: lo marcan por sellar y respetan el cierre', async () => {
    const tax = { transaction_id: 't1', tax_id: 'x1', base_minor: 1000, amount_minor: 180 };
    expect(await tryAdd('transaction_taxes', { ...tax, transaction_id: 't2' })).toBe('workspace_mismatch');
    expect(await tryAdd('transaction_taxes', tax)).toBe('ok');
    expect(await db.all('SELECT transaction_id FROM sys_unsealed')).toEqual([{ transaction_id: 't1' }]);
    await closeMarch();
    expect(await code('UPDATE transaction_taxes SET amount_minor = 1')).toBe('period_closed');
    expect(await code('DELETE FROM transaction_taxes')).toBe('period_closed');
  });

  it('una factura emitida no se toca: solo se anula, una vez', async () => {
    await add('invoices', invoice('i1'));
    await add('invoice_lines', { invoice_id: 'i1', ord: 0, description: 'Queso', unit_price_minor: 1000, tax_id: 'x1', tax_minor: 180, total_minor: 1180 });
    expect(await tryAdd('invoices', invoice('i2', { total_minor: 999 }))).toMatch(/CHECK/);
    expect(await code("UPDATE invoices SET status = 'issued' WHERE id = 'i1'")).toMatch(/CHECK/); // sin número ni fecha
    expect(await code("UPDATE invoices SET status = 'issued', number = 1, issued_at = ?, debt_entry_id = 'e1' WHERE id = 'i1'", [T])).toBe('ok');
    expect(await code("UPDATE invoices SET notes = 'otra' WHERE id = 'i1'")).toBe('immutable_column');
    expect(await code("UPDATE invoices SET subtotal_minor = 1, tax_minor = 0, total_minor = 1 WHERE id = 'i1'")).toBe('immutable_column');
    expect(await code("UPDATE invoice_lines SET description = 'Pan' WHERE invoice_id = 'i1'")).toBe('invoice_issued');
    expect(await code("DELETE FROM invoice_lines WHERE invoice_id = 'i1'")).toBe('invoice_issued');
    expect(await code("UPDATE invoices SET status = 'draft', number = NULL, issued_at = NULL WHERE id = 'i1'")).toBe('immutable_column');
    expect(await code("UPDATE invoices SET status = 'voided', voided_at = ?, void_reason = 'error' WHERE id = 'i1'", [T])).toBe('ok');
    expect(await code("UPDATE invoices SET status = 'issued', voided_at = NULL WHERE id = 'i1'")).toBe('immutable_column');
  });

  it('no se emite ni se anula una factura en un periodo cerrado; el borrador sí se guarda', async () => {
    await closeMarch();
    await add('invoices', invoice('i1'));
    expect(await code("UPDATE invoices SET status = 'issued', number = 1, issued_at = ? WHERE id = 'i1'", [T])).toBe('period_closed');
    expect(await code("UPDATE invoices SET issue_date = '2026-04-01', status = 'issued', number = 1, issued_at = ? WHERE id = 'i1'", [T])).toBe('ok');
  });

  it('un movimiento se concilia una vez, en su cuenta, y lo terminado queda fijo', async () => {
    const st = { workspace_id: 'w1', source: 'file', through_date: '2026-03-31', closing_minor: 0, ...stamps };
    await add('statements', { id: 's1', account_id: 'w1-caja', ...st });
    await add('statements', { id: 's2', account_id: 'w1-banco', ...st });
    expect(await tryAdd('statements', { id: 's3', account_id: 'w1-caja', ...st })).toMatch(/UNIQUE/);
    await add('statement_lines', { id: 'l1', statement_id: 's1', ord: 0, date: '2026-03-10', amount_minor: -1180 });
    expect(await tryAdd('statement_items', { transaction_id: 't1', statement_id: 's2', created_at: T })).toBe('workspace_mismatch');
    expect(await tryAdd('statement_items', { transaction_id: 't1', statement_id: 's1', line_id: 'l1', created_at: T })).toBe('ok');
    expect(await tryAdd('statement_items', { transaction_id: 't1', statement_id: 's1', created_at: T })).toMatch(/UNIQUE/);
    expect(await code("UPDATE statements SET status = 'done', done_at = ? WHERE id = 's1'", [T])).toBe('ok');
    expect(await code("DELETE FROM statement_items WHERE transaction_id = 't1'")).toBe('statement_done');
    expect(await code("UPDATE statement_lines SET amount_minor = 5 WHERE id = 'l1'")).toBe('statement_done');
    expect(await code("UPDATE statements SET status = 'open', done_at = NULL WHERE id = 's1'")).toBe('ok');
    expect(await code("DELETE FROM statement_items WHERE transaction_id = 't1'")).toBe('ok');
  });

  it('un asiento lleva cada línea a un solo lado, no se edita y respeta el cierre', async () => {
    const la = { workspace_id: 'w1', class: 'expense', ...stamps };
    await add('ledger_accounts', { id: 'g1', code: '6101', name: 'Depreciación', ...la });
    expect(await tryAdd('ledger_accounts', { id: 'g2', code: '6101', name: 'Otra', ...la })).toMatch(/UNIQUE/);
    expect(await tryAdd('ledger_accounts', { id: 'g2', code: 'A-1', name: 'Otra', ...la })).toMatch(/CHECK/);
    await add('journal_entries', { id: 'j1', workspace_id: 'w1', number: 1, date: '2026-03-31', memo: 'Depreciación', total_minor: 100, created_at: T });
    const line = { entry_id: 'j1', ledger_account_id: 'g1' };
    expect(await tryAdd('journal_lines', { ...line, ord: 0, debit_minor: 100, credit_minor: 100 })).toMatch(/CHECK/);
    expect(await tryAdd('journal_lines', { ...line, ord: 0 })).toMatch(/CHECK/);
    expect(await tryAdd('journal_lines', { ...line, ord: 0, debit_minor: 100 })).toBe('ok');
    expect(await code('UPDATE journal_lines SET debit_minor = 5')).toBe('immutable_column');
    expect(await code("UPDATE journal_entries SET total_minor = 5 WHERE id = 'j1'")).toBe('immutable_column');
    await closeMarch();
    expect(await code("UPDATE journal_entries SET voided_at = ? WHERE id = 'j1'", [T])).toBe('period_closed');
    expect(await tryAdd('journal_entries', { id: 'j2', workspace_id: 'w1', number: 2, date: '2026-03-01', memo: 'Tarde', total_minor: 1, created_at: T })).toBe('period_closed');
  });

  it('presupuesto, apartados, adjuntos y grupos: del mismo espacio y sin borrado', async () => {
    expect(await tryAdd('budget_lines', { id: 'b1', workspace_id: 'w2', option_id: 'k1', direction: 'out', from_month: '2026-03', amount_minor: 1, ...stamps })).toBe('workspace_mismatch');
    expect(await tryAdd('budget_lines', { id: 'b1', workspace_id: 'w1', option_id: 'k1', direction: 'out', from_month: '2026-03', amount_minor: 1, ...stamps })).toBe('ok');
    expect(await tryAdd('goals', { id: 'm1', workspace_id: 'w1', account_id: 'w2-caja', name: 'Viaje', ...stamps })).toBe('workspace_mismatch');
    await add('goals', { id: 'm1', workspace_id: 'w1', account_id: 'w1-caja', name: 'Viaje', ...stamps });
    await add('goal_moves', { id: 'n1', goal_id: 'm1', amount_minor: 500, date: '2026-03-10', created_at: T });
    expect(await code('UPDATE goal_moves SET amount_minor = 1')).toBe('immutable_column');
    const sha = 'a'.repeat(64);
    await add('attachment_blobs', { sha256: sha, bytes: new Uint8Array([1, 2, 3]) });
    const file = { workspace_id: 'w1', transaction_id: 't1', sha256: sha, name: 'recibo.webp', mime: 'image/webp', size: 3, created_at: T };
    expect(await tryAdd('attachments', { id: 'p1', ...file, transaction_id: 't2' })).toBe('workspace_mismatch');
    expect(await tryAdd('attachments', { id: 'p1', ...file, mime: 'text/html' })).toMatch(/CHECK/);
    expect(await tryAdd('attachments', { id: 'p1', ...file })).toBe('ok');
    expect(await code("UPDATE attachments SET removed_at = ? WHERE id = 'p1'", [T])).toBe('ok');
    await add('transaction_groups', { transaction_id: 't1', group_id: 'gr', created_at: T });
    for (const table of ['budget_lines', 'goal_moves', 'goals', 'attachments', 'attachment_blobs', 'transaction_groups']) {
      expect(await code(`DELETE FROM ${table}`), table).toBe('delete_forbidden');
    }
    await maintenance();
    for (const table of ['transaction_groups', 'attachments', 'attachment_blobs', 'goal_moves', 'goals', 'budget_lines']) {
      expect(await code(`DELETE FROM ${table}`), table).toBe('ok');
    }
  });

  it('la categoría de un cargo tampoco cambia', async () => {
    expect(await code("UPDATE debt_entries SET category_option_id = 'k1' WHERE id = 'e1'")).toBe('immutable_column');
    expect(await code("UPDATE debt_entries SET voided_at = ? WHERE id = 'e1'", [T])).toBe('ok');
  });
});
