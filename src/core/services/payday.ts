// «Hasta que cobres» sobre el libro. La cuenta está en core/payday.ts; aquí se reúne lo que necesita: el dinero que hay hoy
// en cada cuenta, lo apartado y la agenda. Es la misma agenda de la proyección, así que las dos dicen lo mismo.
import { addDays } from '../dates';
import { untilPayday, type Payday, type PaydayAccount } from '../payday';
import type { SqlExecutor } from '../ports';
import type { AccountType, Id, IsoDate } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { spaceMoney } from './balances';
import { agendaItems, loadUpcoming, type ScheduleAgendaItem, type UpcomingState } from './schedules';

/** Más lejos que esto no es «hasta que cobres». */
const HORIZON_DAYS = 62;

export type PaydayView = Payday<ScheduleAgendaItem>;
export interface PaydayService {
  /** `days`: hasta cuándo mirar lo que sale si no hay un ingreso fijo por delante. Sin decirlo, sin él no hay cifra. */
  get(workspaceId: Id, opts?: { days?: number }): Promise<PaydayView>;
}

export async function loadPayday(tx: SqlExecutor, workspaceId: Id, today: IsoDate, days?: number): Promise<{ view: PaydayView; accounts: PaydayAccount[]; st: UpcomingState }> {
  const st = await loadUpcoming(tx, workspaceId, today);
  const agenda = await agendaItems(tx, st, { from: today, to: addDays(today, Math.max(HORIZON_DAYS, days ?? 0)) });
  const { accounts: money } = await spaceMoney(tx, workspaceId, today);
  const accounts = money
    .filter((m) => m.inTotal)
    .map((m) => ({ id: m.accountId, type: st.ws.accounts.get(m.accountId)!.type as AccountType, availableMinor: m.availableMinor }));
  return { view: untilPayday({ today, accounts, agenda, ...(days === undefined ? {} : { otherwise: addDays(today, days) }) }), accounts, st };
}

export function createPaydayService(deps: CoreDeps): PaydayService {
  return {
    get: (workspaceId, opts = {}) => readTx(deps, async (tx) => (await loadPayday(tx, workspaceId, deps.clock.today(), opts.days)).view),
  };
}
