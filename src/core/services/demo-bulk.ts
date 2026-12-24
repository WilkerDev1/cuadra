// Muchos lotes de una vez en la base DESECHABLE donde se arma un libro de ejemplo (services/demo.ts). Nunca en el
// libro de una persona: escribe con los disparadores apagados (modo mantenimiento) y sin comprobar la salida, que lo
// hace quien luego mete el libro (leaveMaintenance, en install). Las reglas no están aquí: cada lote se calcula con las
// mismas funciones que batches.capture y transactions.createMany, y esto solo junta lo que ellas guardarían.
// demo-builder.test.ts compara los dos caminos, tabla por tabla.
import { sealCreations, type CreationAction } from '../integrity/seal';
import { runSeries, type SqlStep, type SqlValue } from '../ports';
import { multiInsertColumnsSteps, multiInsertSteps, recordValues } from '../sql/rows';
import type { Id } from '../types';
import type { CoreDeps } from '../uow';
import { auditRecordsOf, type AuditRecordInput } from './audit';
import { enterMaintenance, MAINTENANCE_KEY } from './backup';
import { captureAuditEntry, captureBatch, parseCaptureInContext, type CaptureInput } from './batches';
import { advanceContext, batchAuditEntry, buildRows, planBatch, type CreateManyInput, type PlannedBatch } from './transactions';
import { loadWorkspaceContext } from './validation';
import { insertVouchers, vouchersOf, type NewVoucher } from './voucher-store';

/** Lo que se guardaría con una llamada a batches.capture o a transactions.createMany. `at` pone su fecha en el reloj. */
export type BulkBatch = { at(): void } & ({ kind: 'capture'; input: CaptureInput } | { kind: 'block'; input: CreateManyInput });

export interface BulkSaved {
  batchId: Id;
  /** Un id por borrador, en el mismo orden (transferencia → su lado de salida). */
  ids: Id[];
}

/** Los guarda todos en una transacción. Ninguno puede llevar saldo inicial: eso se mira en la base, y aún no están. */
export async function saveInBulk(
  deps: Pick<CoreDeps, 'driver' | 'clock' | 'ids' | 'locale'>,
  workspaceId: Id,
  batches: readonly BulkBatch[],
  touch: Parameters<typeof insertVouchers>[0]['touch'],
): Promise<BulkSaved[]> {
  const { clock, ids } = deps;
  return deps.driver.transaction(async (tx) => {
    const ws = await loadWorkspaceContext(tx, workspaceId, { withVolume: true });
    const nextSeq = new Map<Id, number>([...ws.accounts].map(([id, a]) => [id, Number(a.next_seq)]));
    const batchRows: SqlValue[][] = [];
    const txRows: SqlValue[][] = [];
    /** Los valores de lista aparte: son los más, y sin las columnas vacías se enlazan la mitad de parámetros. */
    const optionRows: SqlValue[][] = [];
    const valueRows: SqlValue[][] = [];
    const taxRows: SqlValue[][] = [];
    const vouchers: NewVoucher[] = [];
    const auditRows: SqlValue[][] = [];
    const changeRows: SqlValue[][] = [];
    const actions: CreationAction[] = [];
    const used = new Set<Id>();
    const saved: BulkSaved[] = [];

    const plan = async (batch: BulkBatch): Promise<{ planned: PlannedBatch; entry: AuditRecordInput }> => {
      if (batch.kind === 'block') {
        const planned = await planBatch({ tx, clock, ids }, ws, batch.input);
        return { planned, entry: batchAuditEntry(batch.input, planned) };
      }
      const { input } = batch;
      const parsed = parseCaptureInContext(ws, deps.locale, input);
      if (parsed.valid.length === 0 || parsed.rowErrors.length > 0) {
        throw new Error(`demo: la captura «${input.label ?? ''}» tiene errores (${parsed.rowErrors.length})`);
      }
      const mismatch = parsed.control !== null && parsed.control !== parsed.sumMinor;
      const planned = await planBatch({ tx, clock, ids }, ws, captureBatch(input, parsed, mismatch && input.acceptControlMismatch === true));
      return { planned, entry: captureAuditEntry(workspaceId, input.accountId, planned.batchId, input, parsed, mismatch) };
    };

    for (const batch of batches) {
      batch.at();
      const { planned, entry } = await plan(batch);
      if (planned.rows.some((r) => r.kind === 'opening')) throw new Error('demo: un saldo inicial no entra en bloque');
      const at = clock.now().toISOString();
      const built = buildRows(workspaceId, planned.rows, planned.batchId, at, nextSeq);
      advanceContext(ws, planned.rows, nextSeq);
      batchRows.push(recordValues('batches', planned.record));
      for (const r of built.records) {
        txRows.push(recordValues('transactions', r));
        used.add(r.account_id);
      }
      for (const v of built.values) {
        if (v.value_option_id !== null && v.value_text === null && v.value_number === null && v.value_date === null && v.value_bool === null) {
          optionRows.push([v.transaction_id, v.field_id, v.value_option_id]);
        } else valueRows.push(recordValues('transaction_field_values', v));
      }
      for (const x of built.taxes) taxRows.push(recordValues('transaction_taxes', x));
      for (const v of vouchersOf(ws, planned.rows)) vouchers.push({ ...v, at });

      const { record, changes } = auditRecordsOf(ids.next(), at, entry);
      auditRows.push(recordValues('audit_log', record));
      for (const c of changes) changeRows.push(recordValues('audit_log_changes', c));
      actions.push({ record, changes, movementIds: built.records.map((r) => r.id) });
      saved.push({ batchId: planned.batchId, ids: planned.items.map((it) => it.rows[0]!.id) });
    }

    const inTrips = async (steps: readonly SqlStep[]) => {
      for (let at = 0; at < steps.length; at += 20) await runSeries(tx, steps.slice(at, at + 20));
    };
    // Los disparadores, apagados solo mientras entran los movimientos: el número de cada uno ya está reservado y el
    // sello se calcula al final, así que no hace falta que vigilen ni apunten fila a fila.
    await enterMaintenance(tx, clock.now().toISOString());
    await inTrips([
      ...multiInsertSteps('batches', batchRows, 500),
      ...[...used].map((id) => ({ sql: 'UPDATE accounts SET next_seq = ? WHERE id = ?', params: [nextSeq.get(id)!, id] })),
      ...multiInsertSteps('transactions', txRows, 500),
      ...multiInsertColumnsSteps('transaction_field_values', ['transaction_id', 'field_id', 'value_option_id'], optionRows, 1000),
      ...multiInsertSteps('transaction_field_values', valueRows, 500),
      ...multiInsertSteps('transaction_taxes', taxRows, 500),
      { sql: "DELETE FROM settings WHERE scope_id = '' AND key = ?", params: [MAINTENANCE_KEY] },
    ]);
    await insertVouchers({ tx, clock, ids, touch }, workspaceId, vouchers, { shared: false });
    await inTrips([...multiInsertSteps('audit_log', auditRows, 500), ...multiInsertSteps('audit_log_changes', changeRows, 500)]);
    await sealCreations(tx, workspaceId, actions);
    return saved;
  });
}
