// Verificación del libro (docs/PLAN-0.2.md §3). La cadena la escribe la unidad de trabajo (integrity/seal.ts);
// este servicio la pone en marcha en libros que ya tenían datos.
import type { Id } from '../types';
import { mutate, type CoreDeps } from '../uow';

export interface IntegrityService {
  /**
   * Activa la cadena en los espacios que tienen movimientos o historial anteriores a ella. Idempotente y barata
   * si no hay nada que hacer: se llama en cada arranque. Devuelve los espacios que activó.
   */
  ensureSealed(): Promise<Id[]>;
}

export function createIntegrityService(deps: CoreDeps): IntegrityService {
  return {
    async ensureSealed() {
      const pending = await deps.driver.all<{ id: string }>(
        `SELECT w.id FROM workspaces w
         WHERE NOT EXISTS (SELECT 1 FROM audit_chain c WHERE c.scope = w.id)
           AND (EXISTS (SELECT 1 FROM audit_log a WHERE a.workspace_id = w.id)
             OR EXISTS (SELECT 1 FROM transactions t WHERE t.workspace_id = w.id))
         ORDER BY w.id`,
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
    },
  };
}
