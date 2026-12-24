// El ritmo de lo que se está viendo en Movimientos: cuánto entró y salió en cada día (o semana, mes, año) del periodo, y
// en qué. Una pasada por consulta. Cuenta igual que los totales de la lista: solo entradas y salidas activas, y lo fechado
// después de hoy, aparte.
import { diffDays, enumeratePeriodKeys, periodKey, periodKeyEnd, periodKeyStart } from '../dates';
import { DomainError } from '../errors';
import type { SqlValue } from '../ports';
import { cashEnd, resolvePeriod } from '../recipes';
import { compileFilter } from '../sql/filter';
import type { GroupBy, Id, IsoDate, Minor, SummaryGroup, TxFilter } from '../types';
import { readTx, type CoreDeps } from '../uow';
import { buildDimension, checkFilter, loadContext, minorOf, queryGroups, untilToday } from './queries';
import { rulesFrom, rulesSql, withRules } from './space-clock';

export type RhythmUnit = 'day' | 'week' | 'month' | 'year';

export interface RhythmStep {
  /** Sus días dentro del periodo: la primera semana puede empezar a la mitad. */
  from: IsoDate;
  to: IsoDate;
  inMinor: Minor;
  outMinor: Minor;
  /** Cuántas entradas y salidas. */
  count: number;
  /** Lo fechado después de hoy: no está en lo anterior. */
  later: { inMinor: Minor; outMinor: Minor } | null;
}
export interface LedgerRhythm {
  unit: RhythmUnit;
  /** De corrido, también los vacíos. Ninguno si no hay nada y el periodo no tiene límites. */
  steps: RhythmStep[];
}

export interface RhythmService {
  /** Lo que entró y salió en cada paso. La suma de los pasos es la de `listTransactions(…).cash`. */
  of(workspaceId: Id, filter: TxFilter): Promise<LedgerRhythm>;
  /** En qué: lo mismo, repartido por una dimensión, y cada grupo por otra si se pide. Como `summarize`, sin sus totales: una sola pasada. */
  split(workspaceId: Id, input: { filter: TxFilter; groupBy: GroupBy; split?: GroupBy }): Promise<SummaryGroup[]>;
}

/** Con qué paso se dibujan tantos días para que quepan en un teléfono. */
export function rhythmUnit(days: number): RhythmUnit {
  return days <= 45 ? 'day' : days <= 184 ? 'week' : days <= 5 * 366 ? 'month' : 'year';
}

export function createRhythmService(deps: CoreDeps): RhythmService {
  const { driver, clock } = deps;
  return {
    async of(workspaceId, input) {
      const filter = checkFilter(input);
      const head = await driver.get(`SELECT (SELECT COUNT(*) FROM workspaces WHERE id = :ws) AS n, ${rulesSql(':ws')} AS rules`, { ws: workspaceId });
      if (Number(head?.['n'] ?? 0) === 0) throw new DomainError('not_found', { entity: 'workspace', id: workspaceId });
      const own = withRules(clock, rulesFrom(head?.['rules']));
      const compiled = compileFilter(filter, { workspaceId, clock: own });
      const rows = await driver.all(
        `SELECT t.date AS d,
            SUM(CASE WHEN t.kind = 'income' THEN t.amount_minor ELSE 0 END) AS i,
            SUM(CASE WHEN t.kind = 'expense' THEN t.amount_minor ELSE 0 END) AS o,
            COUNT(*) AS c
          FROM transactions t
          WHERE ${compiled.where} AND t.status = 'active' AND t.kind IN ('income', 'expense')
          GROUP BY t.date ORDER BY t.date`,
        compiled.params,
      );
      const today = own.today();
      const range = resolvePeriod(filter.period, own);
      const until = cashEnd(range, today);
      const first = rows[0]?.['d'] as string | undefined;
      const last = rows.at(-1)?.['d'] as string | undefined;
      const from = range.from ?? first;
      const to = range.to ?? (last === undefined ? undefined : last > today ? last : today);
      if (from === undefined || to === undefined || from > to) return { unit: 'day', steps: [] };
      const unit = rhythmUnit(diffDays(from, to) + 1);
      const { rules } = own;
      const steps = new Map(
        enumeratePeriodKeys(from, to, unit, rules).map((key): [string, RhythmStep] => {
          const [a, b] = [periodKeyStart(key, unit, rules), periodKeyEnd(key, unit, rules)];
          return [key, { from: a < from ? from : a, to: b > to ? to : b, inMinor: 0, outMinor: 0, count: 0, later: null }];
        }),
      );
      const add = (a: Minor, raw: SqlValue | undefined) => minorOf(a + minorOf(raw));
      for (const r of rows) {
        const date = String(r['d']);
        const step = steps.get(periodKey(date, unit, rules));
        if (step === undefined) continue;
        if (until !== null && date > until) {
          step.later = { inMinor: add(step.later?.inMinor ?? 0, r['i']), outMinor: add(step.later?.outMinor ?? 0, r['o']) };
          continue;
        }
        step.inMinor = add(step.inMinor, r['i']);
        step.outMinor = add(step.outMinor, r['o']);
        step.count += Number(r['c']);
      }
      return { unit, steps: [...steps.values()] };
    },

    split: (workspaceId, { filter, groupBy, split }) =>
      readTx(deps, async (tx) => {
        const checked = checkFilter(filter);
        const ctx = await loadContext(tx, workspaceId);
        const own = withRules(clock, ctx.rules);
        const dims = { accounts: ctx.accounts, fields: ctx.fields, range: resolvePeriod(checked.period, own), locale: deps.locale, rules: ctx.rules, ...(checked.kinds ? { kinds: checked.kinds } : {}) };
        const first = buildDimension(groupBy, dims, 'g1');
        return queryGroups(tx, { workspaceId, filter: untilToday(checked, own), clock: own, first, second: split === undefined ? undefined : buildDimension(split, dims, 'g2') });
      }),
  };
}
