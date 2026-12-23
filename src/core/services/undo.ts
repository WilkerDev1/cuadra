// Deshacer una acción concreta: qué hizo, según su propio historial, y cómo anular movimientos dentro de la acción que
// la deshace. Lo usan los fijos (schedules.undo) y el reparto (allocation.undo).
import { DomainError } from '../errors';
import type { SqlExecutor } from '../ports';
import type { Id, IsoDate, Transaction } from '../types';
import type { UowCtx } from '../uow';
import { diffTransaction, type AuditRecordInput } from './audit';
import { applyEffects, linksOf, rulesFor } from './movement-guard';
import { legsOf, loadOne, writeEdits } from './transactions';

export interface PastAction {
  workspaceId: Id;
  /** De qué fue la acción. */
  entityId: Id | null;
  message: string;
  params: Record<string, unknown>;
  lines: Array<{ entityId: Id | null; path: string; old: unknown; new: unknown }>;
}

/** Una acción del historial con sus líneas. Si no es de las que se piden, `not_found`. */
export async function pastAction(tx: Pick<SqlExecutor, 'get' | 'all'>, actionId: Id, messages: readonly string[]): Promise<PastAction> {
  const row = await tx.get<{ workspace_id: Id | null; entity_id: Id | null; message: string; params: string | null }>('SELECT workspace_id, entity_id, message, params FROM audit_log WHERE id = ?', [actionId]);
  if (row === undefined || row.workspace_id === null || !messages.includes(row.message)) throw new DomainError('not_found', { entity: 'action', id: actionId });
  const lines = await tx.all<{ entity_id: Id | null; path: string; old_value: string | null; new_value: string | null }>('SELECT entity_id, path, old_value, new_value FROM audit_log_changes WHERE action_id = ? ORDER BY ord', [actionId]);
  const read = (json: string | null): unknown => (json === null ? null : JSON.parse(json));
  return {
    workspaceId: row.workspace_id,
    entityId: row.entity_id,
    message: row.message,
    params: JSON.parse(row.params ?? '{}') as Record<string, unknown>,
    lines: lines.map((l) => ({ entityId: l.entity_id, path: l.path, old: read(l.old_value), new: read(l.new_value) })),
  };
}

/**
 * Anula movimientos (con su otro lado) y lo que cuelga de ellos: deudas, impuestos. Lo cerrado o conciliado lo impide.
 * Los que ya estaban anulados se saltan. Sin historial: devuelve las líneas para la acción de quien llama.
 */
export async function voidMovements(ctx: UowCtx, closed: IsoDate | null, ids: readonly Id[], reason: string | null = null): Promise<AuditRecordInput['changes']> {
  const befores = new Map<Id, Transaction>();
  for (const id of ids) for (const leg of legsOf(await loadOne(ctx.tx, id))) if (leg.status === 'active') befores.set(leg.id, leg);
  if (befores.size === 0) return [];
  const now = ctx.clock.now().toISOString();
  const pairs = [...befores.values()].map((before) => ({ before, after: { ...before, status: 'voided' as const, voidReason: reason, voidedAt: now, updatedAt: now } }));
  const effects = rulesFor(await linksOf(ctx.tx, [...befores.keys()]), pairs, closed);
  for (const { before, after } of pairs) await writeEdits(ctx, before, after, now);
  return [...pairs.flatMap(({ before, after }) => diffTransaction(before, after).map((c) => ({ entityId: before.id, ...c }))), ...(await applyEffects(ctx, effects))];
}
