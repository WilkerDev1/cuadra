// Cuentas de un vistazo: el total y, de cada una, si alcanza para lo que viene y cuándo se comprobó por última vez. El
// dinero sale de balances.ts; aquí solo se decide qué conviene mirar.
import { addDays, monthKey, monthRange } from '../dates';
import type { SqlExecutor } from '../ports';
import type { AccountType, CashCount, Id, IsoDate, Minor } from '../types';
import { spaceMoney, type SpaceMoney } from './balances';
import { agendaItems, loadUpcoming } from './schedules';
import { requireWorkspace } from './workspaces';

/** Días que una caja contada alguna vez puede pasar moviéndose sin contarse otra vez. */
export const COUNT_EVERY_DAYS = 7;
/** Lo mismo al conciliar: un mes y lo que tarda el banco en sacar el estado de cuenta. */
export const RECONCILE_EVERY_DAYS = 45;

export interface AccountStanding {
  accountId: Id;
  /** Lo que falta por salir de ella hasta fin de mes. */
  committedMinor: Minor;
  /** Lo que le falta para cubrirlo sin tocar lo apartado. 0: alcanza, o es una tarjeta. */
  shortMinor: Minor;
  lastCount: Pick<CashCount, 'id' | 'date' | 'differenceMinor'> | null;
  /** La última conciliación terminada. */
  reconciled: { statementId: Id; throughDate: IsoDate } | null;
  openStatementId: Id | null;
  /**
   * Se contaba o se conciliaba, hace tiempo de la última vez y se ha movido después. Quien nunca lo ha hecho no recibe
   * ningún aviso.
   */
  overdue: 'count' | 'reconcile' | null;
}

/** Las cuentas activas, en su orden. Los totales son los de todo el espacio. */
export interface AccountsOverview extends Pick<SpaceMoney, 'totalMinor' | 'availableMinor' | 'reservedMinor' | 'scheduledMinor' | 'archivedMinor'> {
  accounts: AccountStanding[];
}

type CheckRow = {
  id: string;
  count_id: string | null;
  count_date: string | null;
  count_difference: number | null;
  done_id: string | null;
  through_date: string | null;
  open_id: string | null;
  last_moved: string | null;
  last_recorded: string | null;
  count_at: string | null;
};

export async function accountsOverview(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<AccountsOverview> {
  await requireWorkspace(tx, workspaceId);
  const st = await loadUpcoming(tx, workspaceId, today);
  const agenda = await agendaItems(tx, st, { from: today, to: monthRange(monthKey(today)).to });
  const money = await spaceMoney(tx, workspaceId, today, agenda);
  const rows = await tx.all<CheckRow>(
    `SELECT a.id, c.id AS count_id, c.date AS count_date, c.counted_minor - c.expected_minor AS count_difference, c.created_at AS count_at,
       d.id AS done_id, d.through_date, (SELECT o.id FROM statements o WHERE o.account_id = a.id AND o.status = 'open') AS open_id,
       (SELECT MAX(t.date) FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date <= :today) AS last_moved,
       CASE WHEN c.id IS NULL THEN NULL ELSE (SELECT MAX(t.recorded_at) FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date <= :today) END AS last_recorded
     FROM accounts a
     LEFT JOIN cash_counts c ON c.id = (SELECT x.id FROM cash_counts x WHERE x.account_id = a.id ORDER BY x.created_at DESC, x.id DESC LIMIT 1)
     LEFT JOIN statements d ON d.id = (SELECT s.id FROM statements s WHERE s.account_id = a.id AND s.status = 'done' ORDER BY s.through_date DESC, s.created_at DESC LIMIT 1)
     WHERE a.workspace_id = :ws AND a.archived_at IS NULL AND a.held_for IS NULL`,
    { ws: workspaceId, today },
  );
  const checks = new Map(rows.map((r) => [r.id, r]));
  return {
    totalMinor: money.totalMinor,
    availableMinor: money.availableMinor,
    reservedMinor: money.reservedMinor,
    scheduledMinor: money.scheduledMinor,
    archivedMinor: money.archivedMinor,
    accounts: money.accounts
      .filter((m) => m.inTotal)
      .map((m): AccountStanding => {
        const r = checks.get(m.accountId)!;
        const committedMinor = m.committedMinor ?? 0;
        return {
          accountId: m.accountId,
          committedMinor,
          shortMinor: m.availableMinor === null ? 0 : Math.max(0, committedMinor - m.availableMinor),
          lastCount: r.count_id === null ? null : { id: r.count_id, date: r.count_date!, differenceMinor: Number(r.count_difference) },
          reconciled: r.done_id === null ? null : { statementId: r.done_id, throughDate: r.through_date! },
          openStatementId: r.open_id,
          overdue: overdueOf(st.ws.accounts.get(m.accountId)!.type as AccountType, r, today),
        };
      }),
  };
}

function overdueOf(type: AccountType, r: CheckRow, today: IsoDate): AccountStanding['overdue'] {
  if (type === 'cash') {
    const old = r.count_date !== null && r.count_date < addDays(today, -COUNT_EVERY_DAYS);
    return old && r.last_recorded !== null && r.last_recorded > r.count_at! ? 'count' : null;
  }
  if (r.open_id !== null || r.through_date === null) return null;
  return r.through_date < addDays(today, -RECONCILE_EVERY_DAYS) && r.last_moved !== null && r.last_moved > r.through_date ? 'reconcile' : null;
}
