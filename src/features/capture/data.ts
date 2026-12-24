// Lo que Anotar lee por su cuenta. Cada consulta dice de qué tablas sale (src/test/queryTables.test.ts lo comprueba).
import { def, FIELD_TABLES, GOAL_TABLES, TAX_TABLES, tablesOf, TX_ONE_TABLES, TX_TABLES } from '../../app/data/queryDefs';
import type { BatchInput, CaptureInput, CreateManyDraft, Id, IsoDate, TableName, TransferDraft, TxDraft } from '../../core';

/** Lo que se mira antes de guardar: repetidos, saldo que quedaría y avisos ya contestados. */
const CHECK_TABLES: TableName[] = tablesOf('transactions', 'transaction_field_values', 'transaction_groups', 'accounts', 'fields', GOAL_TABLES, 'signal_reviews');

/** Las del lote que se completa y lo que decide si cada fila vale: cuentas, campos, impuestos, cierres y ajustes. */
const BATCH_PREVIEW_TABLES: TableName[] = tablesOf('batches', 'transactions', 'transaction_field_values', 'transaction_groups', 'accounts', FIELD_TABLES, 'taxes', 'settings', 'period_closings', 'workspaces', 'audit_log');

export const captureDefs = {
  /** Avisos suaves de lo que se está escribiendo. `draft` null: nada que mirar todavía (la consulta va apagada). */
  check: (ws: Id, draft: TxDraft | TransferDraft | null, editingId?: Id) =>
    def(['capture.check', ws, draft, editingId ?? null], CHECK_TABLES, (c) => c.transactions.check(ws, draft!, editingId === undefined ? {} : { editingId })),
  suggest: (ws: Id, prefix: string, kind: 'income' | 'expense') =>
    def(['capture.suggest', ws, prefix, kind], tablesOf('transactions', 'transaction_field_values', 'transaction_groups', 'transaction_taxes', FIELD_TABLES), (c) => c.transactions.suggestDescriptions(ws, prefix, { kind, limit: 8 })),
  fill: (ws: Id) => def(['capture.fill', ws], tablesOf(TX_TABLES, 'debt_entries', 'statement_lines', 'option_taxes'), (c) => c.transactions.fillContext(ws)),
  optionCounts: (ws: Id, fieldId: Id | undefined, kind: 'income' | 'expense') =>
    def(['capture.optionCounts', ws, fieldId ?? null, kind], tablesOf('transactions', 'transaction_field_values', FIELD_TABLES, 'accounts', 'settings', 'workspaces'), (c) =>
      c.queries.summarize(ws, { filter: { period: { preset: 'last_12_months' }, kinds: [kind] }, groupBy: { by: 'field', fieldId: fieldId! } }),
    ),
  duplicate: (ws: Id, id: Id) => def(['capture.duplicate', ws, id], tablesOf(TX_ONE_TABLES, 'accounts', FIELD_TABLES, TAX_TABLES, 'period_closings', 'workspaces'), (c) => c.transactions.duplicate(id)),
  /** El número de lo ya anotado a lo que se parece cada fila; null si a nada. */
  reviewCheck: (ws: Id, drafts: ReadonlyArray<CreateManyDraft | null>) =>
    def(['capture.reviewCheck', ws, drafts], CHECK_TABLES, (c) =>
      Promise.all(
        drafts.map(async (d) => {
          if (d === null || d.kind === 'opening') return null;
          const hit = (await c.transactions.check(ws, d)).find((w) => w.code === 'possible_duplicate');
          return hit?.code === 'possible_duplicate' ? hit.seq : null;
        }),
      ),
    ),
  preview: (ws: Id, input: CaptureInput) => def(['capture.preview', ws, input], tablesOf('accounts', FIELD_TABLES, 'taxes', 'period_closings', 'workspaces'), (c) => c.batches.previewCapture(input)),
  /** El pie de un lote de cualquier clase mientras se escribe: la suma del papel, cada fila y si cuadra. */
  batchPreview: (ws: Id, input: BatchInput) => def(['capture.batchPreview', ws, input], BATCH_PREVIEW_TABLES, (c) => c.batches.preview(input)),
  batchRepeat: (ws: Id, batchId: Id, date: IsoDate) =>
    def(['capture.batchRepeat', ws, batchId, date], tablesOf('batches', 'transactions', 'transaction_field_values', 'transaction_taxes', 'accounts', FIELD_TABLES, 'taxes', 'period_closings', 'workspaces'), (c) => c.batches.repeat(batchId, { date })),
  batchRecurring: (ws: Id) => def(['capture.batchRecurring', ws], ['batches', 'transactions'], (c) => c.batches.recurring(ws)),
};
