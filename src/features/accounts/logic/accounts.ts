// Lógica pura de Cuentas: qué se dice de cada una, su orden a mano y el saldo inicial.
import type { AccountStanding, AccountType, AccountWithBalance, CashCount, Direction, Id, IsoDate, Minor, MoneyParseError, Result, StatementHistoryItem } from '../../../core';

/** En el orden en que se ofrecen al crear una cuenta. */
export const TYPE_ORDER: readonly AccountType[] = ['cash', 'bank', 'card', 'savings', 'wallet', 'other'];

export function splitArchived(accounts: readonly AccountWithBalance[]): { active: AccountWithBalance[]; archived: AccountWithBalance[] } {
  // La cuenta de un san es suya: se ve en Personas, no aquí.
  const sorted = accounts.filter((a) => a.heldFor === undefined).sort((a, b) => a.sortOrder - b.sortOrder);
  return { active: sorted.filter((a) => a.archivedAt === null), archived: sorted.filter((a) => a.archivedAt !== null) };
}

/** Dos datos de cada cuenta, no más: si alcanza y cuándo se comprobó. Lo que está bien no se señala. */
export interface AccountNote {
  code: 'short' | 'red' | 'open' | 'countOverdue' | 'reconcileOverdue' | 'counted' | 'reconciled' | 'last' | 'none';
  /** Pide mirarla. */
  warn: boolean;
  amountMinor?: Minor;
  date?: IsoDate;
}

/** `reconciles`: conciliar tiene pantalla. Sin ella no se avisa de un retraso que no se puede atender. */
export function notesOf(account: Pick<AccountWithBalance, 'isNegative' | 'lastMovementDate'>, standing: AccountStanding | undefined, reconciles = true): AccountNote[] {
  const out: AccountNote[] = [];
  if (account.isNegative) out.push({ code: 'red', warn: true });
  else if (standing !== undefined && standing.shortMinor > 0) out.push({ code: 'short', warn: true, amountMinor: standing.shortMinor });
  const count = standing?.lastCount ?? null;
  const done = standing?.reconciled ?? null;
  if (standing?.openStatementId != null) out.push({ code: 'open', warn: false });
  else if (standing?.overdue === 'count' && count !== null) out.push({ code: 'countOverdue', warn: true, date: count.date });
  else if (reconciles && standing?.overdue === 'reconcile' && done !== null) out.push({ code: 'reconcileOverdue', warn: true, date: done.throughDate });
  else if (count !== null) out.push({ code: 'counted', warn: false, date: count.date });
  else if (done !== null) out.push({ code: 'reconciled', warn: false, date: done.throughDate });
  if (out.length > 0) return out;
  return [account.lastMovementDate === null ? { code: 'none', warn: false } : { code: 'last', warn: false, date: account.lastMovementDate }];
}

/** La primera comprobación que le toca a una cuenta: el efectivo se cuenta; lo que lleva un tercero se concilia. */
export const checkOf = (type: AccountType): 'count' | 'reconcile' => (type === 'cash' ? 'count' : 'reconcile');

/** Una vez que se contó o se concilió. */
export interface Check {
  kind: 'count' | 'statement';
  id: Id;
  date: IsoDate;
  outcome: 'matched' | 'short' | 'over' | 'sold' | 'open';
  warn: boolean;
  /** Lo contado, o lo que decía el banco. */
  amountMinor: Minor;
  differenceMinor: Minor;
}

export const outcomeOf = (c: Pick<CashCount, 'mode' | 'differenceMinor'>): 'matched' | 'short' | 'over' | 'sold' =>
  c.mode === 'day_sales' ? 'sold' : c.differenceMinor === 0 ? 'matched' : c.differenceMinor < 0 ? 'short' : 'over';

/** De lo más nuevo a lo más viejo; la que está a medias, primero. */
export function checksOf(counts: readonly CashCount[], statements: readonly StatementHistoryItem[]): Check[] {
  const all: Check[] = [
    ...counts.map((c): Check => {
      const outcome = outcomeOf(c);
      return { kind: 'count', id: c.id, date: c.date, outcome, warn: outcome === 'short', amountMinor: c.countedMinor, differenceMinor: c.differenceMinor };
    }),
    // Una conciliación solo se termina cuando cuadra.
    ...statements.map(
      (s): Check => ({ kind: 'statement', id: s.statement.id, date: s.statement.throughDate, outcome: s.statement.status === 'done' ? 'matched' : 'open', warn: false, amountMinor: s.statement.closingMinor, differenceMinor: 0 }),
    ),
  ];
  const rank = (c: Check) => (c.outcome === 'open' ? 0 : 1);
  return all.map((c, i) => ({ c, i })).sort((a, b) => rank(a.c) - rank(b.c) || b.c.date.localeCompare(a.c.date) || a.i - b.i).map(({ c }) => c);
}

/** Los movimientos de un día juntos, en el orden en que llegan. */
export function byDay<R extends { date: IsoDate }>(rows: readonly R[]): Array<{ date: IsoDate; rows: R[] }> {
  const out: Array<{ date: IsoDate; rows: R[] }> = [];
  for (const row of rows) {
    const last = out.at(-1);
    if (last?.date === row.date) last.rows.push(row);
    else out.push({ date: row.date, rows: [row] });
  }
  return out;
}

/** Orden completo para `accounts.reorder`: las activas en su nuevo orden y detrás las archivadas. */
export function fullOrder(activeIds: readonly string[], archived: readonly AccountWithBalance[]): string[] {
  return [...activeIds, ...archived.map((a) => a.id)];
}

export interface OpeningForm {
  amount: string;
  direction: Direction;
  date: IsoDate;
}

export type OpeningError = MoneyParseError | 'date_required';

/** Valida el formulario de saldo inicial. El monto se escribe siempre positivo; el sentido va aparte. */
export function parseOpening(
  form: OpeningForm,
  parse: (s: string) => Result<Minor, MoneyParseError>,
): Result<{ amountMinor: Minor; direction: Direction; date: IsoDate }, OpeningError> {
  const r = parse(form.amount);
  if (!r.ok) return r;
  if (form.date === '') return { ok: false, error: 'date_required' };
  return { ok: true, value: { amountMinor: r.value, direction: form.direction, date: form.date } };
}
