// Proyección (docs/PLAN-0.2.md §2): el saldo de hoy más lo que se sabe que viene. Nada de tendencias: solo suma
// movimientos ya anotados con fecha futura, fijos sin resolver y deudas con vencimiento, y cada línea se puede ver.
//
// - Hoy = saldo de todo lo activo con fecha hasta hoy. Lo anotado con fecha futura entra en su día, no antes.
// - Lo atrasado cuenta hoy: sigue haciendo falta ese dinero. Lo atrasado de un fijo en pausa, no.
// - Una transferencia no mueve el total. Mirando solo unas cuentas, sí mueve la de cada lado.
// - Lo apartado no se resta del saldo: es un piso. Se dice qué día la línea baja de él.
// - Una deuda con vencimiento aún no tiene cuenta: cuenta en el total, no al mirar unas cuentas concretas.
import { addDays } from '../dates';
import { DomainError } from '../errors';
import { MAX_MINOR } from '../money';
import type { SqlExecutor } from '../ports';
import type { Forecast, ForecastPoint, Id, IsoDate, Minor } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { availableOf, reservedByAccount, totalAvailable } from './available';
import { agendaItems, loadUpcoming, toView, type ScheduleAgendaItem } from './schedules';
import { marks } from './schedule-store';

export interface ForecastView extends Forecast {
  /** Lo que se sumó, con lo atrasado delante. Mirando unas cuentas, solo lo que las toca. */
  items: ScheduleAgendaItem[];
}

/** El mes de un vistazo: lo que ya está comprometido antes de empezar. */
export interface MonthlyOverview {
  /** Fijos que entran al mes, cada uno prorrateado (ver monthlyEquivalent). */
  inMinor: Minor;
  outMinor: Minor;
  /** Lo que queda: entra − sale. */
  netMinor: Minor;
  /** Lo que debo y lo que me deben, en deudas abiertas. */
  oweMinor: Minor;
  owedMinor: Minor;
  /** Algún fijo tiene monto estimado. */
  approximate: boolean;
  /** De qué sale cada cifra, de mayor a menor. */
  items: Array<{ scheduleId: Id; kind: 'income' | 'expense'; description: string; monthlyMinor: Minor; amountIsEstimate: boolean }>;
}

export interface ForecastService {
  get(workspaceId: Id, opts: { days: 30 | 60 | 90; accountIds?: readonly Id[] }): Promise<ForecastView>;
  /** Fijos en marcha (ni en pausa ni terminados), sin transferencias. */
  monthly(workspaceId: Id): Promise<MonthlyOverview>;
}

/** Suma que no se sale de rango: una proyección con montos absurdos se queda en el tope en vez de fallar. */
const add = (a: Minor, b: Minor): Minor => Math.max(-MAX_MINOR, Math.min(MAX_MINOR, a + b));

/** Saldo de cada cuenta con fecha hasta hoy (las que no tienen movimientos no salen). */
async function balancesAsOf(tx: SqlExecutor, workspaceId: Id, today: IsoDate, accountIds: readonly Id[] | null): Promise<Map<Id, Minor>> {
  const rows = await tx.all<{ account_id: string; b: number }>(
    `SELECT account_id, SUM(CASE direction WHEN 'in' THEN amount_minor ELSE -amount_minor END) AS b FROM transactions
     WHERE workspace_id = ? AND status = 'active' AND date <= ?
     ${accountIds === null ? '' : `AND account_id IN (${marks(accountIds.length)})`} GROUP BY account_id`,
    [workspaceId, today, ...(accountIds ?? [])],
  );
  return new Map(rows.map((r) => [r.account_id, Number(r.b)]));
}

/** Lo que una línea mete y saca de las cuentas que se miran (null: todas). null si no las toca. */
function effectOf(it: ScheduleAgendaItem, accounts: ReadonlySet<Id> | null): { in: Minor; out: Minor } | null {
  const from = accounts === null || (it.accountId !== null && accounts.has(it.accountId));
  if (it.kind === 'transfer') {
    const to = accounts === null || (it.toAccountId !== null && accounts.has(it.toAccountId));
    if (!from && !to) return null;
    return from && to ? { in: 0, out: 0 } : from ? { in: 0, out: it.amountMinor } : { in: it.amountMinor, out: 0 };
  }
  if (!from) return null;
  return it.kind === 'income' ? { in: it.amountMinor, out: 0 } : { in: 0, out: it.amountMinor };
}

export function createForecastService(deps: CoreDeps): ForecastService {
  return {
    async get(workspaceId, { days, accountIds }) {
      if (!Number.isInteger(days) || days < 1 || days > 366) throw new RangeError(`días de proyección inválidos: ${String(days)}`);
      const from = deps.clock.today();
      const to = addDays(from, days);
      return readTx(deps, async (tx) => {
        const st = await loadUpcoming(tx, workspaceId, from);
        const only = accountIds === undefined ? null : [...new Set(accountIds)];
        for (const id of only ?? []) if (!st.ws.accounts.has(id)) throw new DomainError('not_found', { entity: 'account', id });
        const accounts = only === null ? null : new Set(only);
        const balances = await balancesAsOf(tx, workspaceId, from, only);
        const reserved = await reservedByAccount(tx, workspaceId);
        const money = [...st.ws.accounts.values()].filter((a) => accounts === null || accounts.has(a.id)).map((a) => {
          const reservedMinor = reserved.get(a.id) ?? 0;
          return { balanceMinor: balances.get(a.id) ?? 0, reservedMinor, availableMinor: availableOf(a.type, balances.get(a.id) ?? 0, reservedMinor) };
        });
        const startMinor = money.reduce((sum, m) => add(sum, m.balanceMinor), 0);
        const reservedMinor = money.reduce((sum, m) => add(sum, m.reservedMinor), 0);

        const items: ScheduleAgendaItem[] = [];
        const byDay = new Map<IsoDate, { in: Minor; out: Minor }>();
        let approximate = false;
        for (const it of await agendaItems(tx, st, { from, to })) {
          if (it.reason === 'paused') continue;
          const effect = effectOf(it, accounts);
          if (effect === null) continue;
          items.push(it);
          if (it.amountIsEstimate && effect.in !== effect.out) approximate = true;
          const day = it.date < from ? from : it.date;
          const sum = byDay.get(day) ?? { in: 0, out: 0 };
          byDay.set(day, { in: add(sum.in, effect.in), out: add(sum.out, effect.out) });
        }

        const points: ForecastPoint[] = [];
        let balanceMinor = startMinor;
        for (let i = 0; i <= days; i += 1) {
          const date = addDays(from, i);
          const move = byDay.get(date) ?? { in: 0, out: 0 };
          balanceMinor = add(balanceMinor, move.in - move.out);
          points.push({ date, balanceMinor, inMinor: move.in, outMinor: move.out });
        }
        const lowest = points.reduce((low, p) => (p.balanceMinor < low.balanceMinor ? p : low));
        return {
          from,
          to,
          startMinor,
          endMinor: balanceMinor,
          points,
          lowest: { date: lowest.date, balanceMinor: lowest.balanceMinor },
          firstNegative: points.find((p) => p.balanceMinor < 0)?.date ?? null,
          availableMinor: totalAvailable(money),
          reservedMinor,
          firstBelowReserved: reservedMinor === 0 ? null : (points.find((p) => p.balanceMinor < reservedMinor)?.date ?? null),
          reservedShortfallMinor: Math.min(reservedMinor, Math.max(0, reservedMinor - lowest.balanceMinor)),
          items,
          approximate,
        };
      });
    },

    async monthly(workspaceId) {
      return readTx(deps, async (tx) => {
        const st = await loadUpcoming(tx, workspaceId, deps.clock.today());
        const items: MonthlyOverview['items'] = [];
        for (const s of st.schedules) {
          const v = toView(st, s);
          if (v.next === null || s.kind === 'transfer') continue; // en pausa, o sin más fechas
          const debt = s.debtId === null ? undefined : st.debts.get(s.debtId);
          if (debt && debt.chargedMinor > 0 && debt.balanceMinor <= 0) continue; // ya no hay nada que pagar
          items.push({ scheduleId: s.id, kind: s.kind, description: s.description, monthlyMinor: v.monthlyMinor, amountIsEstimate: s.amountIsEstimate });
        }
        items.sort((a, b) => b.monthlyMinor - a.monthlyMinor || (a.scheduleId < b.scheduleId ? -1 : 1));
        const total = (kind: 'income' | 'expense') => items.reduce((sum, i) => (i.kind === kind ? add(sum, i.monthlyMinor) : sum), 0);
        const open = (side: 'owe' | 'owed') =>
          [...st.debts.values()].reduce((sum, d) => (d.side === side && d.settledAt === null && d.balanceMinor > 0 ? add(sum, d.balanceMinor) : sum), 0);
        const inMinor = total('income');
        const outMinor = total('expense');
        return {
          inMinor,
          outMinor,
          netMinor: inMinor - outMinor,
          oweMinor: open('owe'),
          owedMinor: open('owed'),
          approximate: items.some((i) => i.amountIsEstimate),
          items,
        };
      });
    },
  };
}
