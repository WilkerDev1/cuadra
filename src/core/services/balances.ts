// El dinero de las cuentas, definido una sola vez. Ninguna pantalla suma y ninguna consulta reescribe esto.
//
// - Saldo: movimientos activos con fecha hasta hoy, con signo. Es lo que hay.
// - «Con lo ya fechado»: el saldo más lo anotado con fecha posterior. Va aparte y solo si difiere.
// - Total del espacio: cuentas activas de la persona. Lo que quede en archivadas se dice en su propia línea. La cuenta
//   que guarda un san (held_for) no es suya: su saldo es lo que le deben o debe, y no entra en ninguna suma.
// - Disponible: saldo menos apartados abiertos. Apartar no mueve el dinero: un arqueo y una conciliación lo cuentan
//   igual. En una tarjeta no existe, porque su saldo es lo que se debe, y en el total no suma ni resta.
// - Libre hasta fin de mes: disponible menos lo que falta por salir, con lo atrasado dentro. No cuenta con lo que
//   entrará.
import { monthKey, monthRange } from '../dates';
import type { SqlExecutor, SqlValue } from '../ports';
import { addCapped, type DayMove } from '../projection';
import type { Account, AccountType, AgendaItem, Id, IsoDate, Minor } from '../types';

export interface AccountMoney {
  accountId: Id;
  /** Lo que hay: activos con fecha hasta hoy. */
  balanceMinor: Minor;
  /** Activos con fecha posterior a hoy, con signo. 0: no hay nada que enseñar aparte. */
  scheduledMinor: Minor;
  /** Apartados abiertos de la cuenta. */
  reservedMinor: Minor;
  /** Lo que falta por salir de ella hasta fin de mes, transferencias incluidas. null: no se pidió la agenda. */
  committedMinor: Minor | null;
  /** Saldo menos apartados. null en una tarjeta y en un san. */
  availableMinor: Minor | null;
}
/** ¿Entra en el total? Las archivadas y las de un san, no. */
export type SpaceAccount = AccountMoney & { inTotal: boolean };

export interface SpaceMoney {
  /** Todas, también las archivadas y las de un san. */
  accounts: SpaceAccount[];
  /** Las que guardan un san. */
  held: ReadonlySet<Id>;
  /** Suma de las cuentas activas. */
  totalMinor: Minor;
  /** Lo fechado después de hoy en cuentas activas. */
  scheduledMinor: Minor;
  /** Lo que queda en cuentas archivadas: 0 casi siempre. */
  archivedMinor: Minor;
  /** Lo apartado en cuentas activas. */
  reservedMinor: Minor;
  /** Lo disponible de cada cuenta activa, sumado: sin las tarjetas. */
  availableMinor: Minor;
  freeMinor: Minor | null;
}

/** Monto con signo de una fila de transactions (`t` = alias). */
export const signedSql = (t = 't') => `CASE ${t}.direction WHEN 'in' THEN ${t}.amount_minor ELSE -${t}.amount_minor END`;

// Subconsultas por cuenta: cada una es un tramo de tx_account_date, sin abrir filas.
const movedSql = (a: string, dates: string) =>
  `COALESCE((SELECT SUM(${signedSql('t')}) FROM transactions t WHERE t.account_id = ${a}.id AND t.status = 'active' AND ${dates}), 0)`;

/**
 * Lo que un san aporta a lo que entró y salió de la persona. Su saldo no es suyo, pero lo que se da por perdido al cerrarlo sí
 * es un gasto (y lo perdonado, un ingreso): se ve como dinero que vuelve de la cuenta del san y se va, así que no mueve el total.
 */
export const heldFlow = (t: { inMinor: Minor; outMinor: Minor }) => ({ inMinor: t.inMinor, outMinor: t.outMinor, transfersInMinor: t.outMinor, transfersOutMinor: t.inMinor });

/** ¿Entra la cuenta `a` en el total del espacio? */
export const inTotalSql = (a = 'a') => `${a}.archived_at IS NULL AND ${a}.held_for IS NULL`;

/** Saldo de la cuenta `a` (alias de accounts) al cierre de `:today`. */
export const balanceSql = (a = 'a') => movedSql(a, 't.date <= :today');

/** Las tres cifras que hacen falta para `moneyOf`. La sentencia pone el parámetro `:today`. */
export const moneyColumns = (a = 'a') =>
  `${balanceSql(a)} AS balance_minor,
   ${movedSql(a, 't.date > :today')} AS scheduled_minor,
   COALESCE((SELECT SUM(m.amount_minor) FROM goals g JOIN goal_moves m ON m.goal_id = g.id
             WHERE g.account_id = ${a}.id AND g.closed_at IS NULL AND m.date <= :today), 0) AS reserved_minor`;

/** Subconsulta JSON con el dinero de las cuentas en `:accounts` al cierre de `:today`, para combinar con otras lecturas. */
export const accountMoneyJsonSql = (accountsParam = ':accounts') =>
  `(SELECT json_group_array(json_object(
      'id', a.id, 'type', a.type, 'archived_at', a.archived_at, 'held_for', a.held_for,
      'balance_minor', ${balanceSql('a')},
      'scheduled_minor', ${movedSql('a', 't.date > :today')},
      'reserved_minor', COALESCE((SELECT SUM(m.amount_minor) FROM goals g JOIN goal_moves m ON m.goal_id = g.id
                                  WHERE g.account_id = a.id AND g.closed_at IS NULL AND m.date <= :today), 0)
    )) FROM accounts a WHERE a.id IN (SELECT value FROM json_each(${accountsParam})))`;

export type MoneyRow = { balance_minor: SqlValue; scheduled_minor: SqlValue; reserved_minor: SqlValue };

/** Entero seguro o error: una suma nunca se redondea. */
function safe(v: SqlValue): Minor {
  const n = Number(v);
  if (!Number.isSafeInteger(n)) throw new RangeError(`suma fuera de los enteros seguros: ${String(v)}`);
  return n;
}

type Holder = Pick<Account, 'type' | 'heldFor'>;
/** En una tarjeta y en un san, el saldo en contra es una deuda y no un descubierto. */
const holdsCash = (a: Holder): boolean => a.type !== 'card' && a.heldFor === undefined;

export function moneyOf(accountId: Id, account: Holder, r: MoneyRow): AccountMoney {
  const balanceMinor = safe(r.balance_minor);
  const reservedMinor = safe(r.reserved_minor);
  return {
    accountId,
    balanceMinor,
    scheduledMinor: safe(r.scheduled_minor),
    reservedMinor,
    committedMinor: null,
    availableMinor: holdsCash(account) ? safe(balanceMinor - reservedMinor) : null,
  };
}

/** En negativo y es raro que lo esté. Una tarjeta con deuda es lo normal. */
export const isOverdrawn = (account: Holder, balanceMinor: Minor): boolean => holdsCash(account) && balanceMinor < 0;

type AccountMoneyRow = MoneyRow & { id: Id; type: string; archived_at: string | null; held_for: string | null };
const rowMoney = (r: AccountMoneyRow): AccountMoney =>
  moneyOf(r.id, { type: r.type as AccountType, ...(r.held_for === 'san' ? { heldFor: 'san' as const } : {}) }, r);

/** Parsea el JSON producido por `accountMoneyJsonSql`. */
export function parseAccountMoneyJson(json: string | null): Map<Id, AccountMoney> {
  if (json === null || json === '[]') return new Map();
  const rows = JSON.parse(json) as AccountMoneyRow[];
  return new Map(rows.map((r) => [r.id, rowMoney(r)]));
}

/** Dinero de unas cuentas concretas al cierre de `today` (una sentencia). Las que no existen no salen. */
export async function accountMoney(tx: SqlExecutor, accountIds: readonly Id[], today: IsoDate): Promise<Map<Id, AccountMoney>> {
  if (accountIds.length === 0) return new Map();
  const params: Record<string, SqlValue> = { today };
  const names = accountIds.map((id, i) => {
    params[`a${i}`] = id;
    return `:a${i}`;
  });
  const rows = await tx.all<AccountMoneyRow>(
    `SELECT a.id, a.type, a.archived_at, a.held_for, ${moneyColumns('a')} FROM accounts a WHERE a.id IN (${names.join(', ')})`,
    params,
  );
  return new Map(rows.map((r) => [r.id, rowMoney(r)]));
}

/**
 * Saldo de cada cuenta del espacio al empezar un día, en una sentencia; las que no tenían movimientos no salen. Para
 * los estados con fecha fija. El de una cuenta un día concreto (el corte de una tarjeta) sale de accountMoney().
 */
export async function balancesBefore(tx: SqlExecutor, workspaceId: Id, date: IsoDate): Promise<Map<Id, Minor>> {
  const rows = await tx.all<{ id: Id; b: number }>(
    `SELECT t.account_id AS id, SUM(${signedSql('t')}) AS b FROM accounts a CROSS JOIN transactions t ON t.workspace_id = a.workspace_id AND t.account_id = a.id
     WHERE a.workspace_id = ? AND t.status = 'active' AND t.date < ? GROUP BY t.account_id`,
    [workspaceId, date],
  );
  return new Map(rows.map((r) => [r.id, safe(r.b)]));
}

/** Disponible de varias cuentas juntas. Las que no tienen no suman ni restan. */
export const totalAvailable = (accounts: Iterable<Pick<AccountMoney, 'availableMinor'>>): Minor => {
  let total = 0;
  for (const m of accounts) total = safe(total + (m.availableMinor ?? 0));
  return total;
};

/** Una línea de la agenda; si viene de schedules.ts trae además por qué espera. */
export type PendingItem = AgendaItem & { reason?: string | null };

/**
 * Lo que una línea de la agenda mete y saca de unas cuentas; null si no las toca. Con `whole`, las cuentas son las
 * activas del espacio y cuenta también lo que aún no tiene cuenta (una deuda) o la tiene archivada (un fijo): ese
 * dinero hará falta igual. Un movimiento ya anotado en una archivada no, porque su dinero no está en el total.
 * `outside`: cuentas que se dejan fuera a propósito.
 */
export function effectOn(it: AgendaItem, accounts: ReadonlySet<Id>, whole: boolean, outside?: ReadonlySet<Id>): DayMove | null {
  const touches = (id: Id | null) => (id === null ? whole : accounts.has(id) || (whole && it.source === 'schedule' && outside?.has(id) !== true));
  const from = touches(it.accountId);
  if (it.kind === 'transfer') {
    const to = touches(it.toAccountId);
    if (!from && !to) return null;
    return from && to ? { in: 0, out: 0 } : from ? { in: 0, out: it.amountMinor } : { in: it.amountMinor, out: 0 };
  }
  if (!from) return null;
  return it.kind === 'income' ? { in: it.amountMinor, out: 0 } : { in: 0, out: it.amountMinor };
}

/**
 * Dinero de todo el espacio en una sentencia. `agenda`: lo que devuelve agendaItems() si quien llama ya la tiene; con
 * ella salen además lo comprometido de cada cuenta y lo libre hasta fin de mes. Lo que esté en pausa no compromete.
 */
export async function spaceMoney(tx: SqlExecutor, workspaceId: Id, today: IsoDate, agenda?: readonly PendingItem[]): Promise<SpaceMoney> {
  const rows = await tx.all<AccountMoneyRow>(
    `SELECT a.id, a.type, a.archived_at, a.held_for, ${moneyColumns('a')} FROM accounts a WHERE a.workspace_id = :ws
     ORDER BY a.sort_order, a.created_at, a.id`,
    { ws: workspaceId, today },
  );
  const held = new Set(rows.filter((r) => r.held_for !== null).map((r) => r.id));
  const accounts = rows.map((r): SpaceAccount => ({ ...rowMoney(r), inTotal: r.archived_at === null && r.held_for === null }));
  const sum = (pick: (m: AccountMoney) => Minor) => accounts.reduce((s, m) => (m.inTotal ? safe(s + pick(m)) : s), 0);
  const totalMinor = sum((m) => m.balanceMinor);
  const availableMinor = totalAvailable(accounts.filter((m) => m.inTotal));

  let freeMinor: Minor | null = null;
  if (agenda !== undefined) {
    const until = monthRange(monthKey(today)).to;
    const pending = agenda.filter((it) => it.date <= until && it.reason !== 'paused');
    // Lo que se cargue a una tarjeta no sale de lo disponible; pagarla o poner en un san, sí.
    const spendable = new Set(accounts.filter((m) => m.inTotal && m.availableMinor !== null).map((m) => m.accountId));
    const debts = new Set(accounts.filter((m) => m.availableMinor === null).map((m) => m.accountId));
    freeMinor = pending.reduce((left, it) => {
      const effect = effectOn(it, spendable, true, debts);
      // Una transferencia que entra o un cobro no liberan nada todavía: solo se resta.
      return effect === null ? left : addCapped(left, -effect.out);
    }, availableMinor);
    for (const m of accounts) {
      const own = new Set([m.accountId]);
      m.committedMinor = pending.reduce((s, it) => addCapped(s, effectOn(it, own, false)?.out ?? 0), 0);
    }
  }
  return {
    accounts,
    held,
    totalMinor,
    scheduledMinor: sum((m) => m.scheduledMinor),
    archivedMinor: accounts.reduce((s, m) => (m.inTotal || held.has(m.accountId) ? s : safe(s + m.balanceMinor)), 0),
    reservedMinor: sum((m) => m.reservedMinor),
    availableMinor,
    freeMinor,
  };
}
