// «Hasta que cobres» sobre el libro. La cuenta está en core/payday.ts; aquí se reúne lo que necesita: el dinero que hay hoy
// en cada cuenta, lo apartado y la agenda. Es la misma agenda de la proyección, así que las dos dicen lo mismo.
import { addDays } from '../dates';
import { untilPayday, type Payday } from '../payday';
import type { AccountType, Id } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { spaceMoney } from './balances';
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
        const money = await spaceMoney(tx, workspaceId, today);
        const accounts = money.accounts.flatMap((m) => {
          const account = st.ws.accounts.get(m.accountId);
          if (account === undefined || account.archived_at !== null) return [];
          return [{ id: m.accountId, type: account.type as AccountType, availableMinor: m.availableMinor, apart: money.held.has(m.accountId) }];
        });
        return untilPayday({ today, accounts, agenda });
      }),
  };
}
