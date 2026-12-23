// Lectura y ayudas de fijos que comparten schedules, debts y forecast. Interno: la interfaz usa los servicios.
import { toIsoDate } from '../dates';
import { DomainError } from '../errors';
import type { SqlExecutor } from '../ports';
import { nextOccurrence, occurrencesBetween, type RuleOccurrence } from '../schedule-rule';
import {
  insertSql,
  recordValues,
  selectColumns,
  toBool,
  toFieldValue,
  type ScheduleFieldValueRecord,
  type ScheduleOccurrenceRecord,
  type ScheduleRecord,
} from '../sql/rows';
import type {
  FieldValues,
  Id,
  IsoDate,
  OccurrenceStatus,
  Schedule,
  ScheduleKind,
  ScheduleMode,
  ScheduleRule,
  Timestamp,
} from '../types';
import type { UowCtx } from '../uow';

export const marks = (n: number): string => Array.from({ length: n }, () => '?').join(', ');

/** Día local de una marca del sistema (el mismo calendario que clock.today()). */
export const localDay = (at: Timestamp): IsoDate => toIsoDate(new Date(at));

// ── Fila ↔ dominio ───────────────────────────────────────────────────────────────────

export function toSchedule(r: ScheduleRecord, values: FieldValues = {}): Schedule {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    kind: r.kind as ScheduleKind,
    accountId: r.account_id,
    toAccountId: r.to_account_id,
    amountMinor: Number(r.amount_minor),
    amountIsEstimate: toBool(r.amount_is_estimate),
    description: r.description,
    notes: r.notes,
    values,
    debtId: r.debt_id,
    rule: {
      freq: r.freq as ScheduleRule['freq'],
      every: Number(r.every),
      days: r.days === null ? null : (JSON.parse(r.days) as number[]),
      weekend: r.weekend as ScheduleRule['weekend'],
      startDate: r.start_date,
      endDate: r.end_date,
      maxTimes: r.max_times === null ? null : Number(r.max_times),
    },
    mode: r.mode as ScheduleMode,
    pausedAt: r.paused_at,
    endedAt: r.ended_at,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function scheduleToRecord(s: Schedule): ScheduleRecord {
  return {
    id: s.id,
    workspace_id: s.workspaceId,
    kind: s.kind,
    account_id: s.accountId,
    to_account_id: s.toAccountId,
    amount_minor: s.amountMinor,
    amount_is_estimate: s.amountIsEstimate ? 1 : 0,
    description: s.description,
    notes: s.notes,
    debt_id: s.debtId,
    freq: s.rule.freq,
    every: s.rule.every,
    days: s.rule.days === null ? null : JSON.stringify(s.rule.days),
    weekend: s.rule.weekend,
    start_date: s.rule.startDate,
    end_date: s.rule.endDate,
    max_times: s.rule.maxTimes,
    mode: s.mode,
    paused_at: s.pausedAt,
    ended_at: s.endedAt,
    created_at: s.createdAt,
    updated_at: s.updatedAt,
  };
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

async function withValues(tx: SqlExecutor, records: readonly ScheduleRecord[], where: string, params: string[]): Promise<Schedule[]> {
  if (records.length === 0) return [];
  const rows = await tx.all<ScheduleFieldValueRecord>(
    `SELECT ${selectColumns('schedule_field_values', 'v')} FROM schedule_field_values v JOIN schedules s ON s.id = v.schedule_id
     WHERE ${where}`,
    params,
  );
  const values = new Map<Id, FieldValues>();
  for (const { schedule_id, ...v } of rows) {
    const own = values.get(schedule_id) ?? {};
    own[v.field_id] = toFieldValue({ ...v, transaction_id: '' });
    values.set(schedule_id, own);
  }
  return records.map((r) => toSchedule(r, values.get(r.id) ?? {}));
}

/** Fijos del espacio, los vigentes primero. */
export async function loadSchedules(tx: SqlExecutor, workspaceId: Id, opts: { includeEnded: boolean }): Promise<Schedule[]> {
  const where = `s.workspace_id = ?${opts.includeEnded ? '' : ' AND s.ended_at IS NULL'}`;
  const records = await tx.all<ScheduleRecord>(
    `SELECT ${selectColumns('schedules', 's')} FROM schedules s WHERE ${where} ORDER BY s.ended_at IS NOT NULL, s.created_at, s.id`,
    [workspaceId],
  );
  return withValues(tx, records, where, [workspaceId]);
}

export async function requireSchedule(tx: SqlExecutor, id: Id): Promise<Schedule> {
  const record = await tx.get<ScheduleRecord>(`SELECT ${selectColumns('schedules')} FROM schedules WHERE id = ?`, [id]);
  if (!record) throw new DomainError('not_found', { entity: 'schedule', id });
  return (await withValues(tx, [record], 's.id = ?', [id]))[0]!;
}

/** Lo que consta de cada fecha de un fijo: dueDate → estado. */
export type OccurrenceRow = { status: OccurrenceStatus; transactionId: Id | null };
export type OccurrenceRows = ReadonlyMap<IsoDate, OccurrenceRow>;
const NO_ROWS: OccurrenceRows = new Map();
export const rowsOf = (all: ReadonlyMap<Id, OccurrenceRows>, scheduleId: Id): OccurrenceRows => all.get(scheduleId) ?? NO_ROWS;

/** Fechas con estado de todos los fijos del espacio, o de uno. */
export async function loadOccurrences(tx: SqlExecutor, of: { workspaceId: Id } | { scheduleId: Id }): Promise<Map<Id, Map<IsoDate, OccurrenceRow>>> {
  const rows = await tx.all<ScheduleOccurrenceRecord>(
    `SELECT ${selectColumns('schedule_occurrences', 'o')} FROM schedule_occurrences o JOIN schedules s ON s.id = o.schedule_id
     WHERE ${'workspaceId' in of ? 's.workspace_id' : 's.id'} = ? ORDER BY o.schedule_id, o.due_date`,
    ['workspaceId' in of ? of.workspaceId : of.scheduleId],
  );
  const out = new Map<Id, Map<IsoDate, OccurrenceRow>>();
  for (const r of rows) {
    let own = out.get(r.schedule_id);
    if (!own) out.set(r.schedule_id, (own = new Map()));
    own.set(r.due_date, { status: r.status as OccurrenceStatus, transactionId: r.transaction_id });
  }
  return out;
}

/** Hasta qué fecha está cerrado el espacio, o null. */
export async function closedThrough(tx: Pick<SqlExecutor, 'get'>, workspaceId: Id): Promise<IsoDate | null> {
  const r = await tx.get<{ d: string | null }>(
    'SELECT MAX(through_date) AS d FROM period_closings WHERE workspace_id = ? AND reopened_at IS NULL',
    [workspaceId],
  );
  return r?.d ?? null;
}

export function assertOpenPeriod(closed: IsoDate | null, date: IsoDate): void {
  if (closed !== null && date <= closed) throw new DomainError('period_closed', { throughDate: closed, date });
}

// ── Fechas sin resolver ──────────────────────────────────────────────────────────────

const isResolved = (row: OccurrenceRow | undefined): boolean => row !== undefined && row.status !== 'pending';

/**
 * Fechas del fijo sin registrar ni omitir, hasta `to` y desde su comienzo (las atrasadas no caducan).
 * Terminado: ninguna. En pausa: solo las que ya estaban atrasadas al pausar.
 */
export function openOccurrences(s: Schedule, rows: OccurrenceRows, to: IsoDate): RuleOccurrence[] {
  if (s.endedAt !== null) return [];
  const pausedOn = s.pausedAt === null ? null : localDay(s.pausedAt);
  // El ajuste de fin de semana puede adelantar la primera fecha a antes de startDate: se busca con margen.
  return occurrencesBetween(s.rule, '1000-01-03', to).filter(
    (o) => !isResolved(rows.get(o.dueDate)) && (pausedOn === null || o.date < pausedOn),
  );
}

/** La próxima fecha sin resolver, hoy o después. Null si está en pausa, terminado o ya no le quedan. */
export function nextOpen(s: Schedule, rows: OccurrenceRows, today: IsoDate): RuleOccurrence | null {
  if (s.endedAt !== null || s.pausedAt !== null) return null;
  // Dos días de margen: la fecha de la regla puede ser anterior a hoy y registrarse el lunes.
  let o = nextOccurrence(s.rule, today);
  while (o !== null && (o.date < today || isResolved(rows.get(o.dueDate)))) {
    o = nextOccurrence(s.rule, dayAfter(o.dueDate), 'dueDate');
  }
  return o;
}
const dayAfter = (iso: IsoDate): IsoDate => new Date(Date.parse(`${iso}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

// ── Escritura ────────────────────────────────────────────────────────────────────────

/** Deja constancia del estado de unas fechas. Una ya registrada es final: el trigger lo impide. */
export async function writeOccurrences(
  ctx: Pick<UowCtx, 'tx' | 'clock' | 'touch'>,
  rows: ReadonlyArray<{ scheduleId: Id; dueDate: IsoDate; status: OccurrenceStatus; transactionId?: Id }>,
): Promise<void> {
  if (rows.length === 0) return;
  const at = ctx.clock.now().toISOString();
  await ctx.tx.runMany(
    `${insertSql('schedule_occurrences')}
     ON CONFLICT (schedule_id, due_date) DO UPDATE SET status = excluded.status, transaction_id = excluded.transaction_id,
       resolved_at = excluded.resolved_at`,
    rows.map((r) =>
      recordValues('schedule_occurrences', {
        schedule_id: r.scheduleId,
        due_date: r.dueDate,
        status: r.status,
        transaction_id: r.transactionId ?? null,
        resolved_at: at,
      }),
    ),
  );
  ctx.touch('schedule_occurrences');
}

/** Da por omitidas las fechas que cayeron mientras el fijo no estaba en marcha (desde `from`, sin llegar a `until`). */
export async function skipIdleDates(ctx: UowCtx, s: Schedule, from: IsoDate, until: IsoDate): Promise<number> {
  if (from >= until) return 0;
  const rows = rowsOf(await loadOccurrences(ctx.tx, { scheduleId: s.id }), s.id);
  const idle = occurrencesBetween(s.rule, from, until).filter((o) => o.date < until && !isResolved(rows.get(o.dueDate)));
  await writeOccurrences(ctx, idle.map((o) => ({ scheduleId: s.id, dueDate: o.dueDate, status: 'skipped' })));
  return idle.length;
}
