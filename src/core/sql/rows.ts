// Mapeo fila SQL ↔ tipo de dominio (ARCHITECTURE.md 2.2, 3.2). Las formas `*Record` reflejan las columnas
// de las migraciones tal cual (snake_case, 0/1, JSON en texto); los servicios leen con ellas y convierten aquí.
// Son `type` (no `interface`) para que cumplan `Row` y se puedan usar en `tx.all<WorkspaceRecord>(…)`.
import { readMeta } from '../author';
import { DomainError } from '../errors';
import type { SqlStep, SqlValue } from '../ports';
import { parseViewRecipe } from '../recipes';
import type { SavedView } from '../services/views';
import type {
  Account,
  AccountType,
  AppliesTo,
  AuditAction,
  AuditEntry,
  Batch,
  Currency,
  Direction,
  Field,
  FieldOption,
  FieldRole,
  FieldType,
  FieldValue,
  FieldValues,
  Id,
  Tax,
  TaxAmount,
  Transaction,
  TxKind,
  TxStatus,
  ViewRecipe,
  Warning,
  Workspace,
} from '../types';

// ── Ayudas ───────────────────────────────────────────────────────────────────────────

export const toBool = (v: SqlValue | undefined): boolean => v === 1 || v === '1';
export const fromBool = (b: boolean): 0 | 1 => (b ? 1 : 0);

/** Valor para una columna JSON (`undefined` → NULL). */
export function toJson(value: unknown): string | null {
  return value === undefined ? null : JSON.stringify(value);
}

/** Lee una columna JSON; NULL → `fallback`. */
export function fromJson<T = unknown>(text: SqlValue | undefined, fallback: T | null = null): T | null {
  if (text === null || text === undefined) return fallback;
  if (typeof text !== 'string') throw new TypeError('columna JSON con tipo inesperado');
  return JSON.parse(text) as T;
}

function str(v: SqlValue | undefined): string {
  return typeof v === 'string' ? v : v === null || v === undefined ? '' : String(v);
}
function num(v: SqlValue | undefined): number {
  return typeof v === 'number' ? v : Number(v ?? 0);
}

// ── Registros ────────────────────────────────────────────────────────────────────────

export type WorkspaceRecord = {
  id: string;
  name: string;
  owner_name: string;
  template_id: string | null;
  currency_code: string;
  currency_symbol: string | null;
  minor_digits: number;
  logo_data_url: string | null;
  color: string | null;
  sort_order: number;
  is_demo: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AccountRecord = {
  id: string;
  workspace_id: string;
  name: string;
  type: string;
  color: string | null;
  icon: string | null;
  sort_order: number;
  next_seq: number;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
  /** 'san': guarda el dinero de un san. No es una cuenta de la persona. */
  held_for: string | null;
};

export type TransactionRecord = {
  id: string;
  workspace_id: string;
  account_id: string;
  seq: number;
  kind: string;
  direction: string;
  amount_minor: number;
  date: string;
  description: string;
  notes: string;
  search_text: string;
  status: string;
  void_reason: string | null;
  voided_at: string | null;
  voided_with_batch: number;
  batch_id: string | null;
  transfer_group_id: string | null;
  recorded_at: string;
  updated_at: string;
};

export type FieldValueRecord = {
  transaction_id: string;
  field_id: string;
  value_text: string | null;
  value_number: number | null;
  value_date: string | null;
  value_option_id: string | null;
  value_bool: number | null;
};

export type FieldRecord = {
  id: string;
  workspace_id: string;
  key: string;
  label: string;
  type: string;
  role: string | null;
  applies_to: string;
  sort_order: number;
  show_in_list: number;
  deactivated_at: string | null;
  created_at: string;
  updated_at: string;
};

export type FieldOptionRecord = {
  id: string;
  field_id: string;
  key: string | null;
  label: string;
  color: string | null;
  applies_to: string;
  sort_order: number;
  deactivated_at: string | null;
  merged_into_id: string | null;
  created_at: string;
  updated_at: string;
};

export type BatchRecord = {
  id: string;
  workspace_id: string;
  account_id: string | null;
  source: string;
  label: string;
  control_total_minor: number | null;
  control_mismatch_accepted: number;
  meta: string | null;
  created_at: string;
};

export type SavedViewRecord = {
  id: string;
  workspace_id: string;
  kind: string;
  name: string;
  recipe: string;
  recipe_version: number;
  pinned: number;
  sort_order: number;
  source: string;
  deleted_at: string | null;
  created_at: string;
  updated_at: string;
};

export type AuditLogRecord = {
  id: string;
  workspace_id: string | null;
  at: string;
  action: string;
  entity_type: string;
  entity_id: string | null;
  account_id: string | null;
  batch_id: string | null;
  message: string;
  params: string | null;
  meta: string | null;
};

export type AuditChangeRecord = {
  action_id: string;
  ord: number;
  entity_id: string | null;
  path: string;
  old_value: string | null;
  new_value: string | null;
};

export type ScheduleRecord = {
  id: string;
  workspace_id: string;
  kind: string;
  account_id: string;
  to_account_id: string | null;
  amount_minor: number;
  amount_is_estimate: number;
  description: string;
  notes: string;
  debt_id: string | null;
  freq: string;
  every: number;
  days: string | null;
  weekend: string;
  start_date: string;
  end_date: string | null;
  max_times: number | null;
  mode: string;
  paused_at: string | null;
  ended_at: string | null;
  created_at: string;
  updated_at: string;
};

export type ScheduleFieldValueRecord = Omit<FieldValueRecord, 'transaction_id'> & { schedule_id: string };

export type ScheduleOccurrenceRecord = {
  schedule_id: string;
  due_date: string;
  status: string;
  transaction_id: string | null;
  resolved_at: string;
};

export type DebtRecord = {
  id: string;
  workspace_id: string;
  side: string;
  name: string;
  notes: string;
  due_date: string | null;
  settled_at: string | null;
  settled_as: string | null;
  created_at: string;
  updated_at: string;
  contact_option_id: string | null;
};

export type DebtEntryRecord = {
  id: string;
  debt_id: string;
  kind: string;
  amount_minor: number | null;
  date: string;
  note: string;
  transaction_id: string | null;
  voided_at: string | null;
  created_at: string;
  category_option_id: string | null;
};

export type AuditChainRecord = { action_id: string; scope: string; pos: number; prev_hash: string; hash: string };
export type AuditSealRecord = { transaction_id: string; action_id: string; hash: string };

export type PeriodClosingRecord = {
  id: string;
  workspace_id: string;
  through_date: string;
  note: string;
  snapshot: string;
  closed_at: string;
  reopened_at: string | null;
  reopen_reason: string | null;
};

export type CashCountRecord = {
  id: string;
  workspace_id: string;
  account_id: string;
  date: string;
  expected_minor: number;
  counted_minor: number;
  breakdown: string | null;
  note: string;
  adjustment_transaction_id: string | null;
  created_at: string;
};

export type SignalReviewRecord = { id: string; workspace_id: string; signal_key: string; note: string; reviewed_at: string };

export type VerificationCodeRecord = {
  id: string;
  workspace_id: string;
  code: string;
  kind: string;
  subject_id: string | null;
  title: string;
  content: string;
  chain_pos: number;
  chain_hash: string;
  created_at: string;
};

// ── Contabilidad (esquema 4) ──

export type ContactRecord = {
  option_id: string;
  workspace_id: string;
  kind: string;
  legal_name: string;
  tax_id_kind: string | null;
  tax_id: string | null;
  phone: string;
  email: string;
  address: string;
  notes: string;
  credit_days: number | null;
  credit_limit_minor: number | null;
  created_at: string;
  updated_at: string;
};

export type TaxRecord = {
  id: string;
  workspace_id: string;
  key: string | null;
  name: string;
  kind: string;
  rate_bp: number;
  applies_to: string;
  sort_order: number;
  deactivated_at: string | null;
  created_at: string;
  updated_at: string;
  valid_from: string | null;
  valid_to: string | null;
};

export type TransactionTaxRecord = {
  transaction_id: string;
  tax_id: string;
  base_minor: number;
  amount_minor: number;
};

export type InvoiceRecord = {
  id: string;
  workspace_id: string;
  kind: string;
  number: number | null;
  status: string;
  contact_option_id: string | null;
  issue_date: string;
  due_date: string | null;
  fiscal_number: string | null;
  category_option_id: string | null;
  notes: string;
  subtotal_minor: number;
  discount_minor: number;
  tax_minor: number;
  total_minor: number;
  quote_id: string | null;
  debt_entry_id: string | null;
  issued_at: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
  related_invoice_id: string | null;
};

export type InvoiceLineRecord = {
  invoice_id: string;
  ord: number;
  description: string;
  quantity_milli: number;
  unit_price_minor: number;
  discount_minor: number;
  tax_id: string | null;
  tax_minor: number;
  total_minor: number;
};

export type InvoicePaymentRecord = {
  invoice_id: string;
  debt_entry_id: string;
  amount_minor: number;
  created_at: string;
};

export type StatementRecord = {
  id: string;
  workspace_id: string;
  account_id: string;
  source: string;
  file_name: string | null;
  from_date: string | null;
  through_date: string;
  opening_minor: number | null;
  closing_minor: number;
  status: string;
  done_at: string | null;
  created_at: string;
  updated_at: string;
};

export type StatementLineRowRecord = {
  id: string;
  statement_id: string;
  ord: number;
  date: string;
  description: string;
  reference: string;
  amount_minor: number;
  ignored_at: string | null;
};

export type StatementItemRecord = {
  transaction_id: string;
  statement_id: string;
  line_id: string | null;
  created_at: string;
};

export type LedgerAccountRecord = {
  id: string;
  workspace_id: string;
  code: string;
  name: string;
  class: string;
  system_key: string | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

export type LedgerLinkRecord = {
  workspace_id: string;
  source: string;
  source_id: string;
  from_date: string;
  ledger_account_id: string;
};

export type JournalEntryRecord = {
  id: string;
  workspace_id: string;
  number: number;
  date: string;
  memo: string;
  total_minor: number;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
};

export type JournalLineRecord = {
  entry_id: string;
  ord: number;
  ledger_account_id: string;
  debit_minor: number;
  credit_minor: number;
  note: string;
};

export type BudgetLineRecord = {
  id: string;
  workspace_id: string;
  option_id: string;
  direction: string;
  from_month: string;
  amount_minor: number;
  created_at: string;
  updated_at: string;
};

export type GoalRecord = {
  id: string;
  workspace_id: string;
  account_id: string;
  name: string;
  color: string | null;
  target_minor: number | null;
  target_date: string | null;
  sort_order: number;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type GoalMoveRecord = {
  id: string;
  goal_id: string;
  amount_minor: number;
  date: string;
  note: string;
  created_at: string;
};

export type AttachmentBlobRecord = {
  sha256: string;
  bytes: Uint8Array;
};

export type AttachmentRecord = {
  id: string;
  workspace_id: string;
  transaction_id: string;
  sha256: string;
  name: string;
  mime: string;
  size: number;
  width: number | null;
  height: number | null;
  removed_at: string | null;
  created_at: string;
};

export type TransactionGroupRecord = {
  transaction_id: string;
  group_id: string;
  created_at: string;
};

export type OptionTaxRecord = { option_id: string; direction: string; tax_id: string };

export type OptionFiscalRecord = {
  option_id: string;
  purchase_type: number | null;
  income_type: number | null;
  updated_at: string;
};

export type DebtEntryTaxRecord = {
  debt_entry_id: string;
  tax_id: string;
  base_minor: number;
  amount_minor: number;
};

export type FiscalProfileRecord = {
  workspace_id: string;
  from_date: string;
  legal_name: string;
  tax_id_kind: string | null;
  tax_id: string | null;
  person: string;
  regime: string;
  size: string | null;
  fiscal_year_end: string;
  billing: string;
  has_employees: number;
  created_at: string;
  updated_at: string;
  /** JSON: lo que no tiene columna. */
  details: string;
};

export type VoucherRecord = {
  id: string;
  workspace_id: string;
  side: string;
  number: string | null;
  doc_date: string;
  report_month: string;
  contact_option_id: string | null;
  modifies: string | null;
  purchase_type: number | null;
  income_type: number | null;
  goods_minor: number;
  services_minor: number;
  selective_minor: number;
  other_taxes_minor: number;
  tip_minor: number;
  vat_to_cost_minor: number;
  source: string;
  voided_at: string | null;
  void_code: number | null;
  void_reason: string | null;
  created_at: string;
  updated_at: string;
  /** JSON: `VoucherExtra`. */
  details: string;
};

export type VoucherLinkRecord = {
  id: string;
  voucher_id: string;
  transaction_id: string | null;
  debt_entry_id: string | null;
  invoice_id: string | null;
  created_at: string;
};

export type FiscalSequenceRecord = {
  workspace_id: string;
  prefix: string;
  from_number: number;
  to_number: number;
  next_number: number;
  expires_on: string | null;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};

export type FilingRecord = {
  id: string;
  workspace_id: string;
  obligation: string;
  period: string;
  status: string;
  filed_at: string;
  reference: string;
  content_hash: string | null;
  voided_at: string | null;
  void_reason: string | null;
  created_at: string;
  /** JSON con las cifras de la hoja al presentarla. */
  figures: string | null;
};

export type QuestionRecord = {
  id: string;
  workspace_id: string;
  text: string;
  asked_at: string;
  answer: string | null;
  answered_at: string | null;
  closed_at: string | null;
};

export type QuestionItemRecord = { question_id: string; transaction_id: string };

export type LedgerNoteRecord = {
  ledger_account_id: string;
  period: string;
  text: string;
  created_at: string;
  updated_at: string;
};

export type SubscriptionRecord = {
  schedule_id: string;
  trial_ends_on: string | null;
  cancelled_on: string | null;
  unmarked_at: string | null;
  created_at: string;
  updated_at: string;
};
export type CardTermsRecord = { account_id: string; closing_day: number | null; due_day: number | null; created_at: string; updated_at: string };
export type SanRecord = {
  id: string;
  workspace_id: string;
  account_id: string | null;
  name: string;
  holder_option_id: string | null;
  organizer: number;
  quota_minor: number;
  numbers: number;
  mine: string;
  freq: string;
  every: number;
  days: string | null;
  start_date: string;
  prior_rounds: number;
  notes: string;
  closed_at: string | null;
  created_at: string;
  updated_at: string;
};
export type SanMemberRecord = { san_id: string; number: number; name: string; updated_at: string };
export type SanPaymentRecord = { san_id: string; round: number; number: number; paid_on: string | null; updated_at: string };

export type SettingRecord = { scope_id: string; key: string; value: string; updated_at: string };

/** Columnas en orden de DDL, para SELECT e INSERT. */
export const COLUMNS = {
  workspaces: [
    'id', 'name', 'owner_name', 'template_id', 'currency_code', 'currency_symbol', 'minor_digits',
    'logo_data_url', 'color', 'sort_order', 'is_demo', 'archived_at', 'created_at', 'updated_at',
  ],
  accounts: [
    'id', 'workspace_id', 'name', 'type', 'color', 'icon', 'sort_order', 'next_seq', 'archived_at',
    'created_at', 'updated_at', 'held_for',
  ],
  transactions: [
    'id', 'workspace_id', 'account_id', 'seq', 'kind', 'direction', 'amount_minor', 'date', 'description',
    'notes', 'search_text', 'status', 'void_reason', 'voided_at', 'voided_with_batch', 'batch_id',
    'transfer_group_id', 'recorded_at', 'updated_at',
  ],
  transaction_field_values: [
    'transaction_id', 'field_id', 'value_text', 'value_number', 'value_date', 'value_option_id', 'value_bool',
  ],
  fields: [
    'id', 'workspace_id', 'key', 'label', 'type', 'role', 'applies_to', 'sort_order', 'show_in_list',
    'deactivated_at', 'created_at', 'updated_at',
  ],
  field_options: [
    'id', 'field_id', 'key', 'label', 'color', 'applies_to', 'sort_order', 'deactivated_at', 'merged_into_id',
    'created_at', 'updated_at',
  ],
  batches: [
    'id', 'workspace_id', 'account_id', 'source', 'label', 'control_total_minor', 'control_mismatch_accepted',
    'meta', 'created_at',
  ],
  saved_views: [
    'id', 'workspace_id', 'kind', 'name', 'recipe', 'recipe_version', 'pinned', 'sort_order', 'source',
    'deleted_at', 'created_at', 'updated_at',
  ],
  audit_log: [
    'id', 'workspace_id', 'at', 'action', 'entity_type', 'entity_id', 'account_id', 'batch_id', 'message',
    'params', 'meta',
  ],
  audit_log_changes: ['action_id', 'ord', 'entity_id', 'path', 'old_value', 'new_value'],
  settings: ['scope_id', 'key', 'value', 'updated_at'],
  schedules: [
    'id', 'workspace_id', 'kind', 'account_id', 'to_account_id', 'amount_minor', 'amount_is_estimate', 'description',
    'notes', 'debt_id', 'freq', 'every', 'days', 'weekend', 'start_date', 'end_date', 'max_times', 'mode',
    'paused_at', 'ended_at', 'created_at', 'updated_at',
  ],
  schedule_field_values: [
    'schedule_id', 'field_id', 'value_text', 'value_number', 'value_date', 'value_option_id', 'value_bool',
  ],
  schedule_occurrences: ['schedule_id', 'due_date', 'status', 'transaction_id', 'resolved_at'],
  debts: [
    'id', 'workspace_id', 'side', 'name', 'notes', 'due_date', 'settled_at', 'settled_as', 'created_at', 'updated_at',
    'contact_option_id',
  ],
  debt_entries: [
    'id', 'debt_id', 'kind', 'amount_minor', 'date', 'note', 'transaction_id', 'voided_at', 'created_at',
    'category_option_id',
  ],
  audit_chain: ['action_id', 'scope', 'pos', 'prev_hash', 'hash'],
  audit_seals: ['transaction_id', 'action_id', 'hash'],
  period_closings: [
    'id', 'workspace_id', 'through_date', 'note', 'snapshot', 'closed_at', 'reopened_at', 'reopen_reason',
  ],
  cash_counts: [
    'id', 'workspace_id', 'account_id', 'date', 'expected_minor', 'counted_minor', 'breakdown', 'note',
    'adjustment_transaction_id', 'created_at',
  ],
  signal_reviews: ['id', 'workspace_id', 'signal_key', 'note', 'reviewed_at'],
  verification_codes: [
    'id', 'workspace_id', 'code', 'kind', 'subject_id', 'title', 'content', 'chain_pos', 'chain_hash', 'created_at',
  ],
  contacts: [
    'option_id', 'workspace_id', 'kind', 'legal_name', 'tax_id_kind', 'tax_id', 'phone', 'email', 'address',
    'notes', 'credit_days', 'credit_limit_minor', 'created_at', 'updated_at',
  ],
  taxes: [
    'id', 'workspace_id', 'key', 'name', 'kind', 'rate_bp', 'applies_to', 'sort_order', 'deactivated_at',
    'created_at', 'updated_at', 'valid_from', 'valid_to',
  ],
  transaction_taxes: ['transaction_id', 'tax_id', 'base_minor', 'amount_minor'],
  invoices: [
    'id', 'workspace_id', 'kind', 'number', 'status', 'contact_option_id', 'issue_date', 'due_date',
    'fiscal_number', 'category_option_id', 'notes', 'subtotal_minor', 'discount_minor', 'tax_minor',
    'total_minor', 'quote_id', 'debt_entry_id', 'issued_at', 'voided_at', 'void_reason', 'created_at',
    'updated_at', 'related_invoice_id',
  ],
  invoice_lines: [
    'invoice_id', 'ord', 'description', 'quantity_milli', 'unit_price_minor', 'discount_minor', 'tax_id',
    'tax_minor', 'total_minor',
  ],
  invoice_payments: ['invoice_id', 'debt_entry_id', 'amount_minor', 'created_at'],
  statements: [
    'id', 'workspace_id', 'account_id', 'source', 'file_name', 'from_date', 'through_date', 'opening_minor',
    'closing_minor', 'status', 'done_at', 'created_at', 'updated_at',
  ],
  statement_lines: ['id', 'statement_id', 'ord', 'date', 'description', 'reference', 'amount_minor', 'ignored_at'],
  statement_items: ['transaction_id', 'statement_id', 'line_id', 'created_at'],
  ledger_accounts: [
    'id', 'workspace_id', 'code', 'name', 'class', 'system_key', 'archived_at', 'created_at', 'updated_at',
  ],
  ledger_links: ['workspace_id', 'source', 'source_id', 'from_date', 'ledger_account_id'],
  journal_entries: [
    'id', 'workspace_id', 'number', 'date', 'memo', 'total_minor', 'voided_at', 'void_reason', 'created_at',
  ],
  journal_lines: ['entry_id', 'ord', 'ledger_account_id', 'debit_minor', 'credit_minor', 'note'],
  budget_lines: [
    'id', 'workspace_id', 'option_id', 'direction', 'from_month', 'amount_minor', 'created_at', 'updated_at',
  ],
  goals: [
    'id', 'workspace_id', 'account_id', 'name', 'color', 'target_minor', 'target_date', 'sort_order',
    'closed_at', 'created_at', 'updated_at',
  ],
  goal_moves: ['id', 'goal_id', 'amount_minor', 'date', 'note', 'created_at'],
  attachment_blobs: ['sha256', 'bytes'],
  attachments: [
    'id', 'workspace_id', 'transaction_id', 'sha256', 'name', 'mime', 'size', 'width', 'height', 'removed_at',
    'created_at',
  ],
  transaction_groups: ['transaction_id', 'group_id', 'created_at'],
  option_taxes: ['option_id', 'direction', 'tax_id'],
  option_fiscal: ['option_id', 'purchase_type', 'income_type', 'updated_at'],
  debt_entry_taxes: ['debt_entry_id', 'tax_id', 'base_minor', 'amount_minor'],
  fiscal_profiles: [
    'workspace_id', 'from_date', 'legal_name', 'tax_id_kind', 'tax_id', 'person', 'regime', 'size', 'fiscal_year_end',
    'billing', 'has_employees', 'created_at', 'updated_at', 'details',
  ],
  vouchers: [
    'id', 'workspace_id', 'side', 'number', 'doc_date', 'report_month', 'contact_option_id', 'modifies', 'purchase_type',
    'income_type', 'goods_minor', 'services_minor', 'selective_minor', 'other_taxes_minor', 'tip_minor',
    'vat_to_cost_minor', 'source', 'voided_at', 'void_code', 'void_reason', 'created_at', 'updated_at', 'details',
  ],
  voucher_links: ['id', 'voucher_id', 'transaction_id', 'debt_entry_id', 'invoice_id', 'created_at'],
  fiscal_sequences: [
    'workspace_id', 'prefix', 'from_number', 'to_number', 'next_number', 'expires_on', 'closed_at', 'created_at', 'updated_at',
  ],
  filings: [
    'id', 'workspace_id', 'obligation', 'period', 'status', 'filed_at', 'reference', 'content_hash', 'voided_at',
    'void_reason', 'created_at', 'figures',
  ],
  questions: ['id', 'workspace_id', 'text', 'asked_at', 'answer', 'answered_at', 'closed_at'],
  question_items: ['question_id', 'transaction_id'],
  ledger_notes: ['ledger_account_id', 'period', 'text', 'created_at', 'updated_at'],
  subscriptions: ['schedule_id', 'trial_ends_on', 'cancelled_on', 'unmarked_at', 'created_at', 'updated_at'],
  card_terms: ['account_id', 'closing_day', 'due_day', 'created_at', 'updated_at'],
  sans: [
    'id', 'workspace_id', 'account_id', 'name', 'holder_option_id', 'organizer', 'quota_minor', 'numbers', 'mine', 'freq',
    'every', 'days', 'start_date', 'prior_rounds', 'notes', 'closed_at', 'created_at', 'updated_at',
  ],
  san_members: ['san_id', 'number', 'name', 'updated_at'],
  san_payments: ['san_id', 'round', 'number', 'paid_on', 'updated_at'],
} as const;

/** "t.id, t.workspace_id, …" para SELECT con alias. */
export function selectColumns(table: keyof typeof COLUMNS, alias?: string): string {
  return COLUMNS[table].map((c) => (alias ? `${alias}.${c}` : c)).join(', ');
}

/** json_object('col', alias.col, …) con las columnas de la tabla: para leer varias tablas en una consulta. */
export function jsonObjectSql(table: keyof typeof COLUMNS, alias: string): string {
  return `json_object(${COLUMNS[table].map((c) => `'${c}', ${alias}.${c}`).join(', ')})`;
}

/** "INSERT INTO <tabla> (<cols>) VALUES (?, ?, …)" en orden de COLUMNS. */
export function insertSql(table: keyof typeof COLUMNS): string {
  const cols = COLUMNS[table];
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES (${cols.map(() => '?').join(', ')})`;
}

/** "INSERT INTO <tabla> (<cols>) VALUES (?, …), (?, …)" para insertar `count` filas en una sola sentencia. */
export function multiInsertSql(table: keyof typeof COLUMNS, count: number): string {
  const cols = COLUMNS[table];
  const row = `(${cols.map(() => '?').join(', ')})`;
  return `INSERT INTO ${table} (${cols.join(', ')}) VALUES ${Array(count).fill(row).join(', ')}`;
}

/** Parte muchas filas en sentencias multi-fila de hasta `perInsert` filas (un subdiario por bloque, no por fila). */
function flattenSlice(rows: readonly SqlValue[][], from: number, count: number, cols: number): SqlValue[] {
  const out = new Array<SqlValue>(count * cols);
  let k = 0;
  for (let i = from; i < from + count; i++) {
    const r = rows[i]!;
    for (let j = 0; j < cols; j++) out[k++] = r[j]!;
  }
  return out;
}

export function multiInsertSteps(table: keyof typeof COLUMNS, rows: readonly SqlValue[][], perInsert = 100): SqlStep[] {
  if (rows.length === 0) return [];
  const cols = COLUMNS[table].length;
  const steps: SqlStep[] = [];
  for (let at = 0; at < rows.length; at += perInsert) {
    const count = Math.min(perInsert, rows.length - at);
    steps.push({ sql: multiInsertSql(table, count), params: flattenSlice(rows, at, count, cols) });
  }
  return steps;
}

/** Igual que `multiInsertSteps`, pero solo con un subconjunto de columnas (las omitidas toman su valor por defecto). */
export function multiInsertColumnsSteps(
  table: keyof typeof COLUMNS,
  columns: readonly string[],
  rows: readonly SqlValue[][],
  perInsert = 100,
): SqlStep[] {
  if (rows.length === 0) return [];
  const cols = columns.length;
  const head = `INSERT INTO ${table} (${columns.join(', ')}) VALUES `;
  const rowPlaceholders = `(${columns.map(() => '?').join(', ')})`;
  const steps: SqlStep[] = [];
  let fullSql: string | null = null;
  for (let at = 0; at < rows.length; at += perInsert) {
    const count = Math.min(perInsert, rows.length - at);
    const sql =
      count === perInsert
        ? (fullSql ??= `${head}${Array<string>(count).fill(rowPlaceholders).join(', ')}`)
        : `${head}${Array<string>(count).fill(rowPlaceholders).join(', ')}`;
    steps.push({ sql, params: flattenSlice(rows, at, count, cols) });
  }
  return steps;
}

/** Valores posicionales de un registro en el orden de COLUMNS (para insertSql/runMany). */
export function recordValues<T extends keyof typeof COLUMNS>(table: T, record: Record<string, SqlValue>): SqlValue[] {
  const cols = COLUMNS[table];
  const n = cols.length;
  const out = new Array<SqlValue>(n);
  for (let i = 0; i < n; i++) {
    const v = record[cols[i]!];
    out[i] = v === undefined ? null : v;
  }
  return out;
}

// ── Fila → dominio ───────────────────────────────────────────────────────────────────

export function toCurrency(r: Pick<WorkspaceRecord, 'currency_code' | 'currency_symbol' | 'minor_digits'>): Currency {
  const digits = num(r.minor_digits);
  const currency: Currency = { code: r.currency_code, minorDigits: digits === 0 || digits === 3 ? digits : 2 };
  if (r.currency_symbol !== null && r.currency_symbol !== '') currency.symbol = r.currency_symbol;
  return currency;
}

export function toWorkspace(r: WorkspaceRecord): Workspace {
  return {
    id: r.id,
    name: r.name,
    ownerName: r.owner_name,
    templateId: r.template_id,
    currency: toCurrency(r),
    logoDataUrl: r.logo_data_url,
    color: r.color,
    sortOrder: num(r.sort_order),
    isDemo: toBool(r.is_demo),
    archivedAt: r.archived_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function workspaceToRecord(w: Workspace): WorkspaceRecord {
  return {
    id: w.id,
    name: w.name,
    owner_name: w.ownerName,
    template_id: w.templateId,
    currency_code: w.currency.code,
    currency_symbol: w.currency.symbol ?? null,
    minor_digits: w.currency.minorDigits,
    logo_data_url: w.logoDataUrl,
    color: w.color,
    sort_order: w.sortOrder,
    is_demo: fromBool(w.isDemo),
    archived_at: w.archivedAt,
    created_at: w.createdAt,
    updated_at: w.updatedAt,
  };
}

export function toAccount(r: AccountRecord): Account {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    name: r.name,
    type: r.type as AccountType,
    color: r.color,
    icon: r.icon,
    sortOrder: num(r.sort_order),
    archivedAt: r.archived_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    ...(r.held_for === 'san' ? { heldFor: 'san' as const } : {}),
  };
}

/** Un valor de campo desde su fila EAV. */
export function toFieldValue(r: FieldValueRecord): FieldValue {
  if (r.value_option_id !== null) return { type: 'list', optionId: r.value_option_id };
  if (r.value_bool !== null) return { type: 'bool', value: toBool(r.value_bool) };
  if (r.value_number !== null) return { type: 'number', value: num(r.value_number) };
  if (r.value_date !== null) return { type: 'date', value: r.value_date };
  return { type: 'text', value: str(r.value_text) };
}

/** Agrupa filas EAV por movimiento: Map<transactionId, FieldValues>. */
export function groupFieldValues(records: readonly FieldValueRecord[]): Map<Id, FieldValues> {
  const out = new Map<Id, FieldValues>();
  for (const r of records) {
    let values = out.get(r.transaction_id);
    if (values === undefined) {
      values = {};
      out.set(r.transaction_id, values);
    }
    values[r.field_id] = toFieldValue(r);
  }
  return out;
}

/** Dominio → fila EAV (exactamente una columna de valor no nula). */
export function fieldValueToRecord(transactionId: Id, fieldId: Id, v: FieldValue): FieldValueRecord {
  const base: FieldValueRecord = {
    transaction_id: transactionId,
    field_id: fieldId,
    value_text: null,
    value_number: null,
    value_date: null,
    value_option_id: null,
    value_bool: null,
  };
  switch (v.type) {
    case 'text':
      return { ...base, value_text: v.value };
    case 'number':
      return { ...base, value_number: v.value };
    case 'date':
      return { ...base, value_date: v.value };
    case 'list':
      return { ...base, value_option_id: v.optionId };
    case 'bool':
      return { ...base, value_bool: fromBool(v.value) };
  }
}

/**
 * Impuestos de un movimiento como JSON, para leerlos en la misma sentencia que su fila. Salen por id de impuesto (la
 * clave de la tabla): el orden en que se crearon.
 */
export const taxesJsonSql = (transactionId: string): string =>
  `(SELECT json_group_array(json_array(x.tax_id, x.base_minor, x.amount_minor)) FROM transaction_taxes x WHERE x.transaction_id = ${transactionId})`;

/**
 * ¿Es un cobro o un pago de algo cuyo ITBIS ya se contó en su cargo (una factura, una compra a crédito)? El que trae
 * solo sirve para calcular lo retenido: no se cuenta otra vez, ni en el ITBIS del mes ni en los libros. 0 o 1.
 */
export const vatAlreadyCountedSql = (transaction: string): string =>
  `EXISTS (SELECT 1 FROM debt_entries pe JOIN debt_entries ce ON ce.debt_id = pe.debt_id AND ce.kind = 'charge' AND ce.voided_at IS NULL
     WHERE pe.transaction_id = ${transaction}.id AND pe.voided_at IS NULL AND pe.kind = 'payment'
       AND (EXISTS (SELECT 1 FROM debt_entry_taxes y JOIN taxes yk ON yk.id = y.tax_id AND yk.kind = 'vat' WHERE y.debt_entry_id = ce.id)
         OR EXISTS (SELECT 1 FROM invoices yi JOIN invoice_lines yl ON yl.invoice_id = yi.id WHERE yi.debt_entry_id = ce.id AND yl.tax_id IS NOT NULL)))`;

export const parseTaxes = (json: string | null | undefined): TaxAmount[] =>
  json === null || json === undefined || json === '[]'
    ? []
    : (JSON.parse(json) as Array<[Id, number, number]>).map(([taxId, baseMinor, amountMinor]) => ({ taxId, baseMinor, amountMinor }));

export function toTax(r: TaxRecord): Tax {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    key: r.key,
    name: r.name,
    kind: r.kind as Tax['kind'],
    rateBp: num(r.rate_bp),
    appliesTo: r.applies_to as AppliesTo,
    sortOrder: num(r.sort_order),
    active: r.deactivated_at === null,
    from: r.valid_from,
    to: r.valid_to,
  };
}

export function toTransaction(
  r: TransactionRecord,
  values: FieldValues = {},
  counterpart: Transaction['counterpart'] = null,
  taxes: TaxAmount[] = [],
  statement: Transaction['statement'] = null,
): Transaction {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    seq: num(r.seq),
    kind: r.kind as TxKind,
    direction: r.direction as Direction,
    amountMinor: num(r.amount_minor),
    date: r.date,
    description: r.description,
    notes: r.notes,
    status: r.status as TxStatus,
    voidReason: r.void_reason,
    voidedAt: r.voided_at,
    batchId: r.batch_id,
    transferGroupId: r.transfer_group_id,
    counterpart,
    statement,
    recordedAt: r.recorded_at,
    updatedAt: r.updated_at,
    values,
    taxes,
  };
}

export function toFieldOption(r: FieldOptionRecord): FieldOption {
  return {
    id: r.id,
    fieldId: r.field_id,
    key: r.key,
    label: r.label,
    color: r.color,
    appliesTo: r.applies_to as AppliesTo,
    sortOrder: num(r.sort_order),
    active: r.deactivated_at === null,
    mergedIntoId: r.merged_into_id,
  };
}

/** Campo con sus opciones (se filtran las de este campo y se ordenan por sort_order, luego etiqueta). */
export function toField(r: FieldRecord, options: readonly FieldOptionRecord[] = []): Field {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    key: r.key,
    label: r.label,
    type: r.type as FieldType,
    role: r.role as FieldRole | null,
    appliesTo: r.applies_to as AppliesTo,
    sortOrder: num(r.sort_order),
    showInList: toBool(r.show_in_list),
    active: r.deactivated_at === null,
    deactivatedAt: r.deactivated_at,
    options: options
      .filter((o) => o.field_id === r.id)
      .map(toFieldOption)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.label.localeCompare(b.label, 'es')),
  };
}

/** Sin su papel, que sale de sus movimientos (services/batch-paper.ts). */
export function toBatch(r: BatchRecord & { active_count?: SqlValue; voided_count?: SqlValue; restorable_count?: SqlValue }): Omit<Batch, 'paper'> {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    accountId: r.account_id,
    source: r.source as Batch['source'],
    label: r.label,
    controlTotalMinor: r.control_total_minor === null ? null : num(r.control_total_minor),
    controlMismatchAccepted: toBool(r.control_mismatch_accepted),
    createdAt: r.created_at,
    activeCount: num(r.active_count ?? 0),
    voidedCount: num(r.voided_count ?? 0),
    restorableCount: num(r.restorable_count ?? 0),
  };
}

export function toAuditEntry(r: AuditLogRecord, changes: readonly AuditChangeRecord[] = []): AuditEntry {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    at: r.at,
    action: r.action as AuditAction,
    entityType: r.entity_type,
    entityId: r.entity_id,
    accountId: r.account_id,
    batchId: r.batch_id,
    message: r.message,
    params: fromJson<Record<string, unknown>>(r.params),
    changes: changes
      .filter((c) => c.action_id === r.id)
      .sort((a, b) => num(a.ord) - num(b.ord))
      .map((c) => ({
        entityId: c.entity_id,
        path: c.path,
        old: c.old_value === null ? undefined : fromJson(c.old_value),
        new: c.new_value === null ? undefined : fromJson(c.new_value),
      })),
    ...(r.meta === null ? {} : readMeta(r.meta)),
  };
}

export function toSavedView(r: SavedViewRecord, warnings: Warning[] = []): SavedView {
  const parsed = parseViewRecipe(fromJson(r.recipe));
  if (!parsed.ok) throw new DomainError('invalid_recipe', { viewId: r.id, path: parsed.error });
  if (parsed.value.kind !== r.kind) throw new DomainError('invalid_recipe', { viewId: r.id, path: '$.kind' });
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    kind: r.kind as ViewRecipe['kind'],
    name: r.name,
    recipe: parsed.value,
    pinned: toBool(r.pinned),
    sortOrder: num(r.sort_order),
    source: r.source as SavedView['source'],
    warnings,
  };
}

export function toSetting<T = unknown>(r: Pick<SettingRecord, 'value'>): T {
  return JSON.parse(r.value) as T;
}
