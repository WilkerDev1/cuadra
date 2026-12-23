// Disponible (docs/ARCHITECTURE.md 3.13). Apartar dinero no lo mueve: sigue en la cuenta y en su saldo, y un arqueo o
// una conciliación lo cuentan, pero deja de estar disponible. La definición está AQUÍ y en ningún otro sitio: la
// usan las cuentas, el inicio, la proyección, los apartados y los avisos al anotar.
import { MAX_MINOR } from '../money';
import type { SqlExecutor } from '../ports';
import type { AccountType, Id, IsoDate, Minor } from '../types';

/**
 * disponible = saldo − apartado. Negativo: el saldo bajó de lo apartado (se avisa, no se impide). null en una
 * tarjeta: su saldo es lo que se debe y ahí no hay nada que apartar.
 */
export function availableOf(type: AccountType | string, balanceMinor: Minor, reservedMinor: Minor): Minor | null {
  return type === 'card' ? null : Math.max(-MAX_MINOR, Math.min(MAX_MINOR, balanceMinor - reservedMinor));
}

/** Disponible de varias cuentas juntas. Las tarjetas no suman ni restan. */
export function totalAvailable(accounts: Iterable<{ availableMinor: Minor | null }>): Minor {
  let total = 0;
  for (const a of accounts) total = Math.max(-MAX_MINOR, Math.min(MAX_MINOR, total + (a.availableMinor ?? 0)));
  return total;
}

/**
 * Lo apartado en una cuenta, como subconsulta de un valor para meter en una sentencia mayor. `account` es la columna
 * con su id. Solo cuentan los apartados abiertos: cerrar uno devuelve el dinero sin borrar lo que se había juntado.
 * `asOf` (un parámetro con una fecha o NULL) deja fuera lo que se metió o se sacó después.
 */
export const reservedSql = (account: string, asOf?: string): string =>
  `COALESCE((SELECT SUM(gm.amount_minor) FROM goals g JOIN goal_moves gm ON gm.goal_id = g.id
     WHERE g.account_id = ${account} AND g.closed_at IS NULL${asOf === undefined ? '' : ` AND (${asOf} IS NULL OR gm.date <= ${asOf})`}), 0)`;

/** Lo apartado en cada cuenta del espacio, en una sentencia. Las cuentas sin nada apartado no salen. */
export async function reservedByAccount(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id, asOf: IsoDate | null = null): Promise<Map<Id, Minor>> {
  const rows = await tx.all<{ account_id: string; r: number }>(
    `SELECT g.account_id, SUM(gm.amount_minor) AS r FROM goals g JOIN goal_moves gm ON gm.goal_id = g.id
     WHERE g.workspace_id = ? AND g.closed_at IS NULL AND (? IS NULL OR gm.date <= ?)
     GROUP BY g.account_id HAVING r <> 0`,
    [workspaceId, asOf, asOf],
  );
  return new Map(rows.map((r) => [r.account_id, Number(r.r)]));
}
