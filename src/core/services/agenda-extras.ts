// Lo que entra en la agenda sin ser un fijo, una deuda ni un movimiento con fecha: el corte de una tarjeta por pagar y el
// doble sueldo que se espera en diciembre. Se calcula cada vez; no se guarda.
import { christmasBonus, isBonusText, isSalaryText } from '../salary-bonus';
import type { SqlExecutor } from '../ports';
import type { FieldValues, IsoDate, Schedule } from '../types';
import { cardsWithTerms } from './cards';
import { openOccurrences, rowsOf } from './schedule-store';
import type { ScheduleAgendaItem, UpcomingState } from './schedules';

/** Cómo se anota al llegar: así deja de esperarse (isBonusText). */
export const BONUS_DESCRIPTION = 'Doble sueldo';

/** El último corte de cada tarjeta, si vence hasta `to` y falta algo que ni un fijo ni una fecha ya puesta cubren. */
export async function cardItems(tx: SqlExecutor, st: UpcomingState, planned: readonly ScheduleAgendaItem[], to: IsoDate): Promise<ScheduleAgendaItem[]> {
  const cards = await cardsWithTerms(tx, st.ws.workspace.id, st.today);
  return cards.flatMap(({ accountId, name, bill }) => {
    if (bill === null || bill.leftMinor === 0 || bill.dueOn > to) return [];
    const limit = bill.dueOn > st.today ? bill.dueOn : st.today;
    const covered = planned.reduce((s, i) => (i.kind === 'transfer' && i.toAccountId === accountId && i.date <= limit && i.reason !== 'paused' ? s + i.amountMinor : s), 0);
    const amountMinor = bill.leftMinor - covered;
    if (amountMinor <= 0) return [];
    return [{
      key: `c:${accountId}:${bill.closedOn}`,
      source: 'card' as const,
      date: bill.dueOn,
      dueDate: bill.dueOn,
      description: name,
      kind: 'transfer' as const,
      amountMinor,
      amountIsEstimate: false,
      accountId: null,
      toAccountId: accountId,
      scheduleId: null,
      debtId: null,
      transactionId: null,
      mode: null,
      state: bill.dueOn < st.today ? ('overdue' as const) : bill.dueOn === st.today ? ('today' as const) : ('upcoming' as const),
      reason: 'confirm' as const,
    }];
  });
}

const isSalary = (st: UpcomingState, s: Pick<Schedule, 'kind' | 'description'> & { values: FieldValues }): boolean =>
  s.kind === 'income' &&
  !isBonusText(s.description) &&
  (isSalaryText(s.description) ||
    Object.values(s.values).some((v) => v.type === 'list' && st.ws.options.get(v.optionId)?.key === 'salario'));

/** El doble sueldo del año, si la ventana llega a diciembre, hay un sueldo fijo y no consta que ya llegara. */
export async function bonusItem(tx: SqlExecutor, st: UpcomingState, to: IsoDate): Promise<ScheduleAgendaItem | null> {
  const year = st.today.slice(0, 4);
  if (to < `${year}-12-20`) return null;
  const salaries = st.schedules.filter((s) => s.pausedAt === null && isSalary(st, s));
  // Quien ya lo lleva como un fijo no lo necesita dos veces.
  if (salaries.length === 0 || st.schedules.some((s) => s.kind === 'income' && isBonusText(s.description))) return null;
  const rows = await tx.all<{ date: string; amount: number; description: string; posted: number; off: number }>(
    `SELECT t.date, t.amount_minor AS amount, t.description,
       EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.transaction_id = t.id AND o.schedule_id IN (SELECT value FROM json_each(:ids))) AS posted,
       COALESCE((SELECT value = 'false' FROM settings WHERE scope_id = :ws AND key = 'salary.bonus'), 0) AS off
     FROM transactions t WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind = 'income' AND t.date BETWEEN :from AND :today
     UNION ALL SELECT '', 0, '', 0, COALESCE((SELECT value = 'false' FROM settings WHERE scope_id = :ws AND key = 'salary.bonus'), 0)`,
    { ws: st.ws.workspace.id, from: `${year}-01-01`, today: st.today, ids: JSON.stringify(salaries.map((s) => s.id)) },
  );
  if (Number(rows[0]?.off ?? 0) === 1) return null;
  if (rows.some((r) => r.date >= `${year}-11-01` && isBonusText(r.description))) return null;
  // Los sueldos que se anotaron a mano antes de tener el fijo también se ganaron.
  const earned = rows.filter((r) => Number(r.posted) === 1 || isSalaryText(r.description)).map((r) => ({ date: r.date, amountMinor: Number(r.amount) }));
  const expected = salaries.flatMap((s) => openOccurrences(s, rowsOf(st.rows, s.id), `${year}-12-31`).map((o) => ({ date: o.date, amountMinor: s.amountMinor })));
  const bonus = christmasBonus({ earned, expected, today: st.today });
  if (bonus === null) return null;
  return {
    key: `b:${bonus.year}`,
    source: 'bonus',
    date: bonus.date,
    dueDate: bonus.date,
    description: BONUS_DESCRIPTION,
    kind: 'income',
    amountMinor: bonus.amountMinor,
    amountIsEstimate: true,
    accountId: salaries[0]!.accountId,
    toAccountId: null,
    scheduleId: null,
    debtId: null,
    transactionId: null,
    mode: null,
    state: bonus.date < st.today ? 'overdue' : bonus.date === st.today ? 'today' : 'upcoming',
    reason: 'estimate',
  };
}
