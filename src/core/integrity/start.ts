// Puesta en marcha de la cadena en libros que ya tenían datos: los de una versión anterior o un respaldo suyo.
import type { Id } from '../types';
import { mutate, type CoreDeps } from '../uow';

/**
 * Activa la cadena en los espacios (o solo en uno) que no la tienen y devuelve cuáles. Si a un libro le borran la
 * cadena entera, aquí también la estrena: lo delatan los códigos emitidos y la fecha desde la que cubre.
 */
export async function ensureSealed(deps: CoreDeps, only?: Id): Promise<Id[]> {
  const pending = await deps.driver.all<{ id: string }>(
    `SELECT w.id FROM workspaces w
     WHERE NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.scope = w.id)
       AND CASE WHEN :only IS NOT NULL THEN w.id = :only
         ELSE EXISTS (SELECT 1 FROM audit_log a WHERE a.workspace_id = w.id)
           OR EXISTS (SELECT 1 FROM transactions t WHERE t.workspace_id = w.id) END
     ORDER BY w.id`,
    { only: only ?? null },
  );
  for (const { id } of pending) {
    await mutate(deps, id, 'integrity.start', async (ctx) => {
      const n = await ctx.tx.get<{ n: number }>('SELECT COUNT(*) AS n FROM transactions WHERE workspace_id = ?', [id]);
      await ctx.audit.record(ctx.tx, {
        workspaceId: id,
        action: 'seal',
        entityType: 'workspace',
        entityId: id,
        accountId: null,
        batchId: null,
        message: 'audit.integrity.start',
        params: { movements: n?.n ?? 0 },
        changes: [],
      });
    });
  }
  return pending.map((p) => p.id);
}
