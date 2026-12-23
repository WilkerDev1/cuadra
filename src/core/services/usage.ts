// Cuánto hay guardado de cada módulo, para decirlo antes de apagarlo («3 facturas»). Apagar no borra: solo se cuenta lo
// que la persona escribió, no lo que se deduce del libro ni lo que la app creó sola (el catálogo, las tasas).
import type { Id } from '../types';
import type { CoreDeps } from '../uow';
import { NOT_BLANK } from './invoice-store';

/** Una consulta por módulo, con el espacio como único parámetro. Un módulo que no guarda nada suyo no está aquí. */
const COUNTS = {
  invoices: `SELECT COUNT(*) FROM invoices i WHERE i.workspace_id = ? AND i.status <> 'voided' AND ${NOT_BLANK}`,
  taxes: 'SELECT COUNT(*) FROM vouchers WHERE workspace_id = ? AND voided_at IS NULL',
  books: 'SELECT COUNT(*) FROM journal_entries WHERE workspace_id = ? AND voided_at IS NULL',
  // Un tope por categoría: el de un mes nuevo sustituye al de antes, no es otro. Con 0 se quitó.
  budget: `SELECT COUNT(*) FROM budget_lines b WHERE b.workspace_id = ? AND b.amount_minor > 0
    AND NOT EXISTS (SELECT 1 FROM budget_lines n WHERE n.workspace_id = b.workspace_id AND n.option_id = b.option_id AND n.direction = b.direction AND n.from_month > b.from_month)`,
  goals: 'SELECT COUNT(*) FROM goals WHERE workspace_id = ? AND closed_at IS NULL',
  subscriptions: `SELECT COUNT(*) FROM subscriptions u JOIN schedules s ON s.id = u.schedule_id
    WHERE s.workspace_id = ? AND u.unmarked_at IS NULL AND u.cancelled_on IS NULL AND s.ended_at IS NULL`,
  san: 'SELECT COUNT(*) FROM sans WHERE workspace_id = ? AND closed_at IS NULL',
} as const;

export type StoredModule = keyof typeof COUNTS;
export const STORED_MODULES = Object.keys(COUNTS) as StoredModule[];

export interface UsageService {
  /** Lo guardado en un espacio, por módulo. */
  byModule(workspaceId: Id): Promise<Record<StoredModule, number>>;
}

export function createUsageService(deps: CoreDeps): UsageService {
  return {
    async byModule(workspaceId) {
      const row = await deps.driver.get<Record<StoredModule, number>>(
        `SELECT ${STORED_MODULES.map((id) => `(${COUNTS[id]}) AS ${id}`).join(', ')}`,
        STORED_MODULES.map(() => workspaceId),
      );
      return Object.fromEntries(STORED_MODULES.map((id) => [id, Number(row?.[id] ?? 0)])) as Record<StoredModule, number>;
    },
  };
}
