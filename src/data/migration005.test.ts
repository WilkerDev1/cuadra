// 005_tejido.sql contra SQLite real: un libro de esquema 4 con datos pasa sin perder nada y cada garantía nueva se
// prueba haciendo justo lo que prohíbe.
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
async function addTx(id: string, account: string, ws: string, extra: Values = {}): Promise<void> {
  const row = await db.get<{ seq: number }>('UPDATE accounts SET next_seq = next_seq + 1 WHERE id = ? RETURNING next_seq - 1 AS seq', [account]);
  await add('transactions', {
    id, workspace_id: ws, account_id: account, seq: row!.seq, kind: 'expense', direction: 'out', amount_minor: 1180, date: '2026-03-10',
    description: 'Compra', recorded_at: T, updated_at: T, ...extra,
  });
}
const voidTx = (id: string) => code("UPDATE transactions SET status = 'voided', voided_at = ? WHERE id = ?", [T, id]);
const close = (through: string) =>
  add('period_closings', { id: `z-${through}`, workspace_id: 'w1', through_date: through, snapshot: '{}', closed_at: T });
const reopen = () => db.run("UPDATE period_closings SET reopened_at = ?, reopen_reason = 'x' WHERE reopened_at IS NULL", [T]);

/** Tablas y filas del esquema 4 que la 005 rehace o amplía. */
const BEFORE = ['ledger_links', 'taxes', 'invoices', 'schedule_occurrences', 'debt_entries', 'transactions', 'transaction_groups', 'statement_items'];
let before: Record<string, Values[]>;

beforeEach(async () => {
  db = await openNodeDriver();
  await migrate(db, { migrations: MIGRATIONS.slice(0, 4) });
  for (const w of ['w1', 'w2']) {
    await add('workspaces', { id: w, name: w, ...stamps });
    await add('accounts', { id: `${w}-caja`, workspace_id: w, name: 'Caja', ...stamps });
    await add('accounts', { id: `${w}-banco`, workspace_id: w, name: 'Banco', ...stamps });
    await add('taxes', { id: `${w}-itbis`, workspace_id: w, name: 'ITBIS 18 %', kind: 'vat', rate_bp: 1800, ...stamps });
    await add('ledger_accounts', { id: `${w}-6101`, workspace_id: w, code: '6101', name: 'Compras', class: 'expense', ...stamps });
    await add('ledger_accounts', { id: `${w}-6102`, workspace_id: w, code: '6102', name: 'Otros', class: 'expense', ...stamps });
  }
  await add('fields', { id: 'fc', workspace_id: 'w1', key: 'contacto', label: 'Contacto', type: 'list', role: 'contact', ...stamps });
  await add('fields', { id: 'fk', workspace_id: 'w1', key: 'categoria', label: 'Categoría', type: 'list', role: 'category', ...stamps });
  await add('field_options', { id: 'c1', field_id: 'fc', label: 'Doña Ana', ...stamps });
  await add('field_options', { id: 'k1', field_id: 'fk', label: 'Compras', ...stamps });
  await add('debts', { id: 'd1', workspace_id: 'w1', side: 'owe', name: 'Doña Ana', ...stamps });
  await add('debt_entries', { id: 'cargo', debt_id: 'd1', kind: 'charge', amount_minor: 1180, date: '2026-03-10', created_at: T });
  for (const id of ['t1', 't2', 't3']) await addTx(id, 'w1-caja', 'w1');
  await addTx('ajeno', 'w2-caja', 'w2');
  await add('debt_entries', { id: 'abono', debt_id: 'd1', kind: 'payment', date: '2026-03-10', transaction_id: 't2', created_at: T });
  await add('ledger_links', { workspace_id: 'w1', source: 'option_out', source_id: 'k1', ledger_account_id: 'w1-6101' });
  await add('ledger_links', { workspace_id: 'w1', source: 'account', source_id: 'w1-caja', ledger_account_id: 'w1-6102' });
  await add('invoices', {
    id: 'i1', workspace_id: 'w1', kind: 'invoice', number: 1, status: 'issued', contact_option_id: 'c1', issue_date: '2026-03-10',
    subtotal_minor: 1000, tax_minor: 180, total_minor: 1180, issued_at: T, ...stamps,
  });
  await add('schedules', { id: 'f1', workspace_id: 'w1', kind: 'expense', account_id: 'w1-caja', amount_minor: 1180, description: 'Renta', freq: 'month', days: '[10]', start_date: '2026-01-10', ...stamps });
  await add('schedule_occurrences', { schedule_id: 'f1', due_date: '2026-03-10', status: 'posted', transaction_id: 't1', resolved_at: T });
  before = Object.fromEntries(await Promise.all(BEFORE.map(async (t) => [t, await db.all(`SELECT * FROM ${t}`)] as const)));
  await migrate(db);
  await db.run('DELETE FROM sys_unsealed');
});
afterEach(async () => {
  await db.close();
});

describe('subir un libro de esquema 4', () => {
  it('conserva todas las filas; lo nuevo dice «desde siempre»', async () => {
    const added: Record<string, Values> = {
      ledger_links: { from_date: '1000-01-01' },
      taxes: { valid_from: null, valid_to: null },
      invoices: { related_invoice_id: null },
    };
    for (const table of BEFORE) {
      const now = await db.all(`SELECT * FROM ${table}`);
      expect(now, table).toHaveLength(before[table]!.length);
      expect(now, table).toEqual(expect.arrayContaining(before[table]!.map((r) => ({ ...r, ...added[table] }))));
    }
    expect(await db.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(await db.get('PRAGMA integrity_check')).toEqual({ integrity_check: 'ok' });
  });
});

describe('enlaces contables con fecha', () => {
  const link = { workspace_id: 'w1', source: 'option_out', source_id: 'k1', ledger_account_id: 'w1-6102' };

  it('un cambio nuevo vale desde su fecha y no reescribe lo cerrado', async () => {
    await close('2026-03-31');
    expect(await code("UPDATE ledger_links SET ledger_account_id = 'w1-6102' WHERE source_id = 'k1'")).toBe('period_closed');
    expect(await code("DELETE FROM ledger_links WHERE source_id = 'k1'")).toBe('period_closed');
    expect(await tryAdd('ledger_links', { ...link, from_date: '2026-03-31' })).toBe('period_closed');
    expect(await tryAdd('ledger_links', { ...link, from_date: '2026-04-01' })).toBe('ok');
    expect(await code("UPDATE ledger_links SET from_date = '2026-03-01' WHERE from_date = '2026-04-01'")).toBe('period_closed');
    expect(await code("UPDATE ledger_links SET ledger_account_id = 'w1-6101' WHERE from_date = '2026-04-01'")).toBe('ok');
    expect(await code("DELETE FROM ledger_links WHERE from_date = '2026-04-01'")).toBe('ok');
    await reopen();
    expect(await code("DELETE FROM ledger_links WHERE source_id = 'k1'")).toBe('ok');
  });

  it('el primer enlace de algo sí entra con el libro cerrado: así se instala el catálogo', async () => {
    await close('2026-03-31');
    expect(await tryAdd('ledger_links', { ...link, source: 'option_in' })).toBe('ok');
  });

  it('la cuenta es del mismo espacio', async () => {
    expect(await tryAdd('ledger_links', { ...link, source: 'option_in', ledger_account_id: 'w2-6101' })).toBe('workspace_mismatch');
    expect(await code("UPDATE ledger_links SET ledger_account_id = 'w2-6101'")).toBe('workspace_mismatch');
  });
});

describe('impuestos', () => {
  it('uno ya usado no cambia de tasa ni de clase; se termina y se crea otro', async () => {
    expect(await code("UPDATE taxes SET rate_bp = 1600 WHERE id = 'w1-itbis'")).toBe('ok');
    await add('transaction_taxes', { transaction_id: 't1', tax_id: 'w1-itbis', base_minor: 1000, amount_minor: 180 });
    expect(await code("UPDATE taxes SET rate_bp = 1800 WHERE id = 'w1-itbis'")).toBe('immutable_column');
    expect(await code("UPDATE taxes SET kind = 'withholding' WHERE id = 'w1-itbis'")).toBe('immutable_column');
    expect(await code("UPDATE taxes SET name = 'ITBIS', valid_to = '2026-06-30' WHERE id = 'w1-itbis'")).toBe('ok');
    const next = { id: 'nuevo', workspace_id: 'w1', name: 'ITBIS 20 %', kind: 'vat', rate_bp: 2000, ...stamps };
    expect(await tryAdd('taxes', { ...next, valid_from: '2026-07-01', valid_to: '2026-06-30' })).toMatch(/CHECK/);
    expect(await tryAdd('taxes', { ...next, valid_from: '2026-07-01' })).toBe('ok');
  });

  it('los propuestos por categoría son del mismo espacio y se quitan sin más', async () => {
    const row = { option_id: 'k1', direction: 'out', tax_id: 'w1-itbis' };
    expect(await tryAdd('option_taxes', { ...row, tax_id: 'w2-itbis' })).toBe('workspace_mismatch');
    expect(await tryAdd('option_taxes', row)).toBe('ok');
    expect(await code("UPDATE option_taxes SET direction = 'in'")).toBe('immutable_column');
    expect(await code('DELETE FROM option_taxes')).toBe('ok');
    expect(await tryAdd('option_fiscal', { option_id: 'k1', purchase_type: 9, updated_at: T })).toBe('ok');
    expect(await code('UPDATE option_fiscal SET purchase_type = 2')).toBe('ok');
    expect(await code('DELETE FROM option_fiscal')).toBe('delete_forbidden');
  });

  it('el de un cargo a crédito vive en la línea sin movimiento y respeta el cierre', async () => {
    const tax = { debt_entry_id: 'cargo', tax_id: 'w1-itbis', base_minor: 1000, amount_minor: 180 };
    expect(await tryAdd('debt_entry_taxes', { ...tax, tax_id: 'w2-itbis' })).toBe('workspace_mismatch');
    expect(await tryAdd('debt_entry_taxes', { ...tax, debt_entry_id: 'abono' })).toBe('tax_not_applicable');
    expect(await tryAdd('debt_entry_taxes', tax)).toBe('ok');
    expect(await code("UPDATE debt_entry_taxes SET tax_id = 'w2-itbis'")).toBe('immutable_column');
    expect(await code("UPDATE taxes SET rate_bp = 1 WHERE id = 'w1-itbis'")).toBe('immutable_column');
    await close('2026-03-31');
    expect(await code('UPDATE debt_entry_taxes SET amount_minor = 1')).toBe('period_closed');
    expect(await code('DELETE FROM debt_entry_taxes')).toBe('period_closed');
    await reopen();
    expect(await code('DELETE FROM debt_entry_taxes')).toBe('ok');
    await close('2026-04-30');
    expect(await tryAdd('debt_entry_taxes', tax)).toBe('period_closed');
  });
});

describe('divisiones, conciliación, fijos y deudas', () => {
  it('las partes de una división comparten cuenta, fecha y sentido', async () => {
    const part = (id: string) => ({ transaction_id: id, group_id: 'g', created_at: T });
    await add('transaction_groups', part('t1'));
    await addTx('otro-dia', 'w1-caja', 'w1', { date: '2026-03-11' });
    await addTx('entra', 'w1-caja', 'w1', { kind: 'income', direction: 'in' });
    await addTx('otra-cuenta', 'w1-banco', 'w1');
    for (const id of ['otro-dia', 'entra', 'otra-cuenta', 'ajeno']) expect(await tryAdd('transaction_groups', part(id)), id).toBe('split_mismatch');
    expect(await tryAdd('transaction_groups', part('t2'))).toBe('ok');
  });

  it('una parte anulada con la fecha vieja no estorba para rehacer el grupo', async () => {
    await add('transaction_groups', { transaction_id: 't1', group_id: 'g', created_at: T });
    await voidTx('t1');
    await addTx('nueva', 'w1-caja', 'w1', { date: '2026-04-02' });
    expect(await tryAdd('transaction_groups', { transaction_id: 'nueva', group_id: 'g', created_at: T })).toBe('ok');
  });

  it('lo conciliado y terminado no cambia de monto, fecha ni estado; el concepto sí', async () => {
    await add('statements', { id: 's1', workspace_id: 'w1', account_id: 'w1-caja', source: 'manual', through_date: '2026-03-31', closing_minor: 0, ...stamps });
    await add('statement_items', { transaction_id: 't1', statement_id: 's1', created_at: T });
    expect(await code("UPDATE transactions SET amount_minor = 1181 WHERE id = 't1'")).toBe('ok');
    await db.run("UPDATE statements SET status = 'done', done_at = ? WHERE id = 's1'", [T]);
    expect(await code("UPDATE transactions SET amount_minor = 1180 WHERE id = 't1'")).toBe('movement_reconciled');
    expect(await code("UPDATE transactions SET date = '2026-03-11' WHERE id = 't1'")).toBe('movement_reconciled');
    expect(await code("UPDATE transactions SET kind = 'income', direction = 'in' WHERE id = 't1'")).toBe('movement_reconciled');
    expect(await voidTx('t1')).toBe('movement_reconciled');
    expect(await code("UPDATE transactions SET description = 'Queso' WHERE id = 't1'")).toBe('ok');
    await db.run("UPDATE statements SET status = 'open', done_at = NULL WHERE id = 's1'");
    expect(await voidTx('t1')).toBe('ok');
  });

  it('una fecha registrada de un fijo solo cambia de movimiento si el suyo está anulado', async () => {
    const move = (id: string) => code('UPDATE schedule_occurrences SET transaction_id = ? WHERE schedule_id = ?', [id, 'f1']);
    expect(await move('t3')).toBe('immutable_column');
    await voidTx('t1');
    expect(await code("UPDATE schedule_occurrences SET status = 'skipped', transaction_id = NULL")).toBe('immutable_column');
    expect(await code("UPDATE schedule_occurrences SET due_date = '2026-04-10'")).toBe('immutable_column');
    expect(await move('ajeno')).toBe('workspace_mismatch');
    expect(await move('t3')).toBe('ok');
  });

  it('una línea de deuda se cierra con la fecha de su movimiento, no con la que tenía al nacer', async () => {
    await db.run("UPDATE transactions SET date = '2026-04-05' WHERE id = 't2'");
    await close('2026-03-31');
    expect(await code("UPDATE debt_entries SET voided_at = ? WHERE id = 'cargo'", [T])).toBe('period_closed');
    expect(await code("UPDATE debt_entries SET voided_at = ? WHERE id = 'abono'", [T])).toBe('ok');
  });
});

describe('perfil fiscal', () => {
  const profile = { workspace_id: 'w1', person: 'natural', regime: 'rst_income', ...stamps };

  it('cambiar de régimen es otra fila con fecha: los meses cerrados siguen con el suyo', async () => {
    await close('2026-03-31');
    expect(await tryAdd('fiscal_profiles', profile)).toBe('ok'); // el primero entra aunque haya cierres
    expect(await code("UPDATE fiscal_profiles SET regime = 'ordinary'")).toBe('period_closed');
    expect(await code("UPDATE fiscal_profiles SET billing = 'electronic'")).toBe('period_closed');
    expect(await code("UPDATE fiscal_profiles SET legal_name = 'Ana', tax_id = '101000000', tax_id_kind = 'rnc'")).toBe('ok');
    expect(await tryAdd('fiscal_profiles', { ...profile, regime: 'ordinary', from_date: '2026-03-01' })).toBe('period_closed');
    expect(await tryAdd('fiscal_profiles', { ...profile, regime: 'ordinary', from_date: '2026-04-01' })).toBe('ok');
    expect(await code("UPDATE fiscal_profiles SET size = 'small' WHERE from_date = '2026-04-01'")).toBe('ok');
    expect(await code("UPDATE fiscal_profiles SET from_date = '2026-05-01' WHERE from_date = '2026-04-01'")).toBe('immutable_column');
    expect(await code('DELETE FROM fiscal_profiles')).toBe('delete_forbidden');
  });
});

describe('comprobantes', () => {
  const voucher = (id: string, extra: Values = {}): Values => ({
    id, workspace_id: 'w1', side: 'received', number: `B01${id.padStart(8, '0')}`, doc_date: '2026-03-10', report_month: '2026-03', ...stamps, ...extra,
  });

  it('número en mayúsculas y sin espacios; sin número solo si es recibido y se dijo que no hay', async () => {
    expect(await tryAdd('vouchers', voucher('1', { number: 'b0100000001' }))).toMatch(/CHECK/);
    expect(await tryAdd('vouchers', voucher('1', { number: 'B01 0000001' }))).toMatch(/CHECK/);
    expect(await tryAdd('vouchers', voucher('1', { report_month: '2026-13' }))).toMatch(/CHECK/);
    expect(await tryAdd('vouchers', voucher('1', { number: null, side: 'issued' }))).toMatch(/CHECK/);
    expect(await tryAdd('vouchers', voucher('1', { number: null }))).toBe('ok');
  });

  it('un número propio se usa una vez; en los recibidos puede repetirse', async () => {
    const same = { number: 'B0100000001' };
    await add('vouchers', voucher('1', same));
    expect(await tryAdd('vouchers', voucher('2', same))).toBe('ok');
    await add('vouchers', voucher('3', { ...same, side: 'issued' }));
    expect(await tryAdd('vouchers', voucher('4', { ...same, side: 'issued' }))).toMatch(/UNIQUE/);
    await db.run("UPDATE vouchers SET voided_at = ?, void_code = 1 WHERE id = '3'", [T]);
    expect(await tryAdd('vouchers', voucher('4', { ...same, side: 'issued' }))).toBe('ok');
  });

  it('enlaza una sola cosa por fila, del mismo espacio', async () => {
    await add('vouchers', voucher('1'));
    const link = { voucher_id: '1', created_at: T };
    expect(await tryAdd('voucher_links', { id: 'a', ...link })).not.toBe('ok');
    expect(await tryAdd('voucher_links', { id: 'a', ...link, transaction_id: 't1', debt_entry_id: 'cargo' })).toMatch(/CHECK/);
    expect(await tryAdd('voucher_links', { id: 'a', ...link, transaction_id: 'ajeno' })).toBe('workspace_mismatch');
    expect(await tryAdd('voucher_links', { id: 'a', ...link, transaction_id: 't1' })).toBe('ok');
    expect(await tryAdd('voucher_links', { id: 'b', ...link, transaction_id: 't1' })).toMatch(/UNIQUE/);
    expect(await tryAdd('voucher_links', { id: 'b', ...link, debt_entry_id: 'cargo' })).toBe('ok');
    expect(await tryAdd('voucher_links', { id: 'c', ...link, invoice_id: 'i1' })).toBe('ok');
    expect(await code("UPDATE voucher_links SET voucher_id = '1'")).toBe('immutable_column');
    expect(await code("DELETE FROM voucher_links WHERE id = 'a'")).toBe('ok');
  });

  it('el de un mes cerrado no cambia: solo se anula, y diciendo por qué', async () => {
    await add('vouchers', voucher('1', { services_minor: 1000 }));
    await add('voucher_links', { id: 'a', voucher_id: '1', transaction_id: 't1', created_at: T });
    await close('2026-03-31');
    expect(await code("UPDATE vouchers SET services_minor = 900 WHERE id = '1'")).toBe('period_closed');
    expect(await code("UPDATE vouchers SET report_month = '2026-04' WHERE id = '1'")).toBe('period_closed');
    expect(await tryAdd('vouchers', voucher('2'))).toBe('period_closed');
    expect(await tryAdd('voucher_links', { id: 'b', voucher_id: '1', transaction_id: 't2', created_at: T })).toBe('period_closed');
    expect(await code('DELETE FROM voucher_links')).toBe('period_closed');
    expect(await code('UPDATE vouchers SET voided_at = ?', [T])).toBe('period_closed');
    expect(await code("UPDATE vouchers SET voided_at = ?, void_reason = '  '", [T])).toBe('period_closed');
    expect(await code("UPDATE vouchers SET voided_at = ?, void_reason = 'repetido', services_minor = 1", [T])).toBe('period_closed');
    expect(await code("UPDATE vouchers SET voided_at = ?, void_reason = 'repetido'", [T])).toBe('ok');
    expect(await code('UPDATE vouchers SET voided_at = NULL, void_reason = NULL')).toBe('period_closed');
    expect(await code('DELETE FROM vouchers')).toBe('delete_forbidden');
  });

  it('el que llega tarde se informa en un mes abierto, y ese es el mes que lo cierra', async () => {
    await close('2026-03-31');
    expect(await tryAdd('vouchers', voucher('1', { report_month: '2026-04' }))).toBe('ok');
    await reopen();
    await close('2026-04-15'); // abril sigue abierto
    expect(await code("UPDATE vouchers SET services_minor = 5 WHERE id = '1'")).toBe('ok');
    await reopen();
    await close('2026-04-30');
    expect(await code("UPDATE vouchers SET services_minor = 6 WHERE id = '1'")).toBe('period_closed');
  });

  it('el de una factura es copia de ella', async () => {
    await add('vouchers', voucher('1', { side: 'issued', source: 'invoice' }));
    expect(await code("UPDATE vouchers SET number = 'B0100000009'")).toBe('immutable_column');
    expect(await code("UPDATE vouchers SET side = 'received'")).toBe('immutable_column');
    expect(await code('UPDATE vouchers SET income_type = 1')).toBe('ok');
  });
});

describe('nota de crédito y numeración', () => {
  it('corrige una factura del mismo espacio, no se toca una vez emitida y respeta el cierre', async () => {
    const note = { workspace_id: 'w1', kind: 'credit_note', issue_date: '2026-04-02', subtotal_minor: 100, total_minor: 100, ...stamps };
    expect(await tryAdd('invoices', { id: 'q', ...note, kind: 'quote', related_invoice_id: 'i1' })).toMatch(/CHECK/);
    expect(await tryAdd('invoices', { id: 'n1', ...note, workspace_id: 'w2', related_invoice_id: 'i1' })).toBe('workspace_mismatch');
    expect(await tryAdd('invoices', { id: 'n1', ...note, related_invoice_id: 'i1' })).toBe('ok');
    expect(await tryAdd('invoices', { id: 'n2', ...note, related_invoice_id: 'n1' })).toBe('workspace_mismatch');
    await close('2026-04-30');
    const issue = "UPDATE invoices SET status = 'issued', number = 1, issued_at = ? WHERE id = 'n1'";
    expect(await code(issue, [T])).toBe('period_closed');
    await reopen();
    expect(await code(issue, [T])).toBe('ok');
    expect(await code("UPDATE invoices SET related_invoice_id = NULL WHERE id = 'n1'")).toBe('immutable_column');
  });

  it('el siguiente número propio nunca baja ni pasa del final', async () => {
    const seq = { workspace_id: 'w1', prefix: 'B01', from_number: 1, to_number: 3, next_number: 1, ...stamps };
    expect(await tryAdd('fiscal_sequences', { ...seq, next_number: 5 })).toMatch(/CHECK/);
    await add('fiscal_sequences', seq);
    expect(await code('UPDATE fiscal_sequences SET next_number = 4')).toBe('ok');
    expect(await code('UPDATE fiscal_sequences SET next_number = 5')).toMatch(/CHECK/);
    expect(await code('UPDATE fiscal_sequences SET next_number = 2')).toBe('immutable_column');
    expect(await code('DELETE FROM fiscal_sequences')).toBe('delete_forbidden');
  });
});

describe('presentado, preguntas y notas', () => {
  it('lo presentado no se edita; se anula una vez. Un mes cerrado se puede presentar', async () => {
    await close('2026-03-31');
    const filing = { workspace_id: 'w1', obligation: '606', period: '2026-03', status: 'filed', filed_at: '2026-04-10', created_at: T };
    expect(await tryAdd('filings', { id: 'p1', ...filing, period: '2026-3' })).toMatch(/CHECK/);
    expect(await tryAdd('filings', { id: 'p1', ...filing })).toBe('ok');
    expect(await tryAdd('filings', { id: 'p2', ...filing, reference: 'rectificativa' })).toBe('ok');
    expect(await code("UPDATE filings SET content_hash = 'x' WHERE id = 'p1'")).toBe('immutable_column');
    expect(await code("UPDATE filings SET voided_at = ?, void_reason = 'no era' WHERE id = 'p1'", [T])).toBe('ok');
    expect(await code("UPDATE filings SET voided_at = NULL, void_reason = NULL WHERE id = 'p1'")).toBe('immutable_column');
    expect(await code('DELETE FROM filings')).toBe('delete_forbidden');
  });

  it('una pregunta apunta a movimientos de su espacio; se contesta y se cierra, no se reescribe', async () => {
    await add('questions', { id: 'q1', workspace_id: 'w1', text: '¿De qué fue esto?', asked_at: T });
    expect(await tryAdd('question_items', { question_id: 'q1', transaction_id: 'ajeno' })).toBe('workspace_mismatch');
    expect(await tryAdd('question_items', { question_id: 'q1', transaction_id: 't1' })).toBe('ok');
    expect(await code("UPDATE questions SET answer = 'Queso'")).toMatch(/CHECK/);
    expect(await code("UPDATE questions SET answer = 'Queso', answered_at = ?, closed_at = ?", [T, T])).toBe('ok');
    expect(await code("UPDATE questions SET text = 'Otra'")).toBe('immutable_column');
    expect(await code('DELETE FROM question_items')).toBe('delete_forbidden');
    expect(await code('DELETE FROM questions')).toBe('delete_forbidden');
  });

  it('una nota por cuenta y mes, también en lo cerrado', async () => {
    await close('2026-03-31');
    const note = { ledger_account_id: 'w1-6101', period: '2026-03', text: 'Depósito del local', ...stamps };
    expect(await tryAdd('ledger_notes', note)).toBe('ok');
    expect(await tryAdd('ledger_notes', note)).toMatch(/UNIQUE/);
    expect(await code("UPDATE ledger_notes SET text = ''")).toBe('ok');
    expect(await code("UPDATE ledger_notes SET period = '2026-04'")).toBe('immutable_column');
    expect(await code('DELETE FROM ledger_notes')).toBe('delete_forbidden');
  });

  it('la misma devolución del contador no se aplica dos veces en un libro', async () => {
    const applied = (id: string, ws = 'w1') => ({ id, workspace_id: ws, at: T, action: 'review_apply', entity_type: 'review', entity_id: 'archivo-1', message: 'audit.review.apply' });
    await add('audit_log', applied('a1'));
    expect(await tryAdd('audit_log', applied('a2'))).toMatch(/UNIQUE/);
    expect(await tryAdd('audit_log', applied('a3', 'w2'))).toBe('ok');
  });
});
