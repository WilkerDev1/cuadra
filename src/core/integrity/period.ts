// Periodos cerrados: hasta qué fecha está cerrado un espacio, la comprobación previa de los servicios (el trigger
// es la red de debajo) y las cifras de un cierre, que se calculan igual al cerrar y al verificar.
import type { SqlExecutor } from '../ports';
import { DomainError } from '../errors';
import type { AccountSnapshot, Id, IsoDate, Totals } from '../types';

/** Última fecha cerrada del espacio, o null. */
export async function closedThrough(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id): Promise<IsoDate | null> {
  const row = await tx.get<{ d: string | null }>(
    'SELECT MAX(through_date) AS d FROM period_closings WHERE workspace_id = ? AND reopened_at IS NULL',
    [workspaceId],
  );
  return row?.d ?? null;
}

/** `period_closed` si alguna de las fechas cae dentro de lo cerrado. */
export function assertOpenDates(through: IsoDate | null, dates: Iterable<IsoDate>, details?: Record<string, unknown>): void {
  if (through === null) return;
  for (const date of dates) if (date <= through) throw new DomainError('period_closed', { ...details, throughDate: through, date });
}

const SIGNED = "CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END";

export interface PeriodFigures {
  accounts: AccountSnapshot[];
  totals: Totals;
}

/** Saldo de cada cuenta al final de `through` y totales de `from` a `through`. */
export async function periodFigures(tx: SqlExecutor, workspaceId: Id, from: IsoDate | null, through: IsoDate): Promise<PeriodFigures> {
  const accounts = await tx.all<{ id: string; name: string; last_seq: number; balance: number }>(
    `SELECT a.id, a.name, a.next_seq - 1 AS last_seq,
       COALESCE((SELECT SUM(${SIGNED}) FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date <= ?), 0) AS balance
     FROM accounts a WHERE a.workspace_id = ? ORDER BY a.sort_order, a.id`,
    [through, workspaceId],
  );
  const sum = (when: string, value = 'amount_minor') => `COALESCE(SUM(CASE WHEN status = 'active' AND ${when} THEN ${value} ELSE 0 END), 0)`;
  const t = await tx.get<Record<'i' | 'o' | 'ti' | 'tx' | 'op' | 'n' | 'v', number>>(
    `SELECT ${sum("kind = 'income'")} AS i, ${sum("kind = 'expense'")} AS o,
       ${sum("kind = 'transfer' AND direction = 'in'")} AS ti, ${sum("kind = 'transfer' AND direction = 'out'")} AS tx,
       ${sum("kind = 'opening'", SIGNED)} AS op, ${sum('1', '1')} AS n, COUNT(*) - ${sum('1', '1')} AS v
     FROM transactions WHERE workspace_id = ? AND date BETWEEN ? AND ?`,
    [workspaceId, from ?? '0000-00-00', through],
  );
  const n = (v: number | undefined) => Number(v ?? 0);
  return {
    accounts: accounts.map((a) => ({ accountId: a.id, name: a.name, balanceMinor: Number(a.balance), lastSeq: Number(a.last_seq) })),
    totals: {
      inMinor: n(t?.i),
      outMinor: n(t?.o),
      netMinor: n(t?.i) - n(t?.o),
      transfersInMinor: n(t?.ti),
      transfersOutMinor: n(t?.tx),
      openingsMinor: n(t?.op),
      count: n(t?.n),
      voidedCount: n(t?.v),
    },
  };
}

/** Contenido de period_closings.snapshot. */
export type ClosingSnapshot = PeriodFigures & { fromDate: IsoDate | null };

/**
 * ¿Lo cerrado sigue sumando lo mismo? Los nombres pueden cambiar y las cuentas nuevas no cuentan si no traen
 * saldo; una cuenta que tenga menos números que al cerrar perdió movimientos.
 */
export function sameFigures(closed: PeriodFigures, now: PeriodFigures): boolean {
  const current = new Map(now.accounts.map((a) => [a.accountId, a]));
  for (const a of closed.accounts) {
    const b = current.get(a.accountId);
    if (b === undefined || b.balanceMinor !== a.balanceMinor || b.lastSeq < a.lastSeq) return false;
    current.delete(a.accountId);
  }
  for (const extra of current.values()) if (extra.balanceMinor !== 0) return false;
  return (Object.keys(closed.totals) as Array<keyof Totals>).every((k) => closed.totals[k] === now.totals[k]);
}
