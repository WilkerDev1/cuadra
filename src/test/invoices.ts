// Una factura ya hecha, para pruebas que van de otra cosa: la fila tal cual, sin libreta ni comprobante, y si está
// emitida, la acción que la app habría dejado (la verificación compara con ella).
import { createEventBus } from '../core/events';
import { invoiceCopy } from '../core/invoice-copy';
import { createAuditWriter } from '../core/services/audit';
import { insertSql, recordValues, type InvoiceRecord } from '../core/sql/rows';
import type { Id, Minor } from '../core/types';
import { mutate } from '../core/uow';
import type { TestCuadra } from './harness';

const AT = '2026-06-15T12:00:00.000Z';

export async function seedInvoice(
  h: Pick<TestCuadra, 'driver' | 'clock' | 'ids'>,
  workspaceId: Id,
  { totalMinor = 50_000, ...data }: Partial<Omit<InvoiceRecord, 'workspace_id' | 'total_minor' | 'subtotal_minor'>> & { totalMinor?: Minor } = {},
): Promise<Id> {
  const draft = data.status === 'draft';
  const row: InvoiceRecord = {
    id: h.ids.next(), workspace_id: workspaceId, kind: 'invoice', number: draft ? null : 1, status: 'issued', contact_option_id: null, issue_date: '2026-06-01', due_date: null,
    fiscal_number: null, category_option_id: null, notes: '', subtotal_minor: totalMinor, discount_minor: 0, tax_minor: 0, total_minor: totalMinor, quote_id: null, debt_entry_id: null,
    issued_at: draft ? null : AT, voided_at: null, void_reason: null, created_at: AT, updated_at: AT, related_invoice_id: null, ...data,
  };
  const deps = { driver: h.driver, clock: h.clock, ids: h.ids, events: createEventBus(), audit: createAuditWriter(h), locale: 'es-DO' };
  await mutate(deps, workspaceId, 'prueba', async (ctx) => {
    await ctx.tx.run(insertSql('invoices'), recordValues('invoices', row));
    ctx.touch('invoices');
    if (draft) return;
    await ctx.audit.record(ctx.tx, {
      workspaceId, action: 'issue', entityType: 'invoice', entityId: row.id, accountId: null, batchId: null, message: 'audit.invoice.issue', params: { number: row.number },
      changes: [{ entityId: row.id, path: '*', new: invoiceCopy(row, []) }],
    });
  });
  return row.id;
}
