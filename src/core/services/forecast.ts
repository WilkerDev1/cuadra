// Proyección (docs/PLAN-0.2.md §2): el saldo de hoy más lo que se sabe que viene. Nada de tendencias: solo suma
// movimientos ya anotados con fecha futura, fijos sin resolver y deudas con vencimiento, y cada línea se puede ver.
//
// - Hoy = el total del espacio o el saldo de las cuentas que se miran (balances.ts). Lo anotado con fecha futura
//   entra en su día, no antes.
// - Lo atrasado cuenta hoy: sigue haciendo falta ese dinero. Lo atrasado de un fijo en pausa, no.
// - Una transferencia no mueve el total. Mirando solo unas cuentas, sí mueve la de cada lado. Poner en un san sí lo
//   baja, y cobrar la mano lo sube: ese dinero no está entre las cuentas (held_for).
// - Lo apartado no se resta del saldo: es un piso. Se dice qué día la línea baja de él.
// - Una deuda con vencimiento aún no tiene cuenta: cuenta en el total, no al mirar unas cuentas concretas.
import { addDays } from '../dates';
import { DomainError } from '../errors';
import { Money } from '../money';
import { addCapped as add, crowdedDay, projectDays, type DayMove } from '../projection';
import type { Forecast, Id, IsoDate, Minor, ScheduleRule } from '../types';
import { readTx, type CoreDeps } from '../uow';
import type { SqlExecutor } from '../ports';
import { effectOn, spaceMoney, totalAvailable, type SpaceMoney } from './balances';
import { rowsOf } from './schedule-store';
import { agendaItems, loadUpcoming, patchRule, toView, type ScheduleAgendaItem, type UpcomingState } from './schedules';

/** Algo por venir y lo que le hace al saldo: positivo entra, negativo sale, 0 se queda entre tus cuentas. */
export type ForecastItem = ScheduleAgendaItem & { netMinor: Minor };

export interface ForecastView extends Forecast {
  /** Lo que se sumó, con lo atrasado delante. Mirando unas cuentas, solo lo que las toca. */
  items: ForecastItem[];
}

/** El mes de un vistazo: lo que ya está comprometido antes de empezar. */
export interface MonthlyOverview {
  /** Fijos que entran al mes, cada uno prorrateado (ver monthlyEquivalent). */
  inMinor: Minor;
  outMinor: Minor;
  /** Lo que sale, al año. */
  outYearlyMinor: Minor;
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

/** Un cambio de un fijo que se quiere ver antes de guardarlo. */
export interface TryingChange {
  scheduleId: Id;
  rule?: Partial<ScheduleRule>;
  amountMinor?: Minor;
}

/** El estado como si `change` ya estuviera guardado, con las mismas reglas que `schedules.update`. */
function withChange(st: UpcomingState, change: TryingChange): UpcomingState {
  const prev = st.schedules.find((s) => s.id === change.scheduleId);
  if (prev === undefined) throw new DomainError('not_found', { entity: 'schedule', id: change.scheduleId });
  if (change.amountMinor !== undefined && (!Money.isValidAmount(change.amountMinor) || change.amountMinor === 0)) throw new DomainError('invalid_amount', { amount: change.amountMinor });
  const own = rowsOf(st.rows, prev.id);
  const { rule, covered } = change.rule === undefined ? { rule: prev.rule, covered: [] } : patchRule(prev.rule, change.rule, own, st.today);
  const next = { ...prev, rule, amountMinor: change.amountMinor ?? prev.amountMinor };
  return {
    ...st,
    schedules: st.schedules.map((s) => (s === prev ? next : s)),
    rows: new Map(st.rows).set(prev.id, new Map([...own, ...covered.map((due) => [due, { status: 'skipped' as const, transactionId: null }] as const)])),
  };
}

export interface ForecastService {
  /** `trying`: la misma proyección como quedaría con ese fijo cambiado. No guarda nada. */
  get(workspaceId: Id, opts: { days: 30 | 60 | 90; accountIds?: readonly Id[]; trying?: TryingChange }): Promise<ForecastView>;
  /** Fijos en marcha (ni en pausa ni terminados), sin transferencias. */
  monthly(workspaceId: Id): Promise<MonthlyOverview>;
}

/** Lo que entra y sale cada día de la ventana, y de qué líneas. Lo atrasado cuenta el primer día; lo que está en pausa, no. */
async function movesAhead(tx: SqlExecutor, st: UpcomingState, { from, to }: { from: IsoDate; to: IsoDate }, effectOf: (it: ScheduleAgendaItem) => DayMove | null) {
  const items: ForecastItem[] = [];
  const byDay = new Map<IsoDate, DayMove>();
  const outs: Array<{ date: IsoDate; amountMinor: Minor }> = [];
  let approximate = false;
  for (const it of await agendaItems(tx, st, { from, to })) {
    if (it.reason === 'paused') continue;
    const effect = effectOf(it);
    if (effect === null) continue;
    items.push({ ...it, netMinor: effect.in - effect.out });
    if (it.amountIsEstimate && effect.in !== effect.out) approximate = true;
    const day = it.date < from ? from : it.date;
    const sum = byDay.get(day) ?? { in: 0, out: 0 };
    byDay.set(day, { in: add(sum.in, effect.in), out: add(sum.out, effect.out) });
    if (effect.out > effect.in) outs.push({ date: day, amountMinor: effect.out - effect.in });
  }
  return { items, byDay, approximate, outs };
}

/** El primer día en que el total del espacio no alcanza, o `null`. Si ya está bajo cero no es algo que viene: es lo que hay. */
export async function firstShortDay(tx: SqlExecutor, st: UpcomingState, money: SpaceMoney, days: number): Promise<IsoDate | null> {
  if (money.totalMinor < 0) return null;
  const from = st.today;
  const accounts = new Set(money.accounts.filter((m) => m.inTotal).map((m) => m.accountId));
  const { byDay } = await movesAhead(tx, st, { from, to: addDays(from, days) }, (it) => effectOn(it, accounts, true, money.held));
  return projectDays(from, days, money.totalMinor, byDay).firstNegative;
}

export function createForecastService(deps: CoreDeps): ForecastService {
  return {
    async get(workspaceId, { days, accountIds, trying }) {
      if (!Number.isInteger(days) || days < 1 || days > 366) throw new RangeError(`días de proyección inválidos: ${String(days)}`);
      const from = deps.clock.today();
      const to = addDays(from, days);
      return readTx(deps, async (tx) => {
        const saved = await loadUpcoming(tx, workspaceId, from);
        const st = trying === undefined ? saved : withChange(saved, trying);
        const only = accountIds === undefined ? null : [...new Set(accountIds)];
        for (const id of only ?? []) if (!st.ws.accounts.has(id)) throw new DomainError('not_found', { entity: 'account', id });
        const money = await spaceMoney(tx, workspaceId, from);
        // Las que se piden o, sin pedir ninguna, las que suman en el total.
        const accounts = new Set(only ?? money.accounts.filter((m) => m.inTotal).map((m) => m.accountId));
        const seen = money.accounts.filter((m) => accounts.has(m.accountId));
        const startMinor = seen.reduce((sum, m) => add(sum, m.balanceMinor), 0);
        const reservedMinor = seen.reduce((sum, m) => add(sum, m.reservedMinor), 0);

        const { items, byDay, approximate, outs } = await movesAhead(tx, st, { from, to }, (it) => effectOn(it, accounts, only === null, money.held));
        const crowded = crowdedDay(outs);
        const { points, endMinor, lowest, firstNegative } = projectDays(from, days, startMinor, byDay);
        return {
          from,
          to,
          startMinor,
          endMinor,
          points,
          lowest,
          firstNegative,
          availableMinor: totalAvailable(seen),
          reservedMinor,
          firstBelowReserved: reservedMinor === 0 ? null : (points.find((p) => p.balanceMinor < reservedMinor)?.date ?? null),
          reservedShortfallMinor: Math.min(reservedMinor, Math.max(0, reservedMinor - lowest.balanceMinor)),
          items,
          approximate,
          // Lo de hoy ya no se mueve a otro día.
          crowded: crowded === null || crowded.date === from ? null : crowded,
        };
      });
    },

    async monthly(workspaceId) {
      return readTx(deps, async (tx) => {
        const st = await loadUpcoming(tx, workspaceId, deps.clock.today());
        const items: MonthlyOverview['items'] = [];
        let outYearlyMinor = 0;
        for (const s of st.schedules) {
          const v = toView(st, s);
          if (v.next === null || s.kind === 'transfer') continue; // en pausa, o sin más fechas
          const debt = s.debtId === null ? undefined : st.debts.get(s.debtId);
          if (debt && debt.chargedMinor > 0 && debt.balanceMinor <= 0) continue; // ya no hay nada que pagar
          if (s.kind === 'expense') outYearlyMinor = add(outYearlyMinor, v.yearlyMinor);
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
          outYearlyMinor,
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
