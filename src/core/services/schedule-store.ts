// Lectura y ayudas de fijos que comparten schedules, debts y forecast. Interno: la interfaz usa los servicios.
import { toIsoDate } from '../dates';
import { DomainError } from '../errors';
import type { SqlExecutor } from '../ports';
import { nextOccurrence, occurrencesBetween, occurrencesOf, type RuleOccurrence } from '../schedule-rule';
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
import type { AuditRecordInput } from './audit';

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

/** Cada fijo con sus valores, en un viaje: una fila por valor, o una sola si no tiene ninguno. */
async function read(tx: SqlExecutor, where: string, id: Id): Promise<Schedule[]> {
  const rows = await tx.all<ScheduleRecord & { [K in keyof ScheduleFieldValueRecord]: ScheduleFieldValueRecord[K] | null }>(
    `SELECT ${selectColumns('schedules', 's')}, ${selectColumns('schedule_field_values', 'v')}
     FROM schedules s LEFT JOIN schedule_field_values v ON v.schedule_id = s.id
     WHERE ${where} ORDER BY s.ended_at IS NOT NULL, s.created_at, s.id`,
    [id],
  );
  const out = new Map<Id, Schedule>();
  for (const r of rows) {
    let own = out.get(r.id);
    if (own === undefined) out.set(r.id, (own = toSchedule(r)));
    if (r.field_id !== null) own.values[r.field_id] = toFieldValue({ ...(r as ScheduleFieldValueRecord), transaction_id: '' });
  }
  return [...out.values()];
}

/** Fijos del espacio, los vigentes primero. */
export async function loadSchedules(tx: SqlExecutor, workspaceId: Id, opts: { includeEnded: boolean }): Promise<Schedule[]> {
  return read(tx, `s.workspace_id = ?${opts.includeEnded ? '' : ' AND s.ended_at IS NULL'}`, workspaceId);
}

export async function requireSchedule(tx: SqlExecutor, id: Id): Promise<Schedule> {
  const [schedule] = await read(tx, 's.id = ?', id);
  if (!schedule) throw new DomainError('not_found', { entity: 'schedule', id });
  return schedule;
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
/** Las fechas sin resolver en orden, las atrasadas primero, hasta `most`. Con la fecha en que se apuntan. */
export function openDates(s: Schedule, rows: OccurrenceRows, most: number): IsoDate[] {
  const out: IsoDate[] = [];
  if (s.endedAt !== null) return out;
  for (const o of occurrencesOf(s.rule)) {
    if (out.length === most) break;
    if (!isResolved(rows.get(o.dueDate))) out.push(o.date);
  }
  return out;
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

/** Se deshizo al crearlo: terminó antes de empezar. No sale en las listas ni tapa lo que se detecta; su historial se conserva. */
export const neverWas = (s: Pick<Schedule, 'createdAt' | 'endedAt'>): boolean => s.endedAt !== null && s.endedAt < s.createdAt;
export const endedBeforeStart = (s: Pick<Schedule, 'createdAt'>): string => new Date(Date.parse(s.createdAt) - 1).toISOString();

/** Una fecha que cambia, en el historial. */
export const occurrenceLine = (ref: { scheduleId: Id; dueDate: IsoDate }, old: string | null, next: string) => ({ entityId: ref.scheduleId, path: `occurrence:${ref.dueDate}`, old, new: next });

/** Da por omitidas las fechas que cayeron mientras el fijo no estaba en marcha (desde `from`, sin llegar a `until`). Devuelve sus líneas. */
export async function skipIdleDates(ctx: UowCtx, s: Schedule, from: IsoDate, until: IsoDate): Promise<AuditRecordInput['changes']> {
  if (from >= until) return [];
  const rows = rowsOf(await loadOccurrences(ctx.tx, { scheduleId: s.id }), s.id);
  const idle = occurrencesBetween(s.rule, from, until).filter((o) => o.date < until && !isResolved(rows.get(o.dueDate)));
  await writeOccurrences(ctx, idle.map((o) => ({ scheduleId: s.id, dueDate: o.dueDate, status: 'skipped' })));
  return idle.map((o) => occurrenceLine({ scheduleId: s.id, dueDate: o.dueDate }, null, 'skipped'));
}
