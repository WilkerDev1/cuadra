// «Hasta que cobres» sobre el libro. La cuenta está en core/payday.ts; aquí se reúne lo que necesita: el dinero que hay hoy
// en cada cuenta, lo apartado y la agenda. Es la misma agenda de la proyección, así que las dos dicen lo mismo.
import { addDays } from '../dates';
import { untilPayday, type Payday } from '../payday';
import type { AccountType, Id } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { availableOf, reservedByAccount } from './available';
import { agendaItems, loadUpcoming, type ScheduleAgendaItem } from './schedules';

/** Más lejos que esto no es «hasta que cobres». */
const HORIZON_DAYS = 62;

export type PaydayView = Payday<ScheduleAgendaItem>;
export interface PaydayService {
  get(workspaceId: Id): Promise<PaydayView>;
}

export function createPaydayService(deps: CoreDeps): PaydayService {
  return {
    get: (workspaceId) =>
      readTx(deps, async (tx) => {
        const today = deps.clock.today();
        const st = await loadUpcoming(tx, workspaceId, today);
        const agenda = await agendaItems(tx, st, { from: today, to: addDays(today, HORIZON_DAYS) });
        const balances = new Map(
          (
            await tx.all<{ id: string; b: number }>(
              `SELECT account_id AS id, SUM(CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END) AS b FROM transactions
               WHERE workspace_id = ? AND status = 'active' AND date <= ? GROUP BY account_id`,
              [workspaceId, today],
            )
          ).map((r) => [r.id, Number(r.b)]),
        );
        const reserved = await reservedByAccount(tx, workspaceId);
        const accounts = [...st.ws.accounts.values()]
          .filter((a) => a.archived_at === null)
          .map((a) => ({
            id: a.id,
            type: a.type as AccountType,
            availableMinor: availableOf(a.type, balances.get(a.id) ?? 0, reserved.get(a.id) ?? 0),
            apart: a.held_for !== null,
          }));
        return untilPayday({ today, accounts, agenda });
      }),
  };
}
