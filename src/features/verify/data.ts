// Las consultas de Verificar. Comprobar lee casi todo el libro: se vuelve a hacer cuando algo de eso cambia.
import type { Id, TableName, VerifyOptions } from '../../core';
import { CLOSING_TABLES, def } from '../../app/data/queryDefs';

const BOOK: TableName[] = [
  'workspaces', 'audit_log', 'accounts', 'fields', 'field_options', 'transactions', 'transaction_groups',
  'transaction_field_values', 'attachments', 'debts', 'debt_entries', 'schedules', 'schedule_field_values', 'schedule_occurrences',
  'period_closings', 'cash_counts', 'contacts', 'taxes', 'invoices', 'invoice_lines', 'invoice_payments', 'statements', 'statement_lines',
  'statement_items', 'ledger_accounts', 'ledger_links', 'journal_entries', 'journal_lines', 'budget_lines', 'goals', 'goal_moves',
  'option_taxes', 'option_fiscal', 'debt_entry_taxes', 'fiscal_profiles', 'vouchers', 'voucher_links', 'fiscal_sequences', 'filings',
  'ledger_notes', 'subscriptions', 'card_terms', 'sans', 'san_members', 'san_payments', 'verification_codes', 'transaction_taxes',
];

export const verifyDefs = {
  run: (ws: Id, onProgress?: VerifyOptions['onProgress']) =>
    def(['integrity.verify', ws], BOOK, (c) => c.integrity.verify(ws, onProgress === undefined ? {} : { onProgress })),
  check: (code: string) => def(['integrity.verifyCode', code], BOOK, (c) => c.integrity.verifyCode(code)),
  /** El cierre que emitió ese código, para abrirlo. */
  closing: (ws: Id, code: string) => def(['integrity.closing', ws, code], CLOSING_TABLES, async (c) => (await c.closings.list(ws)).find((x) => x.code === code) ?? null),
};
