// Lo que Anotar lee por su cuenta. Cada consulta dice de qué tablas sale (src/test/queryTables.test.ts lo comprueba).
import { def, TX_TABLES } from '../../app/data/queryDefs';
import type { CaptureInput, CreateManyDraft, Id, TransferDraft, TxDraft } from '../../core';

export const captureDefs = {
  /** Avisos suaves de lo que se está escribiendo. `draft` null: nada que mirar todavía (la consulta va apagada). */
  check: (ws: Id, draft: TxDraft | TransferDraft | null, editingId?: Id) =>
    def(['capture.check', ws, draft, editingId ?? null], ['transactions', 'transaction_field_values', 'accounts'], (c) => c.transactions.check(ws, draft!, editingId === undefined ? {} : { editingId })),
  suggest: (ws: Id, prefix: string, kind: 'income' | 'expense') =>
    def(['capture.suggest', ws, prefix, kind], ['transactions', 'transaction_field_values'], (c) => c.transactions.suggestDescriptions(ws, prefix, { kind, limit: 8 })),
  fill: (ws: Id) => def(['capture.fill', ws], [...TX_TABLES, 'taxes', 'option_taxes'], (c) => c.transactions.fillContext(ws)),
  optionCounts: (ws: Id, fieldId: Id | undefined, kind: 'income' | 'expense') =>
    def(['capture.optionCounts', ws, fieldId ?? null, kind], ['transactions', 'transaction_field_values', 'field_options'], (c) =>
      c.queries.summarize(ws, { filter: { period: { preset: 'last_12_months' }, kinds: [kind] }, groupBy: { by: 'field', fieldId: fieldId! } }),
    ),
  duplicate: (ws: Id, id: Id) => def(['capture.duplicate', ws, id], ['transactions', 'transaction_field_values', 'fields', 'field_options'], (c) => c.transactions.duplicate(id)),
  /** El número de lo ya anotado a lo que se parece cada fila; null si a nada. */
  reviewCheck: (ws: Id, drafts: ReadonlyArray<CreateManyDraft | null>) =>
    def(['capture.reviewCheck', ws, drafts], ['transactions', 'transaction_field_values', 'accounts'], (c) =>
      Promise.all(
        drafts.map(async (d) => {
          if (d === null || d.kind === 'opening') return null;
          const hit = (await c.transactions.check(ws, d)).find((w) => w.code === 'possible_duplicate');
          return hit?.code === 'possible_duplicate' ? hit.seq : null;
        }),
      ),
    ),
  preview: (ws: Id, input: CaptureInput) => def(['capture.preview', ws, input], ['accounts', 'fields', 'field_options'], (c) => c.batches.previewCapture(input)),
};
