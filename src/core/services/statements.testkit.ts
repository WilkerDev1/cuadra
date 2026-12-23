// Ayuda de PRUEBA: una conciliación ya hecha, sin pasar por el servicio, para probar qué pasa con lo conciliado.
// Terminada, deja su copia en el historial igual que la app: sin ella, `integrity.verify` la señala con razón.
import type { TestCuadra } from '../../test/harness';
import { createEventBus } from '../events';
import { statementDigests } from '../integrity/statement';
import type { Row } from '../ports';
import { selectColumns } from '../sql/rows';
import type { Id, IsoDate } from '../types';
import { mutate } from '../uow';
import { createAuditWriter } from './audit';

export async function seedStatement(
  h: TestCuadra,
  input: { workspaceId: Id; accountId: Id; transactionIds: readonly Id[]; status: 'open' | 'done'; throughDate?: IsoDate },
): Promise<Id> {
  const id = h.ids.next();
  const at = h.clock.now().toISOString();
  const { workspaceId, accountId } = input;
  await h.driver.run(
    `INSERT INTO statements (id, workspace_id, account_id, source, through_date, closing_minor, created_at, updated_at)
     VALUES (?, ?, ?, 'manual', ?, 0, ?, ?)`,
    [id, workspaceId, accountId, input.throughDate ?? '2026-06-30', at, at],
  );
  for (const txId of input.transactionIds) await h.driver.run('INSERT INTO statement_items (transaction_id, statement_id, created_at) VALUES (?, ?, ?)', [txId, id, at]);
  if (input.status === 'open') return id;
  await h.driver.run("UPDATE statements SET status = 'done', done_at = ? WHERE id = ?", [at, id]);
  const row = await h.driver.get<Row>(`SELECT ${selectColumns('statements')} FROM statements WHERE id = ?`, [id]);
  const copy = { ...row, digest: (await statementDigests(h.driver, { id })).get(id) };
  const deps = { driver: h.driver, clock: h.clock, ids: h.ids, events: createEventBus(), audit: createAuditWriter({ clock: h.clock, ids: h.ids }), locale: 'es-DO' };
  await mutate(deps, workspaceId, 'reconciliation.finish', (ctx) =>
    ctx.audit.record(ctx.tx, {
      workspaceId, action: 'reconcile', entityType: 'statement', entityId: id, accountId, batchId: null, message: 'audit.statement.done', params: {}, changes: [{ entityId: id, path: '*', new: copy }],
    }),
  );
  return id;
}
