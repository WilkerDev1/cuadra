// Cierre de periodo (docs/PLAN-0.2.md §3): hasta la fecha cerrada no se crea, edita, anula ni restaura nada. Los
// servicios lo comprueban antes de escribir (integrity/period.ts) y un trigger lo impide por debajo. Un cierre
// guarda saldos y totales, y deja un código para imprimir. Solo se reabre el último, y con motivo.
import { addDays, dayLabel, monthKey, monthRange } from '../dates';
import { DomainError } from '../errors';
import { insertCode } from '../integrity/codes';
import { closedThrough, periodFigures, type ClosingSnapshot } from '../integrity/period';
import { ensureSealed } from '../integrity/start';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type PeriodClosingRecord } from '../sql/rows';
import type { AccountSnapshot, Id, IsoDate, Mutation, PeriodClosing, Signal, Totals } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import type { SignalsService } from './signals';
import { assertMaxLength, isStorableDate, MAX_NOTES_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

export interface ClosingSuggestion {
  /** Fin del mes anterior, o null si ya está cerrado o no hay nada que cerrar hasta ahí. */
  throughDate: IsoDate | null;
  /** Fechas que admite `close`. minDate null: aún no hay ningún cierre. */
  minDate: IsoDate | null;
  maxDate: IsoDate;
}

/** Lo que conviene mirar antes de cerrar. Nada de esto impide cerrar. */
export interface ClosingAttention {
  /** Fijos con alguna fecha del periodo sin registrar ni omitir. dueDate null: se sabe que falta, no cuál. */
  schedules: Array<{ scheduleId: Id; description: string; dueDate: IsoDate | null }>;
  /** Señales del periodo sin revisar. */
  signals: Signal[];
  /** Cajas con movimientos en el periodo y sin arqueo desde que empezó. */
  uncountedAccounts: Array<{ accountId: Id; name: string; lastCountDate: IsoDate | null }>;
}

export interface ClosingPreview {
  /** Primer día que cerraría. null: desde el principio del libro. */
  fromDate: IsoDate | null;
  throughDate: IsoDate;
  accounts: AccountSnapshot[];
  totals: Totals;
  attention: ClosingAttention;
}

export interface ClosingsService {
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

type ClosingRow = PeriodClosingRecord & { code: string | null };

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
    code: r.code,
    closedAt: r.closed_at,
    reopenedAt: r.reopened_at,
    reopenReason: r.reopen_reason,
  };
}

const SELECT = `SELECT ${selectColumns('period_closings', 'p')},
  (SELECT v.code FROM verification_codes v WHERE v.subject_id = p.id AND v.workspace_id = p.workspace_id AND v.kind = 'closing' ORDER BY v.created_at LIMIT 1) AS code
  FROM period_closings p`;

const fromAfter = (closed: IsoDate | null): IsoDate | null => (closed === null ? null : addDays(closed, 1));

/** Meses de calendario enteros entre dos fechas, incluidas. */
function fullMonths(from: IsoDate, to: IsoDate): number {
  const index = (d: IsoDate) => Number(d.slice(0, 4)) * 12 + Number(d.slice(5, 7));
  const first = index(from) + (from.endsWith('-01') ? 0 : 1);
  const last = index(to) - (to === monthRange(monthKey(to)).to ? 0 : 1);
  return Math.max(0, last - first + 1);
}

/**
 * Fijos del periodo sin registrar. Las fechas exactas las lleva el servicio de fijos en schedule_occurrences;
 * aquí se leen las pendientes y, además, los fijos activos que por fuerza tienen alguna fecha en el periodo y
 * ninguna fila: los que nadie ha vuelto a mirar desde que vencieron.
 */
async function openSchedules(tx: SqlExecutor, workspaceId: Id, from: IsoDate | null, through: IsoDate): Promise<ClosingAttention['schedules']> {
  const pending = await tx.all<{ id: string; description: string; due_date: string }>(
    `SELECT s.id, s.description, o.due_date FROM schedules s JOIN schedule_occurrences o ON o.schedule_id = s.id
     WHERE s.workspace_id = ? AND o.status = 'pending' AND o.due_date BETWEEN ? AND ? ORDER BY o.due_date, s.id`,
    [workspaceId, from ?? '0000-00-00', through],
  );
  const silent = await tx.all<{ id: string; description: string; freq: string; every: number; start_date: string; end_date: string | null }>(
    `SELECT s.id, s.description, s.freq, s.every, s.start_date, s.end_date FROM schedules s
     WHERE s.workspace_id = :ws AND s.ended_at IS NULL AND s.paused_at IS NULL AND s.start_date <= :through
       AND (s.max_times IS NULL OR s.max_times > (SELECT COUNT(*) FROM schedule_occurrences o WHERE o.schedule_id = s.id))
       AND NOT EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.schedule_id = s.id AND o.due_date BETWEEN max(s.start_date, :from) AND :through)
     ORDER BY s.start_date, s.id`,
    { ws: workspaceId, from: from ?? '0000-00-00', through },
  );
  const certain = silent.filter((s) => {
    const start = from === null || s.start_date > from ? s.start_date : from;
    const end = s.end_date !== null && s.end_date < through ? s.end_date : through;
    if (end < start) return false;
    switch (s.freq) {
      case 'day':
        return addDays(start, s.every - 1) <= end;
      case 'week':
        return addDays(start, 7 * s.every - 1) <= end;
      case 'month':
        return fullMonths(start, end) >= s.every;
      default:
        return fullMonths(start, end) >= 12 * s.every;
    }
  });
  return [
    ...pending.map((p) => ({ scheduleId: p.id, description: p.description, dueDate: p.due_date })),
    ...certain.map((s) => ({ scheduleId: s.id, description: s.description, dueDate: null })),
  ];
}

export function createClosingsService(deps: CoreDeps, signals: Pick<SignalsService, 'list'>): ClosingsService {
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

  return {
    suggest: (workspaceId) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const closed = await closedThrough(tx, workspaceId);
        const maxDate = clock.today();
        const throughDate = addDays(`${monthKey(maxDate)}-01`, -1);
        const open = await tx.get('SELECT 1 AS x FROM transactions WHERE workspace_id = ? AND date > ? AND date <= ? LIMIT 1', [
          workspaceId, closed ?? '', throughDate,
        ]);
        return { throughDate: open === undefined ? null : throughDate, minDate: fromAfter(closed), maxDate };
      }),

    async preview(workspaceId, throughDate) {
      const { from, ...rest } = await readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const from = assertRange(await closedThrough(tx, workspaceId), throughDate);
        const uncounted = await tx.all<{ id: string; name: string; last: string | null }>(
          `SELECT a.id, a.name, (SELECT MAX(c.date) FROM cash_counts c WHERE c.account_id = a.id) AS last
           FROM accounts a
           WHERE a.workspace_id = :ws AND a.type = 'cash' AND a.archived_at IS NULL
             AND EXISTS (SELECT 1 FROM transactions t WHERE t.account_id = a.id AND t.status = 'active' AND t.date BETWEEN :from AND :through)
             AND NOT EXISTS (SELECT 1 FROM cash_counts c WHERE c.account_id = a.id AND c.date >= :from)
           ORDER BY a.sort_order, a.id`,
          { ws: workspaceId, from: from ?? '0000-00-00', through: throughDate },
        );
        return {
          from,
          figures: await periodFigures(tx, workspaceId, from, throughDate),
          schedules: await openSchedules(tx, workspaceId, from, throughDate),
          uncountedAccounts: uncounted.map((u) => ({ accountId: u.id, name: u.name, lastCountDate: u.last })),
        };
      });
      return {
        fromDate: from,
        throughDate,
        ...rest.figures,
        attention: {
          schedules: rest.schedules,
          signals: await signals.list(workspaceId, { ...(from === null ? {} : { from }), to: throughDate }),
          uncountedAccounts: rest.uncountedAccounts,
        },
      };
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
