// Suscripciones (docs/PLAN-0.2.md §9.4). Una suscripción ES un fijo de salida marcado como tal: mismo motor, otra
// lectura. Aquí está la marca, la fecha de la prueba gratis, la de cancelación y de dónde salen sus cobros.
//
// - Sus cobros son lo que registró el fijo y lo que se anotó suelto con el mismo nombre: así dice que subió de precio
//   aunque se aceptara hoy, y que se cobró después de cancelarla.
// - Cancelarla termina el fijo y lo dice en el historial. Cuadra no cancela nada con nadie.
import { addDays } from '../dates';
import { DomainError } from '../errors';
import { Money } from '../money';
import { equivalents, monthlyEquivalent, yearlyEquivalent, type RuleOccurrence } from '../schedule-rule';
import { matchService, type Service } from '../service-catalog';
import { askUse, chargesAfterCancel, duplicateKinds, priceChange, trialState, type Charge, type PriceChange } from '../subscriptions';
import { insertSql, recordValues, selectColumns, type SubscriptionRecord } from '../sql/rows';
import { normalizeSearch } from '../text';
import type { SqlExecutor } from '../ports';
import type { Id, IsoDate, Minor, Mutation, Schedule, ScheduleRule } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { receiptHeadSql, receiptMinorSql } from './receipts';
import { localDay, requireSchedule, skipIdleDates } from './schedule-store';
import { baseDescription, groupsSince, suggestSchedules, type ScheduleSuggestion } from './schedule-suggest';
import { insertSchedule, loadUpcoming, toView, type CreateScheduleInput, type UpcomingState } from './schedules';
import { readWsSetting, writeWsSetting } from './settings';
import { assertDate, loadWorkspaceContext } from './validation';

/** trial: aún no se cobra. finished: la regla se acabó sola (unas cuotas). */
export type SubscriptionStatus = 'active' | 'trial' | 'paused' | 'cancelled' | 'finished';

export interface SubscriptionCharge extends Charge {
  transactionId: Id;
}
export interface SubscriptionView {
  scheduleId: Id;
  description: string;
  /** Si es un servicio conocido. */
  service: Service | null;
  accountId: Id;
  amountMinor: Minor;
  amountIsEstimate: boolean;
  rule: ScheduleRule;
  status: SubscriptionStatus;
  next: RuleOccurrence | null;
  monthlyMinor: Minor;
  yearlyMinor: Minor;
  /** El último cambio de precio que sigue en pie, para arriba o para abajo. */
  priceChange: PriceChange | null;
  trial: { endsOn: IsoDate; state: 'active' | 'over'; daysLeft: number } | null;
  cancelledOn: IsoDate | null;
  /** Cobros que llegaron estando ya cancelada. */
  chargedAfter: SubscriptionCharge[];
  /** Otras en marcha que sirven para lo mismo. */
  sameKindIds: Id[];
  /** Los que se conocen, del más viejo al más nuevo. */
  charges: SubscriptionCharge[];
  /** Lo que se lleva pagado entre todos ellos. */
  paidMinor: Minor;
  /** Han pasado dos cobros sin que se anote ninguno: el último, este. */
  silentSince: IsoDate | null;
  /** El día en que se dijo «la sigo usando». */
  keptOn: IsoDate | null;
  /** Toca preguntar si la sigue usando. */
  askUse: boolean;
}
export interface SubscriptionsOverview {
  /** En marcha, a prueba o en pausa: las de más peso primero. */
  active: SubscriptionView[];
  /** Canceladas y acabadas: las últimas primero. */
  cancelled: SubscriptionView[];
  /** De las que se están cobrando: ni a prueba ni en pausa. */
  monthlyMinor: Minor;
  yearlyMinor: Minor;
  /** Lo que se deja de pagar al año con las canceladas. */
  savedYearlyMinor: Minor;
  approximate: boolean;
}

export type CreateSubscriptionInput = Omit<CreateScheduleInput, 'kind' | 'toAccountId' | 'debtId'> & { trialEndsOn?: IsoDate | null };

export interface SubscriptionsService {
  overview(workspaceId: Id): Promise<SubscriptionsOverview>;
  /** Lo que parece una suscripción en lo anotado y aún no se lleva. `accept` con su `key`, o `dismiss`. */
  suggest(workspaceId: Id): Promise<ScheduleSuggestion[]>;
  accept(workspaceId: Id, key: string): Promise<Mutation<SubscriptionView>>;
  /** No volver a proponerla. `on: false` la vuelve a proponer. */
  dismiss(workspaceId: Id, key: string, on?: boolean): Promise<void>;
  create(input: CreateSubscriptionInput): Promise<Mutation<SubscriptionView>>;
  /** Un fijo de salida que ya existía pasa a verse también como suscripción. */
  mark(scheduleId: Id): Promise<Mutation<SubscriptionView>>;
  /** Deja de verse como suscripción. El fijo sigue. */
  unmark(scheduleId: Id): Promise<Mutation<void>>;
  setTrial(scheduleId: Id, endsOn: IsoDate | null): Promise<Mutation<SubscriptionView>>;
  /** Termina el fijo y apunta la fecha (hoy o antes). */
  cancel(scheduleId: Id, opts?: { on?: IsoDate }): Promise<Mutation<SubscriptionView>>;
  /** «La sigo usando»: no se vuelve a preguntar en medio año. `on: null` lo deshace. */
  keep(scheduleId: Id, on?: IsoDate | null): Promise<void>;
  /** Otra vez en marcha. Lo que cayó mientras tanto no se reclama. */
  resume(scheduleId: Id): Promise<Mutation<SubscriptionView>>;
}

/** Tantos cobros sin verse y ya no parece un olvido de un día. */
const SILENT_AFTER = 2;
const HISTORY_DAYS = 800;
const MAX_DISMISSED = 200;

async function loadMarks(tx: SqlExecutor, workspaceId: Id): Promise<Map<Id, SubscriptionRecord>> {
  const rows = await tx.all<SubscriptionRecord>(
    `SELECT ${selectColumns('subscriptions', 'u')} FROM subscriptions u JOIN schedules s ON s.id = u.schedule_id WHERE s.workspace_id = ? AND u.unmarked_at IS NULL`,
    [workspaceId],
  );
  return new Map(rows.map((r) => [r.schedule_id, r]));
}

/** Lo cobrado por cada una: lo que registró su fijo y lo que se anotó suelto con su nombre. */
async function loadCharges(tx: SqlExecutor, st: UpcomingState, schedules: readonly Schedule[]): Promise<Map<Id, SubscriptionCharge[]>> {
  const out = new Map<Id, SubscriptionCharge[]>(schedules.map((s) => [s.id, []]));
  if (schedules.length === 0) return out;
  const posted = await tx.all<{ schedule_id: string; id: string; date: string; amount: number }>(
    `SELECT o.schedule_id, t.id, t.date, ${receiptMinorSql('t')} AS amount FROM schedule_occurrences o JOIN transactions t ON t.id = o.transaction_id
     WHERE o.schedule_id IN (SELECT value FROM json_each(?)) AND t.status = 'active' AND t.kind = 'expense' AND t.date <= ? AND ${receiptHeadSql('t')}`,
    [JSON.stringify(schedules.map((s) => s.id)), st.today],
  );
  for (const r of posted) out.get(r.schedule_id)?.push({ transactionId: r.id, date: r.date, amountMinor: Number(r.amount) });
  const loose = await groupsSince(tx, st.ws.workspace.id, addDays(st.today, -HISTORY_DAYS), st.today);
  for (const s of schedules) {
    const service = matchService(s.description);
    const base = normalizeSearch(baseDescription(s.description));
    for (const [key, group] of loose) {
      const mine = service === null ? group.service === null && group.kind === 'expense' && base !== '' && key.endsWith(`|${base}`) : group.service?.key === service.key;
      if (mine) out.get(s.id)!.push(...group.seen.map((x) => ({ transactionId: x.id, date: x.date, amountMinor: x.amountMinor })));
    }
    out.get(s.id)!.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : a.transactionId < b.transactionId ? -1 : 1));
  }
  return out;
}

async function loadViews(tx: SqlExecutor, workspaceId: Id, today: IsoDate): Promise<SubscriptionView[]> {
  const marks = await loadMarks(tx, workspaceId);
  const st = await loadUpcoming(tx, workspaceId, today, { includeEnded: true });
  const mine = st.schedules.filter((s) => marks.has(s.id));
  const charges = await loadCharges(tx, st, mine);
  const kept = await readWsSetting(tx, workspaceId, 'subscriptions.kept');
  const views = mine.map((s): SubscriptionView => {
    const mark = marks.get(s.id)!;
    const view = toView(st, s);
    const service = matchService(s.description);
    const own = charges.get(s.id)!;
    const trial = trialState(mark.trial_ends_on, today);
    const cancelledOn = mark.cancelled_on ?? (s.endedAt === null ? null : localDay(s.endedAt));
    const status: SubscriptionStatus =
      cancelledOn !== null ? 'cancelled' : view.status === 'paused' ? 'paused' : view.status === 'finished' ? 'finished' : trial?.state === 'active' ? 'trial' : 'active';
    return {
      scheduleId: s.id,
      description: s.description,
      service,
      accountId: s.accountId,
      amountMinor: s.amountMinor,
      amountIsEstimate: s.amountIsEstimate,
      rule: s.rule,
      status,
      next: view.next,
      monthlyMinor: monthlyEquivalent(s.rule, s.amountMinor),
      yearlyMinor: yearlyEquivalent(s.rule, s.amountMinor),
      priceChange: priceChange(own, { foreign: service?.foreign ?? false }),
      trial: trial === null ? null : { endsOn: mark.trial_ends_on!, ...trial },
      cancelledOn,
      chargedAfter: cancelledOn === null ? [] : chargesAfterCancel(own, cancelledOn),
      sameKindIds: [],
      charges: own,
      paidMinor: own.reduce((sum, c) => Money.add(sum, c.amountMinor), 0),
      silentSince: status === 'active' && view.overdueCount >= SILENT_AFTER ? (own.at(-1)?.date ?? null) : null,
      keptOn: kept[s.id] ?? null,
      askUse: status === 'active' && askUse({ charges: own, keptOn: kept[s.id] ?? null }, today),
    };
  });
  const running = views.filter((v) => v.status === 'active' || v.status === 'trial');
  for (const { ids } of duplicateKinds(running.map((v) => ({ id: v.scheduleId, kind: v.service?.kind ?? null, yearlyMinor: v.yearlyMinor })))) {
    for (const v of running) if (ids.includes(v.scheduleId)) v.sameKindIds = ids.filter((id) => id !== v.scheduleId);
  }
  return views;
}

export function createSubscriptionsService(deps: CoreDeps): SubscriptionsService {
  const today = () => deps.clock.today();

  const workspaceOf = async (scheduleId: Id): Promise<Id> => {
    const r = await deps.driver.get<{ workspace_id: string }>('SELECT workspace_id FROM schedules WHERE id = ?', [scheduleId]);
    if (!r) throw new DomainError('not_found', { entity: 'schedule', id: scheduleId });
    return r.workspace_id;
  };
  const viewOf = async (tx: SqlExecutor, workspaceId: Id, scheduleId: Id): Promise<SubscriptionView> => {
    const view = (await loadViews(tx, workspaceId, today())).find((v) => v.scheduleId === scheduleId);
    if (view === undefined) throw new DomainError('not_found', { entity: 'subscription', id: scheduleId });
    return view;
  };
  const record = (ctx: UowCtx, s: Schedule, entry: Pick<AuditRecordInput, 'action' | 'message' | 'changes'> & { params?: Record<string, unknown> }) =>
    ctx.audit.record(ctx.tx, {
      workspaceId: s.workspaceId, entityType: 'schedule', entityId: s.id, accountId: s.accountId, batchId: null, ...entry,
      params: { description: s.description, amountMinor: s.amountMinor, rule: s.rule, ...entry.params },
    });
  /** Escribe la marca. La que ya existía conserva su fecha de alta. */
  const writeMark = async (ctx: UowCtx, scheduleId: Id, set: Partial<Pick<SubscriptionRecord, 'trial_ends_on' | 'cancelled_on' | 'unmarked_at'>>): Promise<void> => {
    const at = ctx.clock.now().toISOString();
    const current = await ctx.tx.get<SubscriptionRecord>(`SELECT ${selectColumns('subscriptions')} FROM subscriptions WHERE schedule_id = ?`, [scheduleId]);
    const next: SubscriptionRecord = { schedule_id: scheduleId, trial_ends_on: null, cancelled_on: null, unmarked_at: null, created_at: at, ...current, ...set, updated_at: at };
    if (current === undefined) await ctx.tx.run(insertSql('subscriptions'), recordValues('subscriptions', next));
    else await ctx.tx.run('UPDATE subscriptions SET trial_ends_on = ?, cancelled_on = ?, unmarked_at = ?, updated_at = ? WHERE schedule_id = ?', [next.trial_ends_on, next.cancelled_on, next.unmarked_at, at, scheduleId]);
    ctx.touch('subscriptions');
  };
  const markOf = async (tx: SqlExecutor, workspaceId: Id, scheduleId: Id): Promise<SubscriptionRecord> => {
    const mark = (await loadMarks(tx, workspaceId)).get(scheduleId);
    if (mark === undefined) throw new DomainError('not_found', { entity: 'subscription', id: scheduleId });
    return mark;
  };

  async function insertNew(ctx: UowCtx, { trialEndsOn = null, ...input }: CreateSubscriptionInput): Promise<SubscriptionView> {
    if (trialEndsOn !== null) assertDate(trialEndsOn, { field: 'trialEndsOn' });
    const { schedule, changes } = await insertSchedule(ctx, await loadWorkspaceContext(ctx.tx, input.workspaceId), { ...input, kind: 'expense' });
    await writeMark(ctx, schedule.id, { trial_ends_on: trialEndsOn });
    await record(ctx, schedule, {
      action: 'create',
      message: 'audit.subscription.create',
      changes: [...changes, { entityId: schedule.id, path: 'subscription', new: { trialEndsOn } }],
    });
    return viewOf(ctx.tx, schedule.workspaceId, schedule.id);
  }

  const writeKept = async (ctx: UowCtx, workspaceId: Id, scheduleId: Id, on: IsoDate | null): Promise<void> => {
    // Solo las que siguen llevándose: una quitada no guarda su respuesta.
    const marks = await loadMarks(ctx.tx, workspaceId);
    const rest = Object.entries(await readWsSetting(ctx.tx, workspaceId, 'subscriptions.kept')).filter(([id]) => id !== scheduleId && marks.has(id));
    await writeWsSetting(ctx, workspaceId, 'subscriptions.kept', Object.fromEntries([...rest, ...(on === null ? [] : [[scheduleId, on] as const])]));
  };

  const dismissed = async (tx: SqlExecutor, workspaceId: Id): Promise<string[]> => {
    const row = await tx.get<{ value: string }>("SELECT value FROM settings WHERE scope_id = ? AND key = 'subscriptions.dismissed'", [workspaceId]);
    return row === undefined ? [] : (JSON.parse(row.value) as string[]);
  };
  const suggestIn = async (tx: SqlExecutor, workspaceId: Id) =>
    suggestSchedules(tx, await loadWorkspaceContext(tx, workspaceId), today(), { subscriptions: true, except: await dismissed(tx, workspaceId) });

  return {
    async overview(workspaceId) {
      return readTx(deps, async (tx) => {
        const views = await loadViews(tx, workspaceId, today());
        const over = (v: SubscriptionView) => v.status === 'cancelled' || v.status === 'finished';
        const active = views.filter((v) => !over(v)).sort((a, b) => b.yearlyMinor - a.yearlyMinor || (a.scheduleId < b.scheduleId ? -1 : 1));
        const cancelled = views.filter(over).sort((a, b) => ((a.cancelledOn ?? '') < (b.cancelledOn ?? '') ? 1 : -1));
        const paying = active.filter((v) => v.status === 'active');
        return {
          active,
          cancelled,
          ...equivalents(paying),
          savedYearlyMinor: equivalents(cancelled.filter((v) => v.status === 'cancelled')).yearlyMinor,
          approximate: paying.some((v) => v.amountIsEstimate),
        };
      });
    },

    suggest: (workspaceId) => readTx(deps, (tx) => suggestIn(tx, workspaceId)),

    accept: (workspaceId, key) =>
      mutate(deps, workspaceId, 'subscriptions.accept', async (ctx) => {
        const found = (await suggestIn(ctx.tx, workspaceId)).find((s) => s.key === key);
        if (found === undefined) throw new DomainError('not_found', { entity: 'suggestion', key });
        const { kind: _k, toAccountId: _t, debtId: _d, ...draft } = found.draft;
        const { scheduleId } = await insertNew(ctx, draft);
        // Decir que se sigue pagando ya contesta si se usa: no se vuelve a preguntar en un rato.
        await writeKept(ctx, workspaceId, scheduleId, today());
        return viewOf(ctx.tx, workspaceId, scheduleId);
      }),

    async dismiss(workspaceId, key, on = true) {
      await mutate(deps, workspaceId, 'subscriptions.dismiss', async (ctx) => {
        await loadWorkspaceContext(ctx.tx, workspaceId);
        const now = await dismissed(ctx.tx, workspaceId);
        if (now.includes(key) === on) return;
        await ctx.tx.run(
          `INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, 'subscriptions.dismissed', ?, ?)
           ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
          [workspaceId, JSON.stringify(on ? [...now, key].slice(-MAX_DISMISSED) : now.filter((k) => k !== key)), ctx.clock.now().toISOString()],
        );
        ctx.touch('settings');
      });
    },

    create: (input) => mutate(deps, input.workspaceId, 'subscriptions.create', (ctx) => insertNew(ctx, input)),

    async mark(scheduleId) {
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'subscriptions.mark', async (ctx) => {
        const s = await requireSchedule(ctx.tx, scheduleId);
        if (s.kind !== 'expense') throw new DomainError('schedule_invalid', { field: 'kind' });
        if (!(await loadMarks(ctx.tx, workspaceId)).has(scheduleId)) {
          await writeMark(ctx, scheduleId, { unmarked_at: null });
          await record(ctx, s, { action: 'edit', message: 'audit.subscription.mark', changes: [{ entityId: scheduleId, path: 'subscription', old: false, new: true }] });
        }
        return viewOf(ctx.tx, workspaceId, scheduleId);
      });
    },

    async unmark(scheduleId) {
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'subscriptions.unmark', async (ctx) => {
        const s = await requireSchedule(ctx.tx, scheduleId);
        if (!(await loadMarks(ctx.tx, workspaceId)).has(scheduleId)) return;
        await writeMark(ctx, scheduleId, { unmarked_at: ctx.clock.now().toISOString() });
        await record(ctx, s, { action: 'edit', message: 'audit.subscription.unmark', changes: [{ entityId: scheduleId, path: 'subscription', old: true, new: false }] });
      });
    },

    async setTrial(scheduleId, endsOn) {
      if (endsOn !== null) assertDate(endsOn, { field: 'endsOn' });
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'subscriptions.setTrial', async (ctx) => {
        const s = await requireSchedule(ctx.tx, scheduleId);
        const mark = await markOf(ctx.tx, workspaceId, scheduleId);
        if (mark.trial_ends_on !== endsOn) {
          await writeMark(ctx, scheduleId, { trial_ends_on: endsOn });
          await record(ctx, s, { action: 'edit', message: 'audit.subscription.trial', changes: [{ entityId: scheduleId, path: 'trial_ends_on', old: mark.trial_ends_on, new: endsOn }] });
        }
        return viewOf(ctx.tx, workspaceId, scheduleId);
      });
    },

    async cancel(scheduleId, opts = {}) {
      const on = opts.on ?? today();
      assertDate(on, { field: 'on' });
      if (on > today()) throw new DomainError('invalid_date', { field: 'on', date: on, reason: 'future' });
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'subscriptions.cancel', async (ctx) => {
        const s = await requireSchedule(ctx.tx, scheduleId);
        const mark = await markOf(ctx.tx, workspaceId, scheduleId);
        if (mark.cancelled_on === null) {
          const at = ctx.clock.now().toISOString();
          await ctx.tx.run('UPDATE schedules SET ended_at = COALESCE(ended_at, ?), updated_at = ? WHERE id = ?', [at, at, scheduleId]);
          ctx.touch('schedules');
          await writeMark(ctx, scheduleId, { cancelled_on: on });
          await record(ctx, s, {
            action: 'end',
            message: 'audit.subscription.cancel',
            params: { on, yearlyMinor: yearlyEquivalent(s.rule, s.amountMinor) },
            changes: [{ entityId: scheduleId, path: 'cancelled_on', old: null, new: on }, ...(s.endedAt === null ? [{ entityId: scheduleId, path: 'ended_at', old: null, new: at }] : [])],
          });
        }
        return viewOf(ctx.tx, workspaceId, scheduleId);
      });
    },

    async keep(scheduleId, on = today()) {
      if (on !== null) assertDate(on, { field: 'on' });
      const workspaceId = await workspaceOf(scheduleId);
      await mutate(deps, workspaceId, 'subscriptions.keep', async (ctx) => {
        await markOf(ctx.tx, workspaceId, scheduleId);
        await writeKept(ctx, workspaceId, scheduleId, on);
      });
    },

    async resume(scheduleId) {
      const workspaceId = await workspaceOf(scheduleId);
      return mutate(deps, workspaceId, 'subscriptions.resume', async (ctx) => {
        const s = await requireSchedule(ctx.tx, scheduleId);
        const mark = await markOf(ctx.tx, workspaceId, scheduleId);
        if (s.endedAt !== null) {
          const since = mark.cancelled_on ?? localDay(s.endedAt);
          const skipped = await skipIdleDates(ctx, s, since, today());
          await ctx.tx.run('UPDATE schedules SET ended_at = NULL, updated_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), scheduleId]);
          ctx.touch('schedules');
          await writeMark(ctx, scheduleId, { cancelled_on: null });
          await record(ctx, s, {
            action: 'resume',
            message: 'audit.subscription.resume',
            params: { skipped: skipped.length },
            changes: [{ entityId: scheduleId, path: 'cancelled_on', old: mark.cancelled_on, new: null }, { entityId: scheduleId, path: 'ended_at', old: s.endedAt, new: null }, ...skipped],
          });
        }
        return viewOf(ctx.tx, workspaceId, scheduleId);
      });
    },
  };
}
