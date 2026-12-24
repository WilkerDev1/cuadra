// Cierre de periodo (docs/PLAN-0.2.md §3): hasta la fecha cerrada no se crea, edita, anula ni restaura nada. Los
// servicios lo comprueban antes de escribir (integrity/period.ts) y un trigger lo impide por debajo. Un cierre
// guarda saldos y totales, y deja un código para imprimir. Solo se reabre el último, y con motivo.
import { addDays, dayLabel, monthKey, monthRange } from '../dates';
import { DomainError } from '../errors';
import { insertCode } from '../integrity/codes';
import { closedThrough, periodFigures, type ClosingSnapshot, type PeriodFigures } from '../integrity/period';
import { ensureSealed } from '../integrity/start';
import type { SqlExecutor } from '../ports';
import { signedSql } from './balances';
import { insertSql, recordValues, selectColumns, type PeriodClosingRecord } from '../sql/rows';
import type { AccountSnapshot, AttentionItem, AttentionKind, ClosingRun, Id, IsoDate, Minor, Mutation, PeriodClosing, Totals } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import type { AttentionService } from './attention';
import { assertMaxLength, isStorableDate, MAX_NOTES_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

export interface ClosingSuggestion {
  /** Fin del mes anterior, o null si ya está cerrado o no hay nada que cerrar hasta ahí. */
  throughDate: IsoDate | null;
  /** Fechas que admite `close`. minDate null: aún no hay ningún cierre. */
  minDate: IsoDate | null;
  maxDate: IsoDate;
}

export interface ClosingPreview {
  /** Primer día que cerraría. null: desde el principio del libro. */
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  accounts: AccountSnapshot[];
  totals: Totals;
  run: ClosingRun;
  /** Lo que conviene mirar antes de cerrar (attention.closing). Avisa y nunca impide. */
  attention: AttentionItem[];
  /** Qué clases le tocan a este espacio, falte algo o no. */
  applies: AttentionKind[];
}

/**
 * closed: hay un cierre que lo cubre entero. due: el que toca cerrar. open: terminado y sin cerrar; se cierra con el que toca.
 * running: el que va corriendo. blank: aún no llega, o no había nada anotado todavía.
 */
export type ClosingMonthState = 'closed' | 'due' | 'open' | 'running' | 'blank';
export interface ClosingMonth {
  /** AAAA-MM */
  month: string;
  state: ClosingMonthState;
  /** El cierre que lo cubre. */
  closingId: Id | null;
  /** Lo que había al acabar el mes, o lo que hay hoy en el que corre. Sin lo que guarda un san. null: en blanco. */
  balanceMinor: Minor | null;
  /** Movimientos del mes. */
  count: number;
}
export interface ClosingYear {
  year: number;
  /** Los doce. */
  months: ClosingMonth[];
  /** El primer año con algo anotado y el de hoy. */
  firstYear: number;
  lastYear: number;
}

export interface ClosingsService {
  /** Un año mes a mes. Sin año, el del mes que toca cerrar. */
  year(workspaceId: Id, year?: number): Promise<ClosingYear>;
  get(id: Id): Promise<PeriodClosing>;
  suggest(workspaceId: Id): Promise<ClosingSuggestion>;
  /** Lo que guardaría el cierre, sin guardar. `closing_date_invalid` con minDate y maxDate. */
  preview(workspaceId: Id, throughDate: IsoDate): Promise<ClosingPreview>;
  close(workspaceId: Id, input: { throughDate: IsoDate; note?: string }): Promise<Mutation<PeriodClosing>>;
  /** Solo el último activo (`closing_not_latest`) y con motivo (`reason_required`). Si hay contraseña, la interfaz la pide antes con auth.confirmPassword. */
  reopen(id: Id, reason: string): Promise<Mutation<PeriodClosing>>;
  /** Todos, también los reabiertos; el más reciente primero. */
  list(workspaceId: Id): Promise<PeriodClosing[]>;
  /** El último activo, o null si no hay nada cerrado. */
  current(workspaceId: Id): Promise<PeriodClosing | null>;
}

/** `before`: las cuentas que guardó el cierre anterior en pie. `held`: las que guardan un san. */
type ClosingRow = PeriodClosingRecord & { code: string | null; before: string | null; held: string };

const sumOf = (accounts: readonly AccountSnapshot[], held?: ReadonlySet<Id>): Minor => accounts.reduce((n, a) => (held?.has(a.accountId) === true ? n : n + a.balanceMinor), 0);

/** Lo de antes sale del cierre anterior y lo de ahora, de los saldos: son dos cuentas, y tienen que dar lo mismo. */
export function closingRun(before: readonly AccountSnapshot[], { accounts, totals }: PeriodFigures, held: ReadonlySet<Id>): ClosingRun {
  const beforeMinor = sumOf(before, held);
  const balanceMinor = sumOf(accounts, held);
  return {
    beforeMinor,
    balanceMinor,
    otherMinor: balanceMinor - beforeMinor - totals.netMinor,
    squares: sumOf(accounts) === sumOf(before) + totals.netMinor + totals.openingsMinor + totals.transfersInMinor - totals.transfersOutMinor,
  };
}

const HELD = (ws: string) => `(SELECT json_group_array(a.id) FROM accounts a WHERE a.workspace_id = ${ws} AND a.held_for IS NOT NULL)`;
const accountsOf = (snapshot: string | null | undefined): AccountSnapshot[] => (snapshot == null ? [] : (JSON.parse(snapshot) as ClosingSnapshot).accounts);

function toClosing(r: ClosingRow): PeriodClosing {
  const snapshot = JSON.parse(r.snapshot) as ClosingSnapshot;
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    fromDate: snapshot.fromDate,
    throughDate: r.through_date,
    note: r.note,
    accounts: snapshot.accounts,
    totals: snapshot.totals,
    run: closingRun(accountsOf(r.before), snapshot, new Set(JSON.parse(r.held) as Id[])),
    code: r.code,
    closedAt: r.closed_at,
    reopenedAt: r.reopened_at,
    reopenReason: r.reopen_reason,
  };
}

const SELECT = `SELECT ${selectColumns('period_closings', 'p')},
  (SELECT v.code FROM verification_codes v WHERE v.subject_id = p.id AND v.workspace_id = p.workspace_id AND v.kind = 'closing' ORDER BY v.created_at LIMIT 1) AS code,
  (SELECT b.snapshot FROM period_closings b WHERE b.workspace_id = p.workspace_id AND b.through_date < p.through_date AND b.closed_at <= p.closed_at
     AND (b.reopened_at IS NULL OR b.reopened_at > p.closed_at) ORDER BY b.through_date DESC LIMIT 1) AS before, ${HELD('p.workspace_id')} AS held
  FROM period_closings p`;

const fromAfter = (closed: IsoDate | null): IsoDate | null => (closed === null ? null : addDays(closed, 1));

export function createClosingsService(deps: CoreDeps, attention: Pick<AttentionService, 'closing'>): ClosingsService {
  const { clock } = deps;

  /** Fecha válida: posterior a lo cerrado y no futura. Devuelve el primer día que cerraría. */
  function assertRange(closed: IsoDate | null, throughDate: IsoDate): IsoDate | null {
    const minDate = fromAfter(closed);
    const maxDate = clock.today();
    if (!isStorableDate(throughDate) || throughDate > maxDate || (minDate !== null && throughDate < minDate)) {
      throw new DomainError('closing_date_invalid', { throughDate, minDate, maxDate });
    }
    return minDate;
  }

  const one = async (tx: SqlExecutor, id: Id): Promise<PeriodClosing> => {
    const row = await tx.get<ClosingRow>(`${SELECT} WHERE p.id = ?`, [id]);
    if (row === undefined) throw new DomainError('not_found', { entity: 'closing', id });
    return toClosing(row);
  };

  /** Hasta cuándo toca cerrar: el fin del mes anterior, si queda algo anotado sin cerrar hasta ahí. */
  async function dueThrough(tx: SqlExecutor, workspaceId: Id, closed: IsoDate | null): Promise<IsoDate | null> {
    const throughDate = addDays(`${monthKey(clock.today())}-01`, -1);
    const open = await tx.get('SELECT 1 AS x FROM transactions WHERE workspace_id = ? AND date > ? AND date <= ? LIMIT 1', [workspaceId, closed ?? '', throughDate]);
    return open === undefined ? null : throughDate;
  }

  return {
    suggest: (workspaceId) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const closed = await closedThrough(tx, workspaceId);
        return { throughDate: await dueThrough(tx, workspaceId, closed), minDate: fromAfter(closed), maxDate: clock.today() };
      }),

    year: (workspaceId, wanted) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const today = clock.today();
        const running = monthKey(today);
        const closings = await tx.all<{ id: Id; d: IsoDate }>('SELECT id, through_date AS d FROM period_closings WHERE workspace_id = ? AND reopened_at IS NULL ORDER BY through_date', [workspaceId]);
        const due = await dueThrough(tx, workspaceId, closings.at(-1)?.d ?? null);
        const dueMonth = due === null ? null : monthKey(due);
        const lastYear = Number(running.slice(0, 4));
        const year = wanted ?? Number((dueMonth ?? running).slice(0, 4));
        const end = `${year}-12-31`;
        const rows = await tx.all<{ k: string; d: number; n: number }>(
          `SELECT substr(t.date, 1, 7) AS k, SUM(${signedSql('t')}) AS d, COUNT(*) AS n FROM transactions t
           WHERE t.workspace_id = :ws AND t.status = 'active' AND t.date <= :to
             AND t.account_id NOT IN (SELECT a.id FROM accounts a WHERE a.workspace_id = :ws AND a.held_for IS NOT NULL) GROUP BY k ORDER BY k`,
          { ws: workspaceId, to: end < today ? end : today },
        );
        const first = rows[0]?.k ?? null;
        const moved = new Map(rows.map((r) => [r.k, r]));
        let balanceMinor = rows.reduce((n, r) => (r.k < `${year}-01` ? n + Number(r.d) : n), 0);
        const months = Array.from({ length: 12 }, (_, i): ClosingMonth => {
          const month = `${year}-${String(i + 1).padStart(2, '0')}`;
          const row = moved.get(month);
          balanceMinor += Number(row?.d ?? 0);
          if (month > running || first === null || month < first) return { month, state: 'blank', closingId: null, balanceMinor: null, count: 0 };
          const closing = closings.find((c) => c.d >= monthRange(month).to);
          const state = closing !== undefined ? 'closed' : month === running ? 'running' : month === dueMonth ? 'due' : 'open';
          return { month, state, closingId: closing?.id ?? null, balanceMinor, count: Number(row?.n ?? 0) };
        });
        return { year, months, firstYear: Math.min(lastYear, first === null ? lastYear : Number(first.slice(0, 4))), lastYear };
      }),

    get: (id) => readTx(deps, (tx) => one(tx, id)),

    async preview(workspaceId, throughDate) {
      const { from, figures, run } = await readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const from = assertRange(await closedThrough(tx, workspaceId), throughDate);
        const figures = await periodFigures(tx, workspaceId, from, throughDate);
        const row = await tx.get<{ before: string | null; held: string }>(
          `SELECT (SELECT snapshot FROM period_closings WHERE workspace_id = :ws AND reopened_at IS NULL ORDER BY through_date DESC LIMIT 1) AS before, ${HELD(':ws')} AS held`,
          { ws: workspaceId },
        );
        return { from, figures, run: closingRun(accountsOf(row?.before), figures, new Set(JSON.parse(row?.held ?? '[]') as Id[])) };
      });
      const { items, applies } = await attention.closing(workspaceId, { from, to: throughDate });
      return { fromDate: from, throughDate, ...figures, run, attention: items, applies };
    },

    async close(workspaceId, input) {
      const { throughDate } = input;
      const note = (input.note ?? '').trim();
      assertMaxLength(note, MAX_NOTES_LENGTH, 'notes');
      await ensureSealed(deps, workspaceId);
      return mutate(deps, workspaceId, 'closings.close', async (ctx) => {
        const ws = await requireWorkspace(ctx.tx, workspaceId);
        if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        const fromDate = assertRange(await closedThrough(ctx.tx, workspaceId), throughDate);
        const figures = await periodFigures(ctx.tx, workspaceId, fromDate, throughDate);
        const snapshot: ClosingSnapshot = { fromDate, ...figures };
        const id = ctx.ids.next();
        await ctx.tx.run(
          insertSql('period_closings'),
          recordValues('period_closings', {
            id,
            workspace_id: workspaceId,
            through_date: throughDate,
            note,
            snapshot: JSON.stringify(snapshot),
            closed_at: ctx.clock.now().toISOString(),
            reopened_at: null,
            reopen_reason: null,
          }),
        );
        const { code } = await insertCode(ctx, {
          workspaceId,
          kind: 'closing',
          title: `Cierre al ${dayLabel(throughDate)}`,
          content: { throughDate, ...snapshot },
          subjectId: id,
        });
        // La copia de las cifras va en la acción, y la acción en la cadena: así se nota si alguien retoca la fila.
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'close',
          entityType: 'closing',
          entityId: id,
          accountId: null,
          batchId: null,
          message: 'audit.closing.close',
          params: { throughDate, through: dayLabel(throughDate), code, note },
          changes: [{ entityId: id, path: '*', new: snapshot }],
        });
        ctx.touch('period_closings');
        return one(ctx.tx, id);
      });
    },

    async reopen(id, reason) {
      const why = reason.trim();
      if (why === '') throw new DomainError('reason_required');
      assertMaxLength(why, MAX_NOTES_LENGTH, 'notes');
      const { workspaceId } = await one(deps.driver, id);
      return mutate(deps, workspaceId, 'closings.reopen', async (ctx) => {
        const ws = await requireWorkspace(ctx.tx, workspaceId);
        if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        const closing = await one(ctx.tx, id);
        if (closing.reopenedAt !== null) throw new DomainError('closing_already_reopened', { id });
        const latest = await closedThrough(ctx.tx, workspaceId);
        if (latest !== closing.throughDate) throw new DomainError('closing_not_latest', { throughDate: latest });
        await ctx.tx.run('UPDATE period_closings SET reopened_at = ?, reopen_reason = ? WHERE id = ?', [
          ctx.clock.now().toISOString(), why, id,
        ]);
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'reopen',
          entityType: 'closing',
          entityId: id,
          accountId: null,
          batchId: null,
          message: 'audit.closing.reopen',
          params: { throughDate: closing.throughDate, through: dayLabel(closing.throughDate), reason: why },
          changes: [],
        });
        ctx.touch('period_closings');
        return one(ctx.tx, id);
      });
    },

    list: async (workspaceId) =>
      (await deps.driver.all<ClosingRow>(`${SELECT} WHERE p.workspace_id = ? ORDER BY p.closed_at DESC, p.id DESC`, [workspaceId])).map(toClosing),

    async current(workspaceId) {
      const row = await deps.driver.get<ClosingRow>(
        `${SELECT} WHERE p.workspace_id = ? AND p.reopened_at IS NULL ORDER BY p.through_date DESC LIMIT 1`, [workspaceId]);
      return row === undefined ? null : toClosing(row);
    },
  };
}
