// Respaldo versionado (ARCHITECTURE.md 3.7, pruebas 90–94). Los datos se siembran con SQL directo:
// el respaldo es un volcado de tablas y no depende de los servicios de movimientos ni de estructura.
import { afterEach, describe, expect, it } from 'vitest';
import { LATEST_SCHEMA_VERSION } from '../../data/migrations';
import { backupFile, legacyBackup, packBackup, rewriteBackup, unpackBackup } from '../../test/backups';
import { createTestCuadra, type TestCuadra } from '../../test/harness';
import { encryptText } from '../crypto';
import { isDomainError } from '../errors';
import { createEventBus, type ChangeEvent } from '../events';
import { ROWS_PER_TRIP, type Row, type SqlExecutor } from '../ports';
import type { CoreDeps } from '../uow';
import { createAuditWriter } from './audit';
import {
  APP_VERSION,
  BACKUP_TABLES,
  backupTablesOf,
  createBackupService,
  type BackupFile,
  type BackupService,
} from './backup';
import { dropColumn, upgradeBackup, type BackupUpgrader } from './backup-upgrades';
import { createAuthService } from './auth';
import { createMemoryCopyStore, MAX_COPIES, type CopyStore } from './copies';

let h: TestCuadra | undefined;
afterEach(async () => {
  await h?.driver.close();
  h = undefined;
});

const T0 = '2026-06-01T10:00:00.000Z';

interface Seed {
  wsA: string;
  wsB: string;
  cash: string;
  bank: string;
  fCat: string;
  fPaid: string;
  oVentas: string;
  oLuz: string;
  oElectricidad: string;
  batch: string;
  transferGroup: string;
}

/** Siembra dos espacios con todo tipo de filas: saldo inicial, lote, transferencia, anulado, fusión… */
async function seed(tx: SqlExecutor): Promise<Seed> {
  const s: Seed = {
    wsA: '01900000-0000-7000-8000-00000000000a',
    wsB: '01900000-0000-7000-8000-00000000000b',
    cash: '01900000-0000-7000-8000-0000000000a1',
    bank: '01900000-0000-7000-8000-0000000000a2',
    fCat: '01900000-0000-7000-8000-0000000000f1',
    fPaid: '01900000-0000-7000-8000-0000000000f2',
    oVentas: '01900000-0000-7000-8000-0000000000c1',
    oLuz: '01900000-0000-7000-8000-0000000000c2',
    oElectricidad: '01900000-0000-7000-8000-0000000000c3',
    batch: '01900000-0000-7000-8000-0000000000b1',
    transferGroup: '01900000-0000-7000-8000-0000000000e1',
  };
  const ins = (sql: string, p: (string | number | null)[]) => tx.run(sql, p);
  await ins('INSERT INTO workspaces (id, name, owner_name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
    s.wsA, 'Colmado La Esquina', 'Ana', T0, T0,
  ]);
  await ins('INSERT INTO workspaces (id, name, sort_order, created_at, updated_at) VALUES (?, ?, 1, ?, ?)', [
    s.wsB, 'Finanzas personales', T0, T0,
  ]);
  await ins('INSERT INTO accounts (id, workspace_id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
    s.cash, s.wsA, 'Caja', 'cash', T0, T0,
  ]);
  await ins('INSERT INTO accounts (id, workspace_id, name, type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?)', [
    s.bank, s.wsA, 'Banco', 'bank', T0, T0,
  ]);
  const personal = '01900000-0000-7000-8000-0000000000b9';
  await ins('INSERT INTO accounts (id, workspace_id, name, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
    personal, s.wsB, 'Cartera', T0, T0,
  ]);
  await ins(
    'INSERT INTO fields (id, workspace_id, key, label, type, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [s.fCat, s.wsA, 'categoria', 'Categoría', 'list', 'category', T0, T0],
  );
  await ins(
    'INSERT INTO fields (id, workspace_id, key, label, type, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [s.fPaid, s.wsA, 'pagado', 'Pagado', 'bool', T0, T0],
  );
  await ins('INSERT INTO field_options (id, field_id, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
    s.oVentas, s.fCat, 'Ventas', T0, T0,
  ]);
  await ins('INSERT INTO field_options (id, field_id, label, created_at, updated_at) VALUES (?, ?, ?, ?, ?)', [
    s.oElectricidad, s.fCat, 'Electricidad', T0, T0,
  ]);
  // "Luz" fusionada en "Electricidad": desactivada con merged_into_id (referencia a otra fila de la tabla).
  await ins(
    'INSERT INTO field_options (id, field_id, label, deactivated_at, merged_into_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [s.oLuz, s.fCat, 'Luz', T0, s.oElectricidad, T0, T0],
  );
  await ins(
    'INSERT INTO batches (id, workspace_id, account_id, source, label, control_total_minor, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)',
    [s.batch, s.wsA, s.cash, 'capture', 'Ventas del día', 300000, JSON.stringify({ rows: 2 }), T0],
  );

  let n = 0;
  const txId = () => `01900000-0000-7000-8000-${String(0xd00 + ++n).padStart(12, '0')}`;
  const addTx = async (t: {
    ws: string;
    account: string;
    kind: string;
    direction: string;
    amount: number;
    date: string;
    description: string;
    status?: 'active' | 'voided';
    batch?: string | null;
    group?: string | null;
  }) => {
    const id = txId();
    const r = await tx.get<{ seq: number }>(
      'UPDATE accounts SET next_seq = next_seq + 1 WHERE id = ? RETURNING next_seq - 1 AS seq',
      [t.account],
    );
    const voided = t.status === 'voided';
    await ins(
      `INSERT INTO transactions (id, workspace_id, account_id, seq, kind, direction, amount_minor, date, description,
         notes, search_text, status, void_reason, voided_at, batch_id, transfer_group_id, recorded_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, '', ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        id, t.ws, t.account, r?.seq ?? 0, t.kind, t.direction, t.amount, t.date, t.description,
        t.description.toLowerCase(), voided ? 'voided' : 'active', voided ? 'error' : null, voided ? T0 : null,
        t.batch ?? null, t.group ?? null, T0, T0,
      ],
    );
    return id;
  };
  const opening = await addTx({ ws: s.wsA, account: s.cash, kind: 'opening', direction: 'in', amount: 500000, date: '2026-01-01', description: 'Saldo inicial' });
  const sale1 = await addTx({ ws: s.wsA, account: s.cash, kind: 'income', direction: 'in', amount: 150000, date: '2026-05-02', description: 'Venta', batch: s.batch });
  const sale2 = await addTx({ ws: s.wsA, account: s.cash, kind: 'income', direction: 'in', amount: 150000, date: '2026-05-02', description: 'Venta', batch: s.batch });
  const power = await addTx({ ws: s.wsA, account: s.cash, kind: 'expense', direction: 'out', amount: 4550, date: '2026-05-03', description: 'Factura de luz' });
  await addTx({ ws: s.wsA, account: s.cash, kind: 'transfer', direction: 'out', amount: 100000, date: '2026-05-04', description: 'Depósito', group: s.transferGroup });
  await addTx({ ws: s.wsA, account: s.bank, kind: 'transfer', direction: 'in', amount: 100000, date: '2026-05-04', description: 'Depósito', group: s.transferGroup });
  await addTx({ ws: s.wsA, account: s.cash, kind: 'expense', direction: 'out', amount: 999, date: '2026-05-05', description: 'Error de tecleo', status: 'voided' });
  await addTx({ ws: s.wsB, account: personal, kind: 'income', direction: 'in', amount: 2500000, date: '2026-05-30', description: 'Salario' });
  void opening;

  const tfv = 'INSERT INTO transaction_field_values (transaction_id, field_id, value_option_id, value_bool) VALUES (?, ?, ?, ?)';
  await ins(tfv, [sale1, s.fCat, s.oVentas, null]);
  await ins(tfv, [sale2, s.fCat, s.oVentas, null]);
  await ins(tfv, [power, s.fCat, s.oElectricidad, null]);
  await ins(tfv, [power, s.fPaid, null, 1]);

  await ins(
    'INSERT INTO saved_views (id, workspace_id, kind, name, recipe, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    [
      '01900000-0000-7000-8000-0000000000f9', s.wsA, 'filter', 'Ventas en caja',
      JSON.stringify({ v: 1, kind: 'filter', filter: { accountIds: [s.cash], fields: [{ fieldId: s.fCat, op: 'any_of', optionIds: [s.oVentas] }] } }),
      T0, T0,
    ],
  );
  const action = '01900000-0000-7000-8000-0000000000aa';
  await ins(
    `INSERT INTO audit_log (id, workspace_id, at, action, entity_type, entity_id, account_id, batch_id, message, params, meta)
     VALUES (?, ?, ?, 'edit', 'transaction', ?, ?, NULL, 'audit.tx.edit', ?, NULL)`,
    [action, s.wsA, T0, power, s.cash, JSON.stringify({ accountId: s.cash })],
  );
  await ins(
    'INSERT INTO audit_log_changes (action_id, ord, entity_id, path, old_value, new_value) VALUES (?, ?, ?, ?, ?, ?)',
    [action, 0, power, `field:${s.fCat}`, JSON.stringify(s.oLuz), JSON.stringify(s.oElectricidad)],
  );
  await ins(
    `INSERT INTO audit_log (id, workspace_id, at, action, entity_type, entity_id, message)
     VALUES (?, NULL, ?, 'config', 'settings', NULL, 'audit.settings')`,
    ['01900000-0000-7000-8000-0000000000ab', T0],
  );
  const setting = 'INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, ?, ?, ?)';
  await ins(setting, ['', 'theme', JSON.stringify('dark'), T0]);
  await ins(setting, ['', 'sys.auth', JSON.stringify({ hash: 'secreto' }), T0]);
  await ins(setting, [s.wsA, 'capture.lastAccountId', JSON.stringify(s.cash), T0]);
  return s;
}

/** Siembra en el espacio A una fila de cada tabla del uso profesional, enlazadas entre sí. */
async function seedBooks(tx: SqlExecutor, s: Seed): Promise<{ photo: Uint8Array; sha256: string }> {
  const add = (table: string, row: Record<string, string | number | null | Uint8Array>) =>
    tx.run(
      `INSERT INTO ${table} (${Object.keys(row).join(', ')}) VALUES (${Object.keys(row).map(() => '?').join(', ')})`,
      Object.values(row),
    );
  const w = { workspace_id: s.wsA };
  const at = { created_at: T0, updated_at: T0 };
  const sale = (await tx.get<{ id: string }>("SELECT id FROM transactions WHERE description = 'Venta' ORDER BY seq LIMIT 1"))!.id;
  const power = (await tx.get<{ id: string }>("SELECT id FROM transactions WHERE description = 'Factura de luz'"))!.id;
  await add('fields', { id: 'fcon', ...w, key: 'contacto', label: 'Contacto', type: 'list', role: 'contact', ...at });
  await add('field_options', { id: 'ana', field_id: 'fcon', label: 'Doña Ana', ...at });
  await add('contacts', { option_id: 'ana', ...w, kind: 'customer', tax_id_kind: 'rnc', tax_id: '101000000', ...at });
  await add('taxes', { id: 'itbis', ...w, key: 'itbis_18', name: 'ITBIS 18 %', kind: 'vat', rate_bp: 1800, ...at });
  await add('transaction_taxes', { transaction_id: power, tax_id: 'itbis', base_minor: 3856, amount_minor: 694 });
  await add('debts', { id: 'deuda', ...w, side: 'owed', name: 'Doña Ana', contact_option_id: 'ana', ...at });
  await add('debt_entries', { id: 'cargo', debt_id: 'deuda', kind: 'charge', amount_minor: 1180, date: '2026-05-06', category_option_id: s.oVentas, created_at: T0 });
  await add('debt_entries', { id: 'abono', debt_id: 'deuda', kind: 'payment', amount_minor: 1180, date: '2026-05-07', transaction_id: sale, created_at: T0 });
  const paper = { ...w, contact_option_id: 'ana', issue_date: '2026-05-06', subtotal_minor: 1000, tax_minor: 180, total_minor: 1180, ...at };
  const line = { ord: 0, description: 'Queso', unit_price_minor: 1000, tax_id: 'itbis', tax_minor: 180, total_minor: 1180 };
  await add('invoices', { id: 'cotiza', kind: 'quote', ...paper });
  await add('invoice_lines', { invoice_id: 'cotiza', ...line });
  await add('invoices', { id: 'factura', kind: 'invoice', quote_id: 'cotiza', ...paper });
  await add('invoice_lines', { invoice_id: 'factura', ...line });
  await tx.run("UPDATE invoices SET status = 'issued', number = 1, issued_at = ?, debt_entry_id = 'cargo' WHERE id = 'factura'", [T0]);
  await add('invoice_payments', { invoice_id: 'factura', debt_entry_id: 'abono', amount_minor: 1180, created_at: T0 });
  await add('statements', { id: 'estado', ...w, account_id: s.cash, source: 'file', through_date: '2026-05-31', closing_minor: 0, ...at });
  await add('statement_lines', { id: 'linea', statement_id: 'estado', ord: 0, date: '2026-05-03', amount_minor: -4550 });
  await add('statement_items', { transaction_id: power, statement_id: 'estado', line_id: 'linea', created_at: T0 });
  await tx.run("UPDATE statements SET status = 'done', done_at = ? WHERE id = 'estado'", [T0]);
  for (const [id, code, name, cls] of [['gasto', '6101', 'Depreciación', 'expense'], ['equipo', '1501', 'Equipo', 'asset']] as const) {
    await add('ledger_accounts', { id, ...w, code, name, class: cls, ...at });
  }
  await add('ledger_links', { ...w, source: 'account', source_id: s.cash, ledger_account_id: 'equipo' });
  await add('ledger_links', { ...w, source: 'option_out', source_id: s.oElectricidad, ledger_account_id: 'gasto' });
  await add('journal_entries', { id: 'asiento', ...w, number: 1, date: '2026-05-31', memo: 'Depreciación', total_minor: 500, created_at: T0 });
  await add('journal_lines', { entry_id: 'asiento', ord: 0, ledger_account_id: 'gasto', debit_minor: 500 });
  await add('journal_lines', { entry_id: 'asiento', ord: 1, ledger_account_id: 'equipo', credit_minor: 500 });
  await add('budget_lines', { id: 'tope', ...w, option_id: s.oElectricidad, direction: 'out', from_month: '2026-05', amount_minor: 5000, ...at });
  await add('goals', { id: 'nevera', ...w, account_id: s.cash, name: 'Nevera', target_minor: 90000, ...at });
  await add('goal_moves', { id: 'aparto', goal_id: 'nevera', amount_minor: 1000, date: '2026-05-08', created_at: T0 });
  const photo = Uint8Array.from({ length: 700 }, (_, i) => (i * 31) % 256);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', photo));
  const sha256 = [...digest].map((b) => b.toString(16).padStart(2, '0')).join('');
  await add('attachment_blobs', { sha256, bytes: photo });
  await add('attachments', { id: 'foto', ...w, transaction_id: power, sha256, name: 'recibo.webp', mime: 'image/webp', size: 700, created_at: T0 });
  // Las dos ventas del mismo día: las partes de una división comparten cuenta, fecha y sentido.
  const sale2 = (await tx.get<{ id: string }>("SELECT id FROM transactions WHERE description = 'Venta' ORDER BY seq DESC LIMIT 1"))!.id;
  await add('transaction_groups', { transaction_id: sale, group_id: 'compra', created_at: T0 });
  await add('transaction_groups', { transaction_id: sale2, group_id: 'compra', created_at: T0 });
  await add('ledger_links', { ...w, source: 'option_out', source_id: s.oElectricidad, from_date: '2026-06-01', ledger_account_id: 'equipo' });
  await add('ledger_notes', { ledger_account_id: 'equipo', period: '2026-05', text: 'Nevera del local', ...at });
  await add('option_taxes', { option_id: s.oElectricidad, direction: 'out', tax_id: 'itbis' });
  await add('option_fiscal', { option_id: s.oElectricidad, purchase_type: 2, updated_at: T0 });
  await add('debt_entry_taxes', { debt_entry_id: 'cargo', tax_id: 'itbis', base_minor: 1000, amount_minor: 180 });
  await add('fiscal_profiles', { ...w, person: 'natural', regime: 'ordinary', tax_id_kind: 'rnc', tax_id: '101000000', ...at });
  await add('invoices', { id: 'nota', kind: 'credit_note', related_invoice_id: 'factura', ...paper });
  const voucher = { ...w, doc_date: '2026-05-06', report_month: '2026-05', contact_option_id: 'ana', ...at };
  await add('vouchers', { id: 'propio', side: 'issued', number: 'B0100000001', source: 'invoice', ...voucher });
  await add('vouchers', { id: 'ajeno', side: 'received', number: 'E310000000001', services_minor: 3856, purchase_type: 2, ...voucher });
  await add('voucher_links', { id: 'v1', voucher_id: 'propio', invoice_id: 'factura', created_at: T0 });
  await add('voucher_links', { id: 'v2', voucher_id: 'ajeno', transaction_id: power, created_at: T0 });
  await add('voucher_links', { id: 'v3', voucher_id: 'ajeno', debt_entry_id: 'cargo', created_at: T0 });
  await add('fiscal_sequences', { ...w, prefix: 'B01', from_number: 1, to_number: 50, next_number: 2, ...at });
  await add('filings', { id: 'envio', ...w, obligation: '606', period: '2026-05', status: 'filed', filed_at: '2026-06-10', content_hash: 'abc', created_at: T0 });
  await add('questions', { id: 'duda', ...w, text: '¿De qué fue esto?', asked_at: T0 });
  await add('question_items', { question_id: 'duda', transaction_id: power });
  // Esquema 6: el dinero de cada día.
  await add('accounts', { id: 'visa', ...w, name: 'Visa', type: 'card', ...at });
  await add('card_terms', { account_id: 'visa', closing_day: 20, due_day: 14, ...at });
  await add('schedules', { id: 'netflix', ...w, kind: 'expense', account_id: 'visa', amount_minor: 69500, description: 'Netflix', freq: 'month', days: '[10]', start_date: '2026-05-10', ...at });
  await add('subscriptions', { schedule_id: 'netflix', trial_ends_on: '2026-05-09', ...at });
  await add('accounts', { id: 'dinero_san', ...w, name: 'San del trabajo', type: 'other', held_for: 'san', ...at });
  await add('sans', { id: 'san', ...w, account_id: 'dinero_san', name: 'San del trabajo', holder_option_id: 'ana', organizer: 1, quota_minor: 200000, numbers: 10, mine: '[4]', freq: 'month', days: '[15,31]', start_date: '2026-05-15', ...at });
  await add('san_members', { san_id: 'san', number: 1, name: 'Luis', updated_at: T0 });
  await add('san_payments', { san_id: 'san', round: 1, number: 1, paid_on: '2026-05-15', updated_at: T0 });
  return { photo, sha256 };
}

const PK: Record<string, string> = {
  workspaces: 'id',
  accounts: 'id',
  batches: 'id',
  fields: 'id',
  field_options: 'id',
  transactions: 'id',
  transaction_field_values: 'transaction_id, field_id',
  saved_views: 'id',
  audit_log: 'id',
  audit_log_changes: 'action_id, ord',
  settings: 'scope_id, key',
  debts: 'id',
  debt_entries: 'id',
  schedules: 'id',
  schedule_field_values: 'schedule_id, field_id',
  schedule_occurrences: 'schedule_id, due_date',
  audit_chain: 'scope, pos',
  audit_seals: 'action_id, transaction_id',
  period_closings: 'id',
  cash_counts: 'id',
  signal_reviews: 'id',
  verification_codes: 'id',
  contacts: 'option_id',
  taxes: 'id',
  transaction_taxes: 'transaction_id, tax_id',
  invoices: 'id',
  invoice_lines: 'invoice_id, ord',
  invoice_payments: 'invoice_id, debt_entry_id',
  statements: 'id',
  statement_lines: 'id',
  statement_items: 'transaction_id',
  ledger_accounts: 'id',
  ledger_links: 'workspace_id, source, source_id, from_date',
  journal_entries: 'id',
  journal_lines: 'entry_id, ord',
  budget_lines: 'id',
  goals: 'id',
  goal_moves: 'id',
  attachment_blobs: 'sha256',
  attachments: 'id',
  transaction_groups: 'transaction_id',
  option_taxes: 'option_id, direction, tax_id',
  option_fiscal: 'option_id',
  debt_entry_taxes: 'debt_entry_id, tax_id',
  fiscal_profiles: 'workspace_id, from_date',
  vouchers: 'id',
  voucher_links: 'id',
  fiscal_sequences: 'workspace_id, prefix, from_number',
  filings: 'id',
  questions: 'id',
  question_items: 'question_id, transaction_id',
  ledger_notes: 'ledger_account_id, period',
  subscriptions: 'schedule_id',
  card_terms: 'account_id',
  sans: 'id',
  san_members: 'san_id, number',
  san_payments: 'san_id, round, number',
};

/** Todas las filas respaldables (sin claves sys.* ni la acción backup_restore que añade la restauración). */
async function dump(tx: SqlExecutor, opts: { skipRestoreAction?: boolean } = {}): Promise<Record<string, Row[]>> {
  const out: Record<string, Row[]> = {};
  for (const table of BACKUP_TABLES) {
    let where = '';
    if (table === 'settings') where = "WHERE key NOT LIKE 'sys.%'";
    if (table === 'audit_log' && opts.skipRestoreAction) where = "WHERE action <> 'backup_restore'";
    if (table === 'audit_log_changes' && opts.skipRestoreAction) {
      where = "WHERE action_id NOT IN (SELECT id FROM audit_log WHERE action = 'backup_restore')";
    }
    if (table === 'audit_chain' && opts.skipRestoreAction) {
      where = "WHERE scope <> ''"; // restaurar deja su acción en la cadena de la instalación
    }
    out[table] = await tx.all(`SELECT * FROM ${table} ${where} ORDER BY ${PK[table]}`);
  }
  return out;
}

function coreDeps(t: TestCuadra, events: ChangeEvent[] = []): CoreDeps {
  const bus = createEventBus();
  bus.subscribe((e) => events.push(e));
  return { driver: t.driver, clock: t.clock, ids: t.ids, events: bus, audit: createAuditWriter(t), locale: 'es-DO' };
}

async function setup(opts: { copies?: CopyStore } = {}): Promise<{
  backup: BackupService;
  s: Seed;
  events: ChangeEvent[];
}> {
  h = await createTestCuadra();
  const s = await h.driver.transaction(seed);
  const events: ChangeEvent[] = [];
  const backup = createBackupService(coreDeps(h, events), {
    ...(opts.copies ? { copies: opts.copies } : {}),
    encryption: { iterations: 1000 },
  });
  return { backup, s, events };
}

async function expectCode(p: Promise<unknown>, code: string): Promise<void> {
  try {
    await p;
  } catch (e) {
    expect((e as { code?: string }).code).toBe(code);
    return;
  }
  throw new Error(`se esperaba ${code}`);
}

describe('backup', () => {
  it('exportar y restaurar deja las mismas filas en todas las tablas respaldadas', async () => {
    const { backup, s } = await setup();
    const before = await h!.driver.transaction((tx) => dump(tx));
    const out = await backup.export({ scope: 'all' });
    expect(out.verified).toBe(true);
    expect(out.encrypted).toBe(false);
    expect(out.suggestedName).toBe('cuadra-2026-06-15.cuadra.zip');
    expect(out.counts.transactions).toBe(8);
    expect(out.counts.settings).toBe(2); // sys.auth no sale del equipo
    const text = await out.blob.text(); // sin comprimir: lo de dentro se lee tal cual
    expect(text).toContain('"format":"cuadra-backup"');
    expect(text).not.toContain('secreto');
    expect(out.bytes).toBe(out.blob.size);

    // Cambios posteriores: un espacio nuevo, un nombre cambiado y una opción nueva.
    await h!.driver.transaction(async (tx) => {
      await tx.run("INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('x', 'Otro', ?, ?)", [T0, T0]);
      await tx.run("UPDATE accounts SET name = 'Caja chica' WHERE id = ?", [s.cash]);
      await tx.run("INSERT INTO field_options (id, field_id, label, created_at, updated_at) VALUES ('o', ?, 'Nueva', ?, ?)", [s.fCat, T0, T0]);
    });

    const result = await backup.restoreAll(out.blob, { confirm: true });
    expect(result).toMatchObject({ workspaces: 2, transactions: 8 });
    const after = await h!.driver.transaction((tx) => dump(tx, { skipRestoreAction: true }));
    expect(after).toEqual(before);
    // Las claves sys.* de la instalación se conservan; el modo mantenimiento no queda puesto.
    const sys = await h!.driver.all("SELECT key FROM settings WHERE key LIKE 'sys.%' ORDER BY key");
    expect(sys.map((r) => r['key'])).toContain('sys.auth');
    expect(sys.map((r) => r['key'])).not.toContain('sys.maintenance');
    const fk = await h!.driver.all('PRAGMA foreign_key_check');
    expect(fk).toEqual([]);
  });

  it('restaura igual cuando las filas no llenan bloques exactos y no manda una sentencia por fila', async () => {
    const { backup, s } = await setup();
    const extra = 1_037;
    await h!.driver.transaction(async (tx) => {
      const { next_seq: from } = (await tx.get<{ next_seq: number }>('SELECT next_seq FROM accounts WHERE id = ?', [s.cash]))!;
      await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [T0]);
      await tx.run('UPDATE accounts SET next_seq = ? WHERE id = ?', [from + extra, s.cash]);
      await tx.runMany(
        `INSERT INTO transactions (id, workspace_id, account_id, seq, kind, direction, amount_minor, date, description, recorded_at, updated_at)
         VALUES (?, ?, ?, ?, 'income', 'in', ?, '2026-06-02', ?, ?, ?)`,
        Array.from({ length: extra }, (_, i) => [
          `01900000-0000-7000-9000-${String(i).padStart(12, '0')}`, s.wsA, s.cash, from + i, 100 + i, `Venta ${i}`, T0, T0,
        ]),
      );
      await tx.run("DELETE FROM settings WHERE key = 'sys.maintenance'");
    });
    const before = await h!.driver.transaction((tx) => dump(tx));
    const out = await backup.export({ scope: 'all' });

    // Cada fila en su propia sentencia hacía que restaurar un libro grande tardara minutos (docs/RENDIMIENTO.md).
    const inserts = { sentences: 0 };
    const transaction = h!.driver.transaction.bind(h!.driver);
    h!.driver.transaction = (fn) =>
      transaction((tx) =>
        fn({
          ...tx,
          run: (sql, params) => {
            if (sql.startsWith('INSERT INTO transactions ')) inserts.sentences += 1;
            return tx.run(sql, params);
          },
          runMany: (sql, rows) => {
            if (sql.startsWith('INSERT INTO transactions ')) inserts.sentences += rows.length;
            return tx.runMany(sql, rows);
          },
        }),
      );
    await backup.restoreAll(out.blob, { confirm: true });
    h!.driver.transaction = transaction;

    expect(inserts.sentences).toBeGreaterThan(0);
    expect(inserts.sentences).toBeLessThan(extra / 50);
    expect(await h!.driver.transaction((tx) => dump(tx, { skipRestoreAction: true }))).toEqual(before);
  });

  it('las claves auth.* no salen en el respaldo y restaurar conserva la contraseña del equipo', async () => {
    const { backup } = await setup();
    const auth = createAuthService(coreDeps(h!), { hashIterations: 1000, encryptionIterations: 1000 });
    await auth.setup({ profileName: 'Ana', password: 'clave-del-equipo' });
    const out = await backup.export({ scope: 'all' });
    const stored = await h!.driver.get<{ value: string }>("SELECT value FROM settings WHERE key = 'auth.passwordHash'");
    expect(stored).toBeDefined();
    expect(await out.blob.text()).not.toContain(JSON.parse(stored!.value).hash ?? stored!.value);
    const exported = (await backupFile(out.blob)).tables.settings;
    const keyAt = exported.columns.indexOf('key');
    expect(exported.rows.some((r) => String(r[keyAt]).startsWith('auth.'))).toBe(false);

    // Un archivo manipulado que sí trae auth.* tampoco las impone al restaurar.
    const forged = await rewriteBackup(out.blob, (f) => {
      const t = f.tables.settings;
      const row = t.columns.map((c) => (c === 'scope_id' ? '' : c === 'key' ? 'auth.passwordHash' : c === 'value' ? '"ajeno"' : T0));
      t.rows.push(row);
      f.counts.settings = t.rows.length;
    });
    await backup.restoreAll(forged, { confirm: true });
    const hash = await h!.driver.get<{ value: string }>("SELECT value FROM settings WHERE key = 'auth.passwordHash'");
    expect(hash?.value).not.toBe('"ajeno"');
    auth.lock();
    await auth.unlock('clave-del-equipo');
    expect((await auth.status()).locked).toBe(false);
  });

  it('checksum alterado → backup_checksum', async () => {
    const { backup } = await setup();
    const { blob } = await backup.export({ scope: 'all' });
    const file = await backupFile(blob);
    const tx = file.tables.transactions;
    const amountAt = tx.columns.indexOf('amount_minor');
    tx.rows[0]![amountAt] = 1; // alguien "corrige" un monto a mano
    const tampered = await packBackup(file);
    const inspection = await backup.inspect(tampered);
    expect(inspection.ok).toBe(false);
    expect(inspection.error).toBe('backup_checksum');
    await expectCode(backup.restoreAll(tampered, { confirm: true }), 'backup_checksum');
  });

  it('respaldo con schemaVersion mayor → backup_from_newer_version', async () => {
    const { backup } = await setup();
    const { blob } = await backup.export({ scope: 'all' });
    const newer = await rewriteBackup(blob, (f) => {
      f.schemaVersion = 99;
    });
    const inspection = await backup.inspect(newer);
    expect(inspection).toMatchObject({ ok: false, error: 'backup_from_newer_version', schemaVersion: 99 });
    await expectCode(backup.restoreAll(newer, { confirm: true }), 'backup_from_newer_version');
    await expectCode(backup.importWorkspace(newer, 'cualquiera'), 'backup_from_newer_version');
  });

  it('importar un espacio suelto crea ids nuevos, conserva seq y no toca los existentes', async () => {
    const { backup, s, events } = await setup();
    const out = await backup.export({ scope: 'workspace', workspaceId: s.wsA });
    expect(await backupFile(out.blob)).toMatchObject({ scope: 'workspace', workspaceIds: [s.wsA], counts: { workspaces: 1, transactions: 7 } });
    expect(out.suggestedName).toBe('cuadra-colmado-la-esquina-2026-06-15.cuadra.zip');

    const before = await h!.driver.transaction((tx) => dump(tx));
    const m = await backup.importWorkspace(out.blob, s.wsA);
    const ws = m.value;
    expect(ws.id).not.toBe(s.wsA);
    expect(ws.name).toBe('Colmado La Esquina (2)');
    expect(m.auditActionId).not.toBeNull();
    expect(events.at(-1)).toMatchObject({ workspaceId: ws.id });

    // Lo previo, intacto (fila a fila).
    const after = await h!.driver.transaction((tx) => dump(tx));
    for (const table of BACKUP_TABLES) {
      for (const row of before[table]!) expect(after[table]).toContainEqual(row);
    }

    const oldTx = await h!.driver.all<{ account_id: string; seq: number; amount_minor: number; kind: string; id: string }>(
      'SELECT a.name AS account_id, t.seq, t.amount_minor, t.kind, t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.workspace_id = ? ORDER BY a.name, t.seq',
      [s.wsA],
    );
    const newTx = await h!.driver.all<{ account_id: string; seq: number; amount_minor: number; kind: string; id: string }>(
      'SELECT a.name AS account_id, t.seq, t.amount_minor, t.kind, t.id FROM transactions t JOIN accounts a ON a.id = t.account_id WHERE t.workspace_id = ? ORDER BY a.name, t.seq',
      [ws.id],
    );
    expect(newTx.map(({ id: _id, ...r }) => r)).toEqual(oldTx.map(({ id: _id, ...r }) => r));
    const oldIds = new Set(oldTx.map((r) => r.id));
    expect(newTx.some((r) => oldIds.has(r.id))).toBe(false);

    // next_seq consistente: el siguiente seq reservado sigue la serie.
    const accounts = await h!.driver.all<{ id: string; name: string; next_seq: number }>(
      'SELECT id, name, next_seq FROM accounts WHERE workspace_id = ? ORDER BY name',
      [ws.id],
    );
    expect(accounts.map((a) => [a.name, a.next_seq])).toEqual([['Banco', 2], ['Caja', 7]]);

    // Transferencia enlazada en el espacio nuevo, con grupo nuevo.
    const sides = await h!.driver.all<{ transfer_group_id: string; direction: string }>(
      "SELECT transfer_group_id, direction FROM transactions WHERE workspace_id = ? AND kind = 'transfer'",
      [ws.id],
    );
    expect(sides).toHaveLength(2);
    expect(sides[0]!.transfer_group_id).toBe(sides[1]!.transfer_group_id);
    expect(sides[0]!.transfer_group_id).not.toBe(s.transferGroup);

    // Fusión, vista guardada, historial y ajustes del espacio apuntan a los ids nuevos.
    const merged = await h!.driver.get<{ merged_into_id: string; target_label: string }>(
      `SELECT o.merged_into_id, t.label AS target_label FROM field_options o JOIN field_options t ON t.id = o.merged_into_id
       JOIN fields f ON f.id = o.field_id WHERE f.workspace_id = ? AND o.label = 'Luz'`,
      [ws.id],
    );
    expect(merged?.target_label).toBe('Electricidad');
    const view = await h!.driver.get<{ recipe: string }>('SELECT recipe FROM saved_views WHERE workspace_id = ?', [ws.id]);
    const newCash = accounts.find((a) => a.name === 'Caja')!.id;
    expect(view!.recipe).toContain(newCash);
    expect(view!.recipe).not.toContain(s.cash);
    expect(view!.recipe).not.toContain(s.fCat);
    const change = await h!.driver.get<{ path: string; new_value: string }>(
      'SELECT c.path, c.new_value FROM audit_log_changes c JOIN audit_log l ON l.id = c.action_id WHERE l.workspace_id = ?',
      [ws.id],
    );
    expect(change!.path.startsWith('field:')).toBe(true);
    expect(change!.path).not.toContain(s.fCat);
    expect(change!.new_value).not.toContain(s.oElectricidad);
    const wsSetting = await h!.driver.get<{ value: string }>(
      "SELECT value FROM settings WHERE scope_id = ? AND key = 'capture.lastAccountId'",
      [ws.id],
    );
    expect(JSON.parse(wsSetting!.value)).toBe(newCash);
    const imported = await h!.driver.get<{ action: string; entity_id: string }>(
      "SELECT action, entity_id FROM audit_log WHERE action = 'workspace_import'",
    );
    expect(imported).toEqual({ action: 'workspace_import', entity_id: ws.id });
    expect(await h!.driver.all('PRAGMA foreign_key_check')).toEqual([]);
    expect(await h!.driver.get("SELECT 1 FROM settings WHERE key = 'sys.maintenance'")).toBeUndefined();

    // Con rename y desde un respaldo completo.
    const all = await backup.export({ scope: 'all' });
    const again = await backup.importWorkspace(all.blob, s.wsB, { rename: 'Personal (copia)' });
    expect(again.value.name).toBe('Personal (copia)');
    await expectCode(backup.importWorkspace(all.blob, 'no-existe'), 'not_found');
  });

  it('restaurar todo guarda antes una copia y escribe backup_restore', async () => {
    const { backup, s, events } = await setup();
    const out = await backup.export({ scope: 'all' });
    await h!.driver.run("UPDATE workspaces SET name = 'Cambiado' WHERE id = ?", [s.wsA]);

    const { copy } = await backup.restoreAll(out.blob, { confirm: true });
    expect(copy).toMatchObject({ reason: 'restore', createdAt: '2026-06-15T12:00:00.000Z', workspaces: 2, transactions: 8 });
    expect(await backup.copies()).toEqual([copy]);
    // La copia es el estado de justo antes, con el nombre cambiado.
    const kept = await backup.copyFile(copy.id);
    expect(kept.size).toBe(copy.bytes);
    expect(await kept.text()).toContain('Cambiado');

    const ws = await h!.driver.get<{ name: string }>('SELECT name FROM workspaces WHERE id = ?', [s.wsA]);
    expect(ws?.name).toBe('Colmado La Esquina');
    const restored = await h!.driver.all<{ action: string; entity_type: string; workspace_id: string | null; params: string }>(
      "SELECT action, entity_type, workspace_id, params FROM audit_log WHERE action = 'backup_restore'",
    );
    expect(restored).toHaveLength(1);
    expect(restored[0]).toMatchObject({ entity_type: 'installation', workspace_id: null });
    expect(JSON.parse(restored[0]!.params)).toMatchObject({ workspaces: 2, transactions: 8, copyId: copy.id });
    expect(events.at(-1)?.reason).toBe('backup.restore');
  });

  it('una restauración que rompe claves foráneas hace ROLLBACK y no deja el modo mantenimiento', async () => {
    const { backup, s } = await setup();
    const out = await backup.export({ scope: 'all' });
    const broken = await rewriteBackup(out.blob, (f) => {
      const t = f.tables.transaction_field_values;
      t.rows[0]![t.columns.indexOf('value_option_id')] = '01900000-0000-7000-8000-000000000404';
    });
    await h!.driver.run("UPDATE workspaces SET name = 'Cambiado' WHERE id = ?", [s.wsA]);
    await expectCode(backup.restoreAll(broken, { confirm: true }), 'backup_invalid');
    // Clave foránea rota sin trigger que la cace antes: la detecta PRAGMA foreign_key_check.
    const dangling = await rewriteBackup(out.blob, (f) => {
      const t = f.tables.transactions;
      t.rows[0]![t.columns.indexOf('batch_id')] = '01900000-0000-7000-8000-000000000405';
    });
    try {
      await backup.restoreAll(dangling, { confirm: true });
      throw new Error('debía fallar');
    } catch (e) {
      expect(isDomainError(e, 'backup_invalid')).toBe(true);
      expect((e as { details?: { reason?: string } }).details?.reason).toBe('foreign_keys');
    }
    const ws = await h!.driver.get<{ name: string }>('SELECT name FROM workspaces WHERE id = ?', [s.wsA]);
    expect(ws?.name).toBe('Cambiado');
    expect(await h!.driver.get("SELECT 1 FROM settings WHERE key = 'sys.maintenance'")).toBeUndefined();
  });

  it('restoreAll rechaza un respaldo de un solo espacio y exige confirmación', async () => {
    const { backup, s } = await setup();
    const one = await backup.export({ scope: 'workspace', workspaceId: s.wsA });
    await expectCode(backup.restoreAll(one.blob, { confirm: true }), 'backup_invalid');
    const all = await backup.export({ scope: 'all' });
    await expectCode(backup.restoreAll(all.blob, { confirm: false as unknown as true }), 'confirmation_mismatch');
    await expectCode(backup.export({ scope: 'workspace', workspaceId: 'no-existe' }), 'not_found');
  });

  it('respaldo cifrado: inspect pide contraseña, la incorrecta falla y la buena restaura', async () => {
    const { backup, s } = await setup();
    const out = await backup.export({ scope: 'all', password: 'clave segura' });
    expect(out.encrypted).toBe(true);
    expect(out.verified).toBe(true);
    expect(out.suggestedName).toBe('cuadra-2026-06-15.cuadra');
    expect(await out.blob.text()).toMatch(/^\{"format":"cuadra-encrypted"/);
    expect(await out.blob.text()).not.toContain('Colmado');

    const locked = await backup.inspect(out.blob);
    expect(locked).toMatchObject({ ok: false, encrypted: true, error: 'password_required' });
    const wrong = await backup.inspect(out.blob, { password: 'otra' });
    expect(wrong).toMatchObject({ ok: false, encrypted: true, error: 'wrong_password' });
    const open = await backup.inspect(out.blob, { password: 'clave segura' });
    expect(open).toMatchObject({ ok: true, encrypted: true, scope: 'all', formatVersion: 2, schemaVersion: LATEST_SCHEMA_VERSION, needsUpgrade: false });
    expect(open.workspaces).toEqual([
      { id: s.wsA, name: 'Colmado La Esquina', transactions: 7, accounts: 2 },
      { id: s.wsB, name: 'Finanzas personales', transactions: 1, accounts: 1 },
    ]);

    await expectCode(backup.restoreAll(out.blob, { confirm: true }), 'password_required');
    await expectCode(backup.restoreAll(out.blob, { confirm: true, password: 'otra' }), 'wrong_password');
    await h!.driver.run("UPDATE workspaces SET name = 'Cambiado' WHERE id = ?", [s.wsA]);
    await backup.restoreAll(out.blob, { confirm: true, password: 'clave segura' });
    const ws = await h!.driver.get<{ name: string }>('SELECT name FROM workspaces WHERE id = ?', [s.wsA]);
    expect(ws?.name).toBe('Colmado La Esquina');
    const m = await backup.importWorkspace(out.blob, s.wsB, { password: 'clave segura' });
    expect(m.value.name).toBe('Finanzas personales (2)');
  });

  it('un sobre cifrado que no contiene un respaldo → backup_invalid', async () => {
    const { backup } = await setup();
    const env = await encryptText('x', 'no soy json', { iterations: 1000 });
    const r = await backup.inspect(JSON.stringify(env), { password: 'x' });
    expect(r).toMatchObject({ ok: false, encrypted: true, error: 'backup_invalid' });
  });

  it('inspect no escribe nada y rechaza archivos que no son respaldos', async () => {
    const { backup } = await setup();
    const before = await h!.driver.transaction((tx) => dump(tx));
    for (const bad of ['', 'hola', '{}', '[]', JSON.stringify({ format: 'cuadra-backup', formatVersion: 1 })]) {
      const r = await backup.inspect(bad);
      expect(r.ok).toBe(false);
      expect(r.error).toBe('backup_invalid');
    }
    const out = await backup.export({ scope: 'all' });
    const r = await backup.inspect(out.blob);
    expect(r).toMatchObject({ ok: true, encrypted: false, appVersion: APP_VERSION, createdAt: '2026-06-15T12:00:00.000Z' });
    expect(await h!.driver.transaction((tx) => dump(tx))).toEqual(before);
    // Conteos que no cuadran con las filas también invalidan.
    const lying = await rewriteBackup(out.blob, (f) => {
      f.counts.transactions = 3;
    });
    expect((await backup.inspect(lying)).error).toBe('backup_invalid');
  });

  it('markVerified guarda backup.lastVerifiedAt', async () => {
    const { backup } = await setup();
    await backup.markVerified();
    const row = await h!.driver.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = '' AND key = 'backup.lastVerifiedAt'");
    expect(JSON.parse(row!.value)).toBe('2026-06-15T12:00:00.000Z');
    await backup.markVerified('2026-06-20T08:00:00.000Z');
    const again = await h!.driver.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = '' AND key = 'backup.lastVerifiedAt'");
    expect(JSON.parse(again!.value)).toBe('2026-06-20T08:00:00.000Z');
  });
  it('backup.lastVerifiedAt es local: no viaja en el respaldo y restaurar no lo pisa', async () => {
    const { backup } = await setup();
    await backup.markVerified('2026-06-01T08:00:00.000Z');
    const out = await backup.export({ scope: 'all' });
    expect(JSON.stringify((await backupFile(out.blob)).tables.settings)).not.toContain('backup.lastVerifiedAt');
    await backup.markVerified('2026-06-14T08:00:00.000Z');
    await backup.restoreAll(out.blob, { confirm: true });
    const row = await h!.driver.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = '' AND key = 'backup.lastVerifiedAt'");
    expect(JSON.parse(row!.value)).toBe('2026-06-14T08:00:00.000Z');
  });

  it('un respaldo cifrado de un espacio no lleva el nombre del espacio en el nombre sugerido', async () => {
    const { backup, s } = await setup();
    const out = await backup.export({ scope: 'workspace', workspaceId: s.wsA, password: 'clave segura' });
    expect(out.suggestedName).toBe('cuadra-2026-06-15.cuadra');
  });
});

/** Tablas que solo usa la contabilidad: `seedBooks` pone algo en todas. */
const BOOK_TABLES = [
  'contacts', 'taxes', 'transaction_taxes', 'invoices', 'invoice_lines', 'invoice_payments', 'statements', 'statement_lines',
  'statement_items', 'ledger_accounts', 'ledger_links', 'journal_entries', 'journal_lines', 'budget_lines', 'goals', 'goal_moves',
  'attachments', 'transaction_groups', 'option_taxes', 'option_fiscal', 'debt_entry_taxes', 'fiscal_profiles', 'vouchers',
  'voucher_links', 'fiscal_sequences', 'filings', 'questions', 'question_items', 'ledger_notes',
  'subscriptions', 'card_terms', 'sans', 'san_members', 'san_payments',
] as const;

describe('backup de la contabilidad', () => {
  async function withBooks() {
    const { backup, s } = await setup();
    const photo = await h!.driver.transaction((tx) => seedBooks(tx, s));
    return { backup, s, ...photo };
  }

  it('facturas, conciliaciones, asientos y fotos vuelven idénticos', async () => {
    const { backup, sha256, photo } = await withBooks();
    const before = await h!.driver.transaction((tx) => dump(tx));
    for (const table of BOOK_TABLES) expect(before[table]!.length, table).toBeGreaterThan(0);
    const out = await backup.export({ scope: 'all' });
    expect(out.verified).toBe(true);
    await backup.restoreAll(out.blob, { confirm: true });
    expect(await h!.driver.transaction((tx) => dump(tx, { skipRestoreAction: true }))).toEqual(before);
    const blob = await h!.driver.get<{ bytes: Uint8Array }>('SELECT bytes FROM attachment_blobs WHERE sha256 = ?', [sha256]);
    expect(new Uint8Array(blob!.bytes)).toEqual(photo);
    expect(await h!.driver.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('importado como espacio nuevo, todo queda enlazado dentro del espacio nuevo y la foto no se duplica', async () => {
    const { backup, s } = await withBooks();
    const out = await backup.export({ scope: 'workspace', workspaceId: s.wsA });
    const ws = (await backup.importWorkspace(out.blob, s.wsA)).value.id;
    expect(await h!.driver.all('PRAGMA foreign_key_check')).toEqual([]);
    const before = await backupFile(out.blob);
    const after = await backupFile((await backup.export({ scope: 'workspace', workspaceId: ws })).blob);
    for (const table of BOOK_TABLES) expect(after.counts[table], table).toBe(before.counts[table]);
    expect(await h!.driver.get('SELECT count(*) AS n FROM attachment_blobs')).toEqual({ n: 1 });
    // Ningún id del original sobrevive en el espacio importado, ni siquiera en los enlaces sin clave foránea.
    const text = JSON.stringify(BOOK_TABLES.map((t) => after.tables[t]));
    for (const id of [s.wsA, s.cash, s.oElectricidad, 'factura', 'cotiza', 'cargo', 'abono', 'estado', 'linea', 'gasto', 'compra', 'nevera', 'itbis', 'propio', 'ajeno', 'v1', 'envio', 'duda']) {
      expect(text, id).not.toContain(`"${id}"`);
    }
  });

  it('un respaldo de esquema 4 se restaura: los enlaces contables valen desde siempre y lo nuevo llega vacío', async () => {
    const { backup } = await withBooks();
    const out = await backup.export({ scope: 'all' });
    // El mismo libro como lo habría escrito la versión anterior: sin las tablas ni las columnas de la 005.
    const old = await legacyBackup(out.blob, (f) => {
      const links = f.tables.ledger_links;
      links.rows = links.rows.filter((r) => r[links.columns.indexOf('from_date')] === '1000-01-01');
      const invoices = f.tables.invoices;
      invoices.rows = invoices.rows.filter((r) => r[invoices.columns.indexOf('kind')] !== 'credit_note');
      dropColumn(f, 'ledger_links', 'from_date');
      dropColumn(f, 'taxes', 'valid_from');
      dropColumn(f, 'taxes', 'valid_to');
      dropColumn(f, 'invoices', 'related_invoice_id');
      const known = backupTablesOf(4);
      for (const table of BACKUP_TABLES) {
        if (known.includes(table)) f.counts[table] = f.tables[table].rows.length;
        else {
          delete (f.tables as Partial<BackupFile['tables']>)[table];
          delete (f.counts as Partial<BackupFile['counts']>)[table];
        }
      }
      f.schemaVersion = 4;
    });
    expect(await backup.inspect(old)).toMatchObject({ ok: true, needsUpgrade: true, schemaVersion: 4 });
    await backup.restoreAll(old, { confirm: true });
    expect(await h!.driver.all('SELECT DISTINCT from_date FROM ledger_links')).toEqual([{ from_date: '1000-01-01' }]);
    expect(await h!.driver.get('SELECT count(*) AS n FROM ledger_links')).toEqual({ n: 2 });
    expect(await h!.driver.get('SELECT valid_from, valid_to FROM taxes')).toEqual({ valid_from: null, valid_to: null });
    expect(await h!.driver.get('SELECT count(*) AS n FROM transaction_groups')).toEqual({ n: 2 });
    expect(await h!.driver.get('SELECT count(*) AS n FROM vouchers')).toEqual({ n: 0 });
    expect(await h!.driver.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('borrar el espacio se lleva todas sus filas, también las que se enlazan entre sí', async () => {
    const { s } = await withBooks();
    await h!.cuadra.workspaces.purge(s.wsA, 'Colmado La Esquina');
    const left = await h!.driver.transaction((tx) => dump(tx));
    for (const table of BOOK_TABLES) expect(left[table], table).toEqual([]);
    expect(await h!.driver.all('PRAGMA foreign_key_check')).toEqual([]);
  });

  it('una foto alterada en el archivo no entra aunque el checksum cuadre', async () => {
    const { backup } = await withBooks();
    const out = await backup.export({ scope: 'all' });
    const bad = await legacyBackup(out.blob, (f) => {
      f.tables.attachment_blobs.rows[0]![1] = btoa('otra foto');
    });
    await expectCode(backup.restoreAll(bad, { confirm: true }), 'backup_invalid');
    expect((await backup.inspect(bad)).error).toBe('backup_invalid');
    const swapped = await rewriteBackup(out.blob, (_, photos) => {
      for (const name of photos.keys()) photos.set(name, new TextEncoder().encode('otra foto'));
    });
    await expectCode(backup.restoreAll(swapped, { confirm: true }), 'backup_invalid');
    expect((await backup.inspect(swapped)).error).toBe('backup_invalid');
  });

  it('las fotos van en su propio archivo, con su huella por nombre, y se leen de una en una', async () => {
    const { backup, sha256, photo } = await withBooks();
    const out = await backup.export({ scope: 'all' });
    const { file, photos } = await unpackBackup(out.blob);
    expect([...photos.keys()]).toEqual([`fotos/${sha256}.bin`]);
    expect([...photos.values()]).toEqual([photo]);
    expect(file.formatVersion).toBe(2);
    expect(file.tables.attachment_blobs).toEqual({ columns: ['sha256'], rows: [[sha256]] });
  });

  it('fotos de menos, de más, repetidas o enormes → backup_invalid', async () => {
    const { backup, sha256, photo } = await withBooks();
    const out = await backup.export({ scope: 'all' });
    const cases: Record<string, Parameters<typeof rewriteBackup>[1]> = {
      falta: (_, photos) => photos.clear(),
      sobra: (_, photos) => photos.set(`fotos/${'0'.repeat(64)}.jpg`, photo),
      repetida: (_, photos) => photos.set(`fotos/${sha256}.jpg`, photo),
      enorme: (_, photos) => photos.set(`fotos/${sha256}.bin`, new Uint8Array(8 * 1024 * 1024 + 1)),
      'dos filas': (f) => {
        f.tables.attachment_blobs.rows.push([sha256]);
        f.counts.attachment_blobs = 2;
      },
      'otra ruta': (_, photos) => photos.set('../fuera.jpg', photo),
      'dice ser del formato 1': (f) => {
        f.formatVersion = 1;
      },
    };
    for (const [label, change] of Object.entries(cases)) {
      const bad = await rewriteBackup(out.blob, change);
      expect((await backup.inspect(bad)).error, label).toBe('backup_invalid');
      await expectCode(backup.restoreAll(bad, { confirm: true }), 'backup_invalid');
    }
    expect(await backup.copies()).toEqual(expect.any(Array));
  });

  it('un respaldo de formato 1, suelto o en su sobre cifrado, se abre con sus fotos', async () => {
    const { backup, sha256, photo } = await withBooks();
    const before = await h!.driver.transaction((tx) => dump(tx));
    const text = await legacyBackup((await backup.export({ scope: 'all' })).blob);
    const sealed = JSON.stringify(await encryptText('clave vieja', text, { iterations: 1000 }));
    expect(await backup.inspect(text)).toMatchObject({ ok: true, formatVersion: 1, needsUpgrade: true });
    expect(await backup.inspect(new Blob([sealed]))).toMatchObject({ ok: false, encrypted: true, error: 'password_required' });
    for (const [input, password] of [[text, undefined], [new Blob([text]), undefined], [new Blob([sealed]), 'clave vieja']] as const) {
      await h!.driver.transaction(async (tx) => {
        await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', 'true', ?)", [T0]);
        await tx.run('DELETE FROM attachments');
        await tx.run('DELETE FROM attachment_blobs');
        await tx.run("DELETE FROM settings WHERE key = 'sys.maintenance'");
      });
      await backup.restoreAll(input, { confirm: true, ...(password === undefined ? {} : { password }) });
      const after = await h!.driver.transaction((tx) => dump(tx));
      for (const table of ['transactions', ...BOOK_TABLES]) expect(after[table], table).toEqual(before[table]);
      const blob = await h!.driver.get<{ bytes: Uint8Array }>('SELECT bytes FROM attachment_blobs WHERE sha256 = ?', [sha256]);
      expect(new Uint8Array(blob!.bytes)).toEqual(photo);
    }
  });

  it('sin WebCrypto (http://<ip-lan>) también se exporta y se restaura', async () => {
    const { backup } = await withBooks();
    const real = Object.getOwnPropertyDescriptor(globalThis, 'crypto')!;
    Object.defineProperty(globalThis, 'crypto', { value: { getRandomValues: crypto.getRandomValues.bind(crypto) }, configurable: true });
    try {
      const out = await backup.export({ scope: 'all' });
      await backup.restoreAll(out.blob, { confirm: true });
      await expectCode(backup.export({ scope: 'all', password: 'clave' }), 'crypto_unavailable');
    } finally {
      Object.defineProperty(globalThis, 'crypto', real);
    }
  });
});

describe('copias de antes de reemplazar el libro', () => {
  const rename = (name: string, id: string) => h!.driver.run('UPDATE workspaces SET name = ? WHERE id = ?', [name, id]);
  const nameOf = async (id: string) => (await h!.driver.get<{ name: string }>('SELECT name FROM workspaces WHERE id = ?', [id]))?.name;

  it('se vuelve a una copia, y lo que había queda en otra', async () => {
    const { backup, s } = await setup();
    const out = await backup.export({ scope: 'all' });
    await rename('Lo de hoy', s.wsA);
    const { copy } = await backup.restoreAll(out.blob, { confirm: true });
    h!.clock.set('2026-06-16T09:30:00Z');
    await expectCode(backup.restoreCopy(copy.id, { confirm: false as unknown as true }), 'confirmation_mismatch');
    const back = await backup.restoreCopy(copy.id, { confirm: true });
    expect(await nameOf(s.wsA)).toBe('Lo de hoy');
    expect(back).toMatchObject({ workspaces: 2, transactions: 8 });
    expect((await backup.copies()).map((c) => c.id)).toEqual([back.copy.id, copy.id]);
    await backup.deleteCopy(copy.id);
    expect((await backup.copies()).map((c) => c.id)).toEqual([back.copy.id]);
    await expectCode(backup.restoreCopy(copy.id, { confirm: true }), 'not_found');
  });

  it('se guardan las últimas; la vieja sale cuando la restauración ya terminó, no antes', async () => {
    const store = createMemoryCopyStore();
    const { backup, s } = await setup({ copies: store });
    const out = await backup.export({ scope: 'all' });
    await store.save({ id: 'otro', createdAt: T0, reason: 'other_book', bytes: 1, workspaces: 1, transactions: 1 }, new Blob(['x']));
    const ids: string[] = [];
    for (let i = 0; i < MAX_COPIES + 2; i++) {
      h!.clock.set(`2026-06-${16 + i}T09:30:00Z`);
      ids.unshift((await backup.restoreAll(out.blob, { confirm: true })).copy.id);
    }
    expect((await backup.copies()).map((c) => c.id)).toEqual([...ids.slice(0, MAX_COPIES), 'otro']);
    const broken = await rewriteBackup(out.blob, (f) => {
      const t = f.tables.transactions;
      t.rows[0]![t.columns.indexOf('batch_id')] = 'no-existe';
    });
    await rename('Cambiado', s.wsA);
    await expectCode(backup.restoreAll(broken, { confirm: true }), 'backup_invalid');
    expect((await backup.copies()).map((c) => c.id)).toEqual(expect.arrayContaining(ids.slice(0, MAX_COPIES)));
    expect(await nameOf(s.wsA)).toBe('Cambiado');
  });

  it('si la copia no se puede guardar, o guardada no se puede leer, no se toca nada', async () => {
    const memory = createMemoryCopyStore();
    const failing: Record<string, CopyStore> = {
      'sin espacio': { ...memory, save: () => Promise.reject(new DOMException('lleno', 'QuotaExceededError')) },
      'se guardó cortada': { ...memory, open: async (id) => (await memory.open(id)).slice(0, 3000) },
      'se guardó otra cosa': { ...memory, open: async (id) => rewriteBackup(await memory.open(id), (f) => { f.tables.workspaces.rows[0]![1] = 'x'; }) },
    };
    for (const [label, copies] of Object.entries(failing)) {
      const { backup, s } = await setup({ copies });
      const out = await backup.export({ scope: 'all' });
      await rename('Cambiado', s.wsA);
      await expectCode(backup.restoreAll(out.blob, { confirm: true }), 'copy_failed');
      expect(await nameOf(s.wsA), label).toBe('Cambiado');
      expect(await memory.list(), label).toEqual([]);
      await h!.driver.close();
      h = undefined;
    }
  });

  it('la copia que la 0.1 dejó dentro del libro pasa a las demás, y solo sale de él si se guardó', async () => {
    const store = createMemoryCopyStore();
    const { backup, s } = await setup({ copies: store });
    const old = JSON.parse(await legacyBackup((await backup.export({ scope: 'all' })).blob)) as BackupFile;
    const put = () => h!.driver.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.backup.autoCopy', ?, ?)", [JSON.stringify({ name: 'x', createdAt: T0, backup: old }), T0]);
    const inside = async () => (await h!.driver.all("SELECT 1 FROM settings WHERE key = 'sys.backup.autoCopy'")).length;
    await put();
    const full = createBackupService(coreDeps(h!), { copies: { ...store, save: () => Promise.reject(new Error('lleno')) } });
    expect(await full.copies()).toEqual([]);
    expect(await inside()).toBe(1);
    const [copy] = await backup.copies();
    expect(copy).toMatchObject({ createdAt: T0, reason: 'restore', workspaces: 2, transactions: 8 });
    expect(await inside()).toBe(0);
    await rename('Cambiado', s.wsA);
    await backup.restoreCopy(copy!.id, { confirm: true });
    expect(await nameOf(s.wsA)).toBe('Colmado La Esquina');
  });
});

describe('backup-upgrades', () => {
  const base = (schemaVersion: number): BackupFile => ({
    format: 'cuadra-backup',
    formatVersion: 1,
    schemaVersion,
    appVersion: '0.0.1',
    createdAt: T0,
    scope: 'all',
    workspaceIds: ['w'],
    checksum: '',
    counts: Object.fromEntries(BACKUP_TABLES.map((t) => [t, 0])) as BackupFile['counts'],
    tables: Object.fromEntries(BACKUP_TABLES.map((t) => [t, { columns: ['id'], rows: [] }])) as unknown as BackupFile['tables'],
  });

  it('un respaldo de cada versión anterior llega a la actual con los upgraders de la app', () => {
    for (let from = 1; from <= LATEST_SCHEMA_VERSION; from++) {
      expect(upgradeBackup(base(from), LATEST_SCHEMA_VERSION).schemaVersion).toBe(LATEST_SCHEMA_VERSION);
    }
  });

  it('aplica en cadena los upgraders desde la versión del archivo hasta la actual', () => {
    const file = base(1);
    file.tables.accounts = { columns: ['id', 'name'], rows: [['a', 'Caja']] };
    file.counts.accounts = 1;
    const chain: BackupUpgrader[] = [
      {
        from: 1,
        to: 2,
        upgrade: (f) => {
          const t = f.tables.accounts;
          t.columns.push('icon');
          for (const r of t.rows) r.push('wallet');
          return f;
        },
      },
      {
        from: 2,
        to: 3,
        upgrade: (f) => {
          const t = f.tables.accounts;
          t.columns[t.columns.indexOf('name')] = 'title';
          return f;
        },
      },
    ];
    const up = upgradeBackup(file, 3, chain);
    expect(up.schemaVersion).toBe(3);
    expect(up.tables.accounts).toEqual({ columns: ['id', 'title', 'icon'], rows: [['a', 'Caja', 'wallet']] });
    expect(file.schemaVersion).toBe(1); // no muta la entrada
  });

  it('sin upgrader para un salto → backup_invalid; versión actual → sin cambios', () => {
    expect(upgradeBackup(base(1), 1).schemaVersion).toBe(1);
    try {
      upgradeBackup(base(1), 2, []);
      throw new Error('debía fallar');
    } catch (e) {
      expect(isDomainError(e, 'backup_invalid')).toBe(true);
    }
  });
});

describe('backup con los servicios reales', () => {
  it('un libro grande se restaura en tandas, y la copia previa no queda dentro del libro', async () => {
    h = await createTestCuadra();
    const c = h.cuadra;
    const ws = (await c.workspaces.create({ name: 'Grande' })).value;
    const caja = (await c.accounts.create({ workspaceId: ws.id, name: 'Caja' })).value;
    const nota = (await c.fields.create({ workspaceId: ws.id, label: 'Nota', type: 'text' })).value;

    // Cada ida al adaptador es un SAVEPOINT: con miles de filas dentro, SQLite tarda con el cuadrado de las filas.
    const calls: Array<{ sql: string; rows: number }> = [];
    const transaction = h.driver.transaction.bind(h.driver);
    h.driver.transaction = (fn) =>
      transaction((tx) =>
        fn({
          ...tx,
          run: (sql, params) => {
            calls.push({ sql: `${sql} ${JSON.stringify(params ?? [])}`, rows: 1 });
            return tx.run(sql, params);
          },
          runMany: (sql, rows) => {
            calls.push({ sql, rows: rows.length });
            return tx.runMany(sql, rows);
          },
        }),
      );
    const biggest = () => Math.max(...calls.map((x) => x.rows));

    const rows = Array.from({ length: 1_300 }, (_, i) => ({ amount: 100 + i, description: `Venta ${i}`, values: { [nota.id]: { type: 'text' as const, value: `n${i}` } } }));
    const saved = await c.batches.capture({ workspaceId: ws.id, accountId: caja.id, kind: 'income', date: '2026-05-01', rows });
    expect(saved).toMatchObject({ status: 'saved' });

    const out = await c.backup.export({ scope: 'all' });
    const before = await transaction((tx) => dump(tx));
    for (const round of ['primera', 'segunda']) {
      calls.length = 0;
      await c.backup.restoreAll(out.blob, { confirm: true });
      expect(biggest(), round).toBeLessThanOrEqual(ROWS_PER_TRIP);
      // Los triggers miran `settings` en cada fila: la copia no puede estar ahí.
      expect(calls.some((x) => x.sql.includes('INSERT INTO settings') && x.sql.length > 10_000 && !x.sql.includes('?, ?'))).toBe(false);
    }
    expect(await transaction((tx) => dump(tx, { skipRestoreAction: true }))).toEqual(before);
    expect(await c.backup.copies()).toHaveLength(2);
  });

  it('lo creado con los servicios sobrevive a exportar, restaurar e importar como espacio nuevo', async () => {
    h = await createTestCuadra();
    const c = h.cuadra;
    const ws = (await c.workspaces.create({ name: 'Taller' })).value;
    const caja = (await c.accounts.create({ workspaceId: ws.id, name: 'Caja', opening: { amountMinor: 50000, direction: 'in', date: '2026-01-01' } })).value;
    const banco = (await c.accounts.create({ workspaceId: ws.id, name: 'Banco' })).value;
    const cat = (await c.fields.create({ workspaceId: ws.id, label: 'Categoría', type: 'list', options: [{ label: 'Ventas' }, { label: 'Luz' }, { label: 'Electricidad' }] })).value;
    const [ventas, luz, elec] = cat.options;
    const sale = (await c.transactions.create({ accountId: caja.id, kind: 'income', amountMinor: 12345, date: '2026-05-01', description: 'Venta', values: { [cat.id]: { type: 'list', optionId: ventas!.id } } })).value;
    await c.transactions.create({ accountId: caja.id, kind: 'expense', amountMinor: 2000, date: '2026-05-02', description: 'Luz', values: { [cat.id]: { type: 'list', optionId: luz!.id } } });
    await c.transactions.createTransfer({ fromAccountId: caja.id, toAccountId: banco.id, amountMinor: 10000, date: '2026-05-03', description: 'Depósito' });
    await c.transactions.update(sale.id, { amountMinor: 12500 });
    await c.transactions.void(sale.id, 'repetida');
    await c.fields.mergeOptions(luz!.id, elec!.id);

    const backup = createBackupService(coreDeps(h));
    const before = await h.driver.transaction((tx) => dump(tx));
    const balances = await c.queries.balances(ws.id);
    const out = await backup.export({ scope: 'all' });
    await c.transactions.create({ accountId: caja.id, kind: 'expense', amountMinor: 1, date: '2026-05-04', description: 'Después' });
    await backup.restoreAll(out.blob, { confirm: true });
    expect(await h.driver.transaction((tx) => dump(tx, { skipRestoreAction: true }))).toEqual(before);
    expect(await c.queries.balances(ws.id)).toEqual(balances);

    const copy = (await backup.importWorkspace(out.blob, ws.id)).value;
    const copied = await c.queries.balances(copy.id);
    expect(copied.totalMinor).toBe(balances.totalMinor);
    expect(Object.values(copied.byAccount).sort()).toEqual(Object.values(balances.byAccount).sort());
    // Los servicios siguen funcionando sobre el espacio importado: seq continúa sin huecos.
    const accounts = await c.accounts.list(copy.id);
    const newCaja = accounts.find((a) => a.name === 'Caja')!;
    const next = (await c.transactions.create({ accountId: newCaja.id, kind: 'income', amountMinor: 100, date: '2026-06-01', description: 'Nueva' })).value;
    const oldNext = (await c.transactions.create({ accountId: caja.id, kind: 'income', amountMinor: 100, date: '2026-06-01', description: 'Nueva' })).value;
    expect(next.seq).toBe(oldNext.seq);
    const fields = await c.fields.list(copy.id, { includeInactive: true });
    const newLuz = fields[0]!.options.find((o) => o.label === 'Luz')!;
    expect(newLuz.active).toBe(false);
    expect(fields[0]!.options.find((o) => o.id === newLuz.mergedIntoId)?.label).toBe('Electricidad');
  });

  /** Un espacio con todo lo de «Por venir»: registrada, omitida, retenida, pausado, terminado, deuda con y sin movimiento. */
  async function upcoming(t: TestCuadra) {
    const c = t.cuadra;
    const ws = (await c.workspaces.create({ name: 'Taller' })).value.id;
    const caja = (await c.accounts.create({ workspaceId: ws, name: 'Caja', opening: { amountMinor: 5_000_000, direction: 'in', date: '2026-01-01' } })).value.id;
    const banco = (await c.accounts.create({ workspaceId: ws, name: 'Banco' })).value.id;
    const cat = (await c.fields.create({ workspaceId: ws, label: 'Categoría', type: 'list', options: [{ label: 'Alquiler' }] })).value;
    const values = { [cat.id]: { type: 'list' as const, optionId: cat.options[0]!.id } };
    const debt = (await c.debts.create({ workspaceId: ws, side: 'owe', name: 'Cooperativa', dueDate: '2026-12-01', initial: { amountMinor: 900_000, date: '2026-01-10' } })).value.id;
    const wrong = (await c.debts.addCharge(debt, { amountMinor: 7, date: '2026-02-01' })).value;
    await c.debts.voidEntry(wrong.entry.id);
    const client = (await c.debts.create({ workspaceId: ws, side: 'owed', name: 'Cliente', initial: { amountMinor: 40_000 } })).value.id;
    await c.debts.settle(client, 'forgiven');
    const make = async (description: string, over: object = {}) =>
      (await c.schedules.create({ workspaceId: ws, kind: 'expense', accountId: caja, amountMinor: 100_000, description, rule: { freq: 'month', startDate: '2026-04-05' }, ...over })).value.id;
    const quota = await make('Cuota', { debtId: debt, values });
    await c.schedules.post(quota, '2026-04-05', { principalMinor: 80_000 });
    await c.schedules.skip(quota, '2026-05-05');
    const save = await make('Ahorro', { kind: 'transfer', toAccountId: banco, mode: 'auto', rule: { freq: 'week', days: [1, 4], weekend: 'after', startDate: '2026-06-11', maxTimes: 6 } });
    await c.schedules.pause(await make('Pausado'));
    await c.schedules.end(await make('Terminado'));
    await c.schedules.runDue(ws);
    return { ws, debt, quota, save };
  }
  /** Lo que ve la persona, sin ids: tiene que ser idéntico en el original y en la copia. */
  async function seen(t: TestCuadra, ws: string) {
    const c = t.cuadra;
    const names = new Map((await c.accounts.list(ws)).map((a) => [a.id, a.name]));
    const list = await c.schedules.list(ws, { includeEnded: true });
    const debts = await c.debts.list(ws, { includeSettled: true });
    const f = await c.forecast.get(ws, { days: 90 });
    return {
      schedules: list
        .map((s) => [s.description, s.status, s.overdueCount, s.next?.dueDate, s.rule, names.get(s.accountId), s.toAccountId && names.get(s.toAccountId), Object.values(s.values).length, debts.find((d) => d.id === s.debtId)?.name])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
      debts: debts.map((d) => [d.name, d.side, d.balanceMinor, d.dueDate, d.settledAs]).sort(),
      points: f.points,
      items: f.items.map((i) => [i.date, i.description, i.amountMinor, i.state]).sort(),
      monthly: (await c.forecast.monthly(ws)).netMinor,
    };
  }

  it('fijos, sus fechas y deudas: ida y vuelta exacta, y como espacio nuevo con ids propios', async () => {
    h = await createTestCuadra();
    const c = h.cuadra;
    const { ws, debt, quota, save } = await upcoming(h);
    const statuses = await h.driver.all<{ status: string }>('SELECT DISTINCT status FROM schedule_occurrences ORDER BY status');
    expect(statuses.map((r) => r.status)).toEqual(['posted', 'skipped']);
    const backup = createBackupService(coreDeps(h));
    const before = await h.driver.transaction((tx) => dump(tx));
    const was = await seen(h, ws);
    expect(was.debts).toEqual([['Cliente', 'owed', expect.any(Number), null, 'forgiven'], ['Cooperativa', 'owe', 820_000, '2026-12-01', null]]);
    const out = await backup.export({ scope: 'workspace', workspaceId: ws });
    const all = await backup.export({ scope: 'all' });

    await c.schedules.post(quota, '2026-06-05');
    await c.schedules.end(save);
    await backup.restoreAll(all.blob, { confirm: true });
    expect(await h.driver.transaction((tx) => dump(tx, { skipRestoreAction: true }))).toEqual(before);
    expect(await seen(h, ws)).toEqual(was);

    const imported = await backup.importWorkspace(out.blob, ws);
    const copy = imported.value.id;
    // Los automáticos llegan en pausa (la copia no anota sola); lo demás, igual. Reanudado el mismo día, idéntico.
    expect(imported.warnings).toEqual([{ code: 'schedules_paused', count: 1 }]);
    const saving = (await c.schedules.list(copy)).find((x) => x.description === 'Ahorro')!;
    expect(saving).toMatchObject({ mode: 'auto', status: 'paused', next: null });
    expect((await c.audit.forEntity('workspace', copy)).find((e) => e.action === 'workspace_import')).toMatchObject({ message: 'audit.workspace.import_paused', changes: [{ entityId: saving.id, path: 'paused_at' }] });
    await c.schedules.resume(saving.id);
    expect(await seen(h, copy)).toEqual(was);
    const ids = async (sql: string, id: string) => (await h!.driver.all<{ id: string }>(sql, [id])).map((r) => r.id);
    for (const sql of [
      'SELECT id FROM schedules WHERE workspace_id = ?',
      'SELECT id FROM debts WHERE workspace_id = ?',
      'SELECT e.id FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE d.workspace_id = ?',
      'SELECT o.transaction_id AS id FROM schedule_occurrences o JOIN schedules s ON s.id = o.schedule_id WHERE o.transaction_id IS NOT NULL AND s.workspace_id = ?',
    ]) {
      const [a, b] = [await ids(sql, ws), await ids(sql, copy)];
      expect(b, sql).toHaveLength(a.length);
      expect(a.length).toBeGreaterThan(0);
      expect(b.filter((id) => a.includes(id)), sql).toEqual([]);
    }
    // Todo lo enlazado de la copia apunta a la copia.
    expect(
      await h.driver.all(
        `SELECT s.id FROM schedules s JOIN schedule_occurrences o ON o.schedule_id = s.id JOIN transactions t ON t.id = o.transaction_id WHERE t.workspace_id <> s.workspace_id
         UNION ALL SELECT d.id FROM debts d JOIN debt_entries e ON e.debt_id = d.id JOIN transactions t ON t.id = e.transaction_id WHERE t.workspace_id <> d.workspace_id
         UNION ALL SELECT s.id FROM schedules s JOIN schedule_field_values v ON v.schedule_id = s.id JOIN fields f ON f.id = v.field_id WHERE f.workspace_id <> s.workspace_id`,
      ),
    ).toEqual([]);

    // La copia sigue viva y no toca al original; lo ya registrado no se repite.
    expect((await c.schedules.runDue(copy)).posted).toEqual([]);
    const quota2 = (await c.schedules.list(copy)).find((s) => s.description === 'Cuota')!;
    await c.schedules.post(quota2.id, '2026-06-05');
    expect((await c.debts.get(quota2.debtId!)).balanceMinor).toBe(720_000);
    expect((await c.debts.get(debt)).balanceMinor).toBe(820_000);
    // El historial importado nombra al fijo nuevo.
    expect((await c.audit.forEntity('schedule', quota2.id)).map((e) => e.action)).toEqual(expect.arrayContaining(['create', 'post', 'skip']));
  });

  it('un fijo que fue suscripción y hoy es una transferencia vuelve igual, y también como espacio nuevo', async () => {
    h = await createTestCuadra();
    const c = h.cuadra;
    const { ws, save } = await upcoming(h);
    const { accountId, toAccountId } = await c.schedules.get(save);
    const s = (await c.schedules.create({ workspaceId: ws, kind: 'expense', accountId, amountMinor: 30_000, description: 'Nube', rule: { freq: 'month', startDate: '2026-07-01' } })).value;
    await c.subscriptions.mark(s.id);
    await c.subscriptions.unmark(s.id);
    await c.schedules.update(s.id, { kind: 'transfer', toAccountId: toAccountId! });
    const backup = createBackupService(coreDeps(h));
    const before = await h.driver.transaction((tx) => dump(tx));
    const all = await backup.export({ scope: 'all' });
    const one = await backup.export({ scope: 'workspace', workspaceId: ws });
    await backup.restoreAll(all.blob, { confirm: true });
    expect(await h.driver.transaction((tx) => dump(tx, { skipRestoreAction: true }))).toEqual(before);
    const copy = (await backup.importWorkspace(one.blob, ws)).value.id;
    expect((await c.schedules.list(copy)).find((x) => x.description === 'Nube')).toMatchObject({ kind: 'transfer', amountMinor: 30_000 });
    // Fuera de una restauración la regla sigue en pie.
    await expect(h.driver.run('INSERT INTO subscriptions (schedule_id, created_at, updated_at) SELECT id, created_at, updated_at FROM schedules WHERE kind = ? AND id NOT IN (SELECT schedule_id FROM subscriptions) LIMIT 1', ['transfer'])).rejects.toThrow('schedule_invalid');
  });

  it('un espacio importado no anota solo, por más días que pasen; al reanudarlo, tampoco lo que cayó en medio', async () => {
    h = await createTestCuadra();
    const c = h.cuadra;
    const { ws } = await upcoming(h);
    const backup = createBackupService(coreDeps(h));
    const copy = (await backup.importWorkspace((await backup.export({ scope: 'workspace', workspaceId: ws })).blob, ws)).value.id;
    h.clock.setToday('2026-06-25');
    expect((await c.schedules.runDue(ws)).posted.map((p) => p.dueDate)).toEqual(['2026-06-18', '2026-06-22', '2026-06-25']);
    expect((await c.schedules.runDue(copy)).posted).toEqual([]);
    const saving = (await c.schedules.list(copy)).find((x) => x.description === 'Ahorro')!;
    await c.schedules.resume(saving.id);
    expect((await c.schedules.runDue(copy)).posted.map((p) => p.dueDate)).toEqual(['2026-06-25']);
    expect((await c.integrity.verify(copy)).problems).toEqual([]);
  });

  it('un respaldo del esquema 1 (sin las tablas nuevas) se abre, se restaura y se importa sin fijos ni deudas', async () => {
    const { backup, s } = await setup();
    const v1 = await legacyBackup((await backup.export({ scope: 'all' })).blob, (f) => {
      f.schemaVersion = 1;
      for (const t of BACKUP_TABLES.filter((x) => !backupTablesOf(1).includes(x))) {
        delete (f.tables as Partial<BackupFile['tables']>)[t];
        delete (f.counts as Partial<BackupFile['counts']>)[t];
      }
    });
    expect(Object.keys((JSON.parse(v1) as BackupFile).tables)).not.toContain('schedules');
    expect(await backup.inspect(v1)).toMatchObject({ ok: true, schemaVersion: 1, needsUpgrade: true });
    await backup.restoreAll(v1, { confirm: true });
    const copy = (await backup.importWorkspace(v1, s.wsA)).value.id;
    const c = h!.cuadra;
    for (const ws of [s.wsA, copy]) {
      expect(await c.schedules.list(ws, { includeEnded: true })).toEqual([]);
      expect(await c.debts.list(ws, { includeSettled: true })).toEqual([]);
      expect((await c.forecast.get(ws, { days: 30 })).startMinor).toBe((await c.queries.balances(ws)).totalMinor);
    }
  });
});
