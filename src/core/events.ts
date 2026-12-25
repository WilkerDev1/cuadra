// Eventos de cambio (ARCHITECTURE.md 3.6): tras cada COMMIT el núcleo emite UN ChangeEvent con las tablas
// tocadas. La UI invalida sus consultas con esto (5.1); nadie invalida a mano. Lleva además la acción de historial que se
// guardó y los hechos (facts.ts), para avisar o celebrar sin volver a preguntar.
import type { DomainFact } from './facts';
import type { AuditAction, Id } from './types';

export type TableName =
  | 'workspaces'
  | 'accounts'
  | 'transactions'
  | 'transaction_field_values'
  | 'batches'
  | 'fields'
  | 'field_options'
  | 'saved_views'
  | 'audit_log'
  | 'settings'
  | 'schedules'
  | 'schedule_field_values'
  | 'schedule_occurrences'
  | 'debts'
  | 'debt_entries'
  | 'period_closings'
  | 'cash_counts'
  | 'signal_reviews'
  | 'verification_codes'
  | 'contacts'
  | 'taxes'
  | 'transaction_taxes'
  | 'invoices'
  | 'invoice_lines'
  | 'invoice_payments'
  | 'statements'
  | 'statement_lines'
  | 'statement_items'
  | 'ledger_accounts'
  | 'ledger_links'
  | 'journal_entries'
  | 'journal_lines'
  | 'budget_lines'
  | 'goals'
  | 'goal_moves'
  | 'attachments'
  | 'transaction_groups'
  | 'option_taxes'
  | 'option_fiscal'
  | 'debt_entry_taxes'
  | 'fiscal_profiles'
  | 'vouchers'
  | 'voucher_links'
  | 'fiscal_sequences'
  | 'filings'
  | 'questions'
  | 'question_items'
  | 'ledger_notes'
  | 'subscriptions'
  | 'card_terms'
  | 'sans'
  | 'san_members'
  | 'san_payments'
  | 'agent_proposals';

export const TABLE_NAMES = [
  'workspaces',
  'accounts',
  'transactions',
  'transaction_field_values',
  'batches',
  'fields',
  'field_options',
  'saved_views',
  'audit_log',
  'settings',
  'schedules',
  'schedule_field_values',
  'schedule_occurrences',
  'debts',
  'debt_entries',
  'period_closings',
  'cash_counts',
  'signal_reviews',
  'verification_codes',
  'contacts',
  'taxes',
  'transaction_taxes',
  'invoices',
  'invoice_lines',
  'invoice_payments',
  'statements',
  'statement_lines',
  'statement_items',
  'ledger_accounts',
  'ledger_links',
  'journal_entries',
  'journal_lines',
  'budget_lines',
  'goals',
  'goal_moves',
  'attachments',
  'transaction_groups',
  'option_taxes',
  'option_fiscal',
  'debt_entry_taxes',
  'fiscal_profiles',
  'vouchers',
  'voucher_links',
  'fiscal_sequences',
  'filings',
  'questions',
  'question_items',
  'ledger_notes',
  'subscriptions',
  'card_terms',
  'sans',
  'san_members',
  'san_payments',
  'agent_proposals',
] as const satisfies readonly TableName[];

export interface ChangeEvent {
  workspaceId: Id | null;
  tables: TableName[];
  /** Quién lo hizo: «schedules.runDue», «closings.close»… Lo automático (`schedules.runDue`, `import.*`, `demo.*`, `backup.*`) no se avisa uno por uno. */
  reason: string;
  /** Lo que se escribió en el historial. null: no dejó acción, o fueron muchas de golpe (datos de ejemplo). */
  action: EventAction | null;
  /** Umbrales que se cruzaron con este guardado. Casi siempre vacío. */
  facts: readonly DomainFact[];
}
export interface EventAction {
  id: Id;
  action: AuditAction;
  entityType: string;
  entityId: Id | null;
  params: Record<string, unknown> | null;
}

export type ChangeListener = (e: ChangeEvent) => void;

export interface EventBus {
  subscribe(listener: ChangeListener): () => void;
  /** Sin `action` ni `facts` se entienden vacíos. */
  emit(e: Omit<ChangeEvent, 'action' | 'facts'> & Partial<Pick<ChangeEvent, 'action' | 'facts'>>): void;
  /** Oyentes activos (diagnóstico y pruebas). */
  readonly size: number;
}

/**
 * Bus síncrono. Un oyente que lanza no impide que reciban el evento los demás ni rompe la mutación
 * (que ya hizo COMMIT): el error va a `onListenerError` (por defecto, console.error).
 */
export function createEventBus(opts: { onListenerError?: (error: unknown, e: ChangeEvent) => void } = {}): EventBus {
  const listeners = new Set<ChangeListener>();
  const onError = opts.onListenerError ?? ((error: unknown) => console.error('[cuadra] oyente de cambios falló', error));
  return {
    subscribe(listener) {
      // Un envoltorio por suscripción: suscribir dos veces la misma función da dos entregas independientes.
      const entry: ChangeListener = (e) => listener(e);
      listeners.add(entry);
      return () => {
        listeners.delete(entry);
      };
    },
    emit(e) {
      const frozen: ChangeEvent = Object.freeze({
        ...e,
        tables: Object.freeze([...e.tables]) as TableName[],
        action: e.action ?? null,
        facts: Object.freeze([...(e.facts ?? [])]),
      });
      for (const listener of [...listeners]) {
        try {
          listener(frozen);
        } catch (error) {
          onError(error, frozen);
        }
      }
    },
    get size() {
      return listeners.size;
    },
  };
}
