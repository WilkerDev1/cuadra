// El perfil sobre el libro (docs/PLAN-0.2.md §9.4; las reglas, en core/profile.ts): crear el espacio que sale de las
// respuestas, qué queda por poner y qué cambia al contestar otra vez.
//
// Las tareas no se guardan: se deducen de lo contestado y de lo que ya hay en el libro, así que se van solas al hacerlas.
// Solo se recuerda la que se dejó «para luego».
import { DomainError } from '../errors';
import { parseProfile, planFromProfile, PLAN_MODULES, profileChange, templateForPlan, type FixedSuggestion, type PlanModule, type Profile, type ProfileChange } from '../profile';
import type { SqlExecutor } from '../ports';
import { nextOccurrence } from '../schedule-rule';
import { labelKey, type TemplateFile } from '../../templates/schema';
import type { AccountType, Currency, FieldValues, Id, Minor, Mutation, Workspace } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import { insertOptionsTx } from './fields';
import { loadSchedules } from './schedule-store';
import { insertSchedule, loadUpcoming, toView, type ScheduleView } from './schedules';
import { WORKSPACE_SETTINGS_SPEC, writeSpaceSetupTx } from './settings';
import type { TemplatesService } from './templates';
import { loadWorkspaceContext, type WorkspaceContext } from './validation';

export type SetupTask =
  | { key: string; kind: 'opening'; accountId: Id; name: string; type: AccountType }
  | { key: string; kind: 'fixed'; fixed: FixedSuggestion; accountId: Id | null }
  | { key: string; kind: 'card'; accountId: Id }
  | { key: string; kind: 'subscriptions' | 'san' | 'lock' };

export interface ProfileChangeOptions {
  /** Los módulos puestos. Un espacio de plantilla lleva algunos sin haberlos guardado, y eso lo sabe quien tiene el registro. */
  modules?: readonly string[];
}

export interface ProfileService {
  /** Crea el espacio de un perfil: cuentas, categorías y marco, en una sola acción. */
  start(input: { profile: Profile; name: string; currency?: Currency; /** Las tarjetas de Inicio que esta versión tiene, en orden. */ homeCards?: string[] }): Promise<Mutation<Workspace>>;
  get(workspaceId: Id): Promise<Profile | null>;
  /** Lo que falta por poner, en el orden en que conviene. */
  tasks(workspaceId: Id): Promise<SetupTask[]>;
  /** «Luego». Con `done: false` vuelve a salir. */
  dismiss(workspaceId: Id, key: string, done?: boolean): Promise<void>;
  /** Pone el monto a un fijo sugerido: lo crea y quita la tarea. `day`: el del mes (o de la semana) si no es el habitual. */
  addFixed(workspaceId: Id, key: string, input: { amountMinor: Minor; accountId: Id; description: string; day?: number }): Promise<Mutation<ScheduleView>>;
  /** Lo que haría `change`, sin tocar nada. */
  preview(workspaceId: Id, next: Profile, opts?: ProfileChangeOptions): Promise<ProfileChange>;
  change(workspaceId: Id, next: Profile, opts?: ProfileChangeOptions): Promise<Mutation<ProfileChange>>;
}

/** Dos fijos con la misma categoría (luz y agua) no se distinguen por ella: esos se dan por hechos al ponerlos. */
const SHARED = new Set<FixedSuggestion['key']>(['power', 'water', 'internet', 'phone']);

type Stored = Pick<Record<string, unknown>, string>;
async function readSettings(tx: SqlExecutor, workspaceId: Id, keys: readonly string[]): Promise<Stored> {
  const rows = await tx.all<{ key: string; value: string }>('SELECT key, value FROM settings WHERE scope_id = ? AND key IN (SELECT value FROM json_each(?))', [workspaceId, JSON.stringify(keys)]);
  return Object.fromEntries(rows.map((r) => [r.key, JSON.parse(r.value) as unknown]));
}
const doneOf = (s: Stored): string[] => (WORKSPACE_SETTINGS_SPEC['setup.done'].valid(s['setup.done']) ? s['setup.done'] : []);

const categoryId = (ws: WorkspaceContext, key: string): Id | null =>
  [...ws.options.values()].find((o) => o.key === key && o.deactivated_at === null && ws.fields.get(o.field_id)?.role === 'category')?.id ?? null;

async function pendingTasks(tx: SqlExecutor, workspaceId: Id): Promise<SetupTask[]> {
  const settings = await readSettings(tx, workspaceId, ['profile', 'setup.done', 'modules']);
  const profile = parseProfile(settings['profile']);
  if (profile === null) return [];
  const plan = planFromProfile(profile);
  const done = new Set(doneOf(settings));
  // Lo que se apagó en Ajustes no se pide.
  const off = (id: string) => WORKSPACE_SETTINGS_SPEC.modules.valid(settings['modules']) && settings['modules'][id] === false;
  const ws = await loadWorkspaceContext(tx, workspaceId);
  const facts = await tx.get<{ used: string; cards: string; subs: number; sans: number; lock: string | null }>(
    `SELECT (SELECT json_group_array(DISTINCT account_id) FROM transactions WHERE workspace_id = :ws AND status = 'active') AS used,
       (SELECT json_group_array(c.account_id) FROM card_terms c JOIN accounts a ON a.id = c.account_id WHERE a.workspace_id = :ws AND c.closing_day IS NOT NULL) AS cards,
       EXISTS (SELECT 1 FROM subscriptions u JOIN schedules s ON s.id = u.schedule_id WHERE s.workspace_id = :ws) AS subs,
       EXISTS (SELECT 1 FROM sans WHERE workspace_id = :ws) AS sans,
       (SELECT value FROM settings WHERE scope_id = '' AND key = 'auth.enabled') AS lock`,
    { ws: workspaceId },
  );
  const used = new Set(JSON.parse(facts!.used) as Id[]);
  const withTerms = new Set(JSON.parse(facts!.cards) as Id[]);
  const accounts = [...ws.accounts.values()].filter((a) => a.archived_at === null && a.held_for === null).sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
  const schedules = await loadSchedules(tx, workspaceId, { includeEnded: true });
  // Lo que paga y cobra el día a día: el banco si lo hay, o la primera que no sea tarjeta.
  const main = accounts.find((a) => a.type === 'bank') ?? accounts.find((a) => a.type !== 'card') ?? null;
  const covered = (f: FixedSuggestion) => {
    const option = categoryId(ws, f.category);
    return !SHARED.has(f.key) && option !== null && schedules.some((s) => s.kind === f.kind && Object.values(s.values).some((v) => v.type === 'list' && v.optionId === option));
  };
  const card = accounts.find((a) => a.type === 'card' && !withTerms.has(a.id));
  const tasks: SetupTask[] = [
    ...accounts.filter((a) => !used.has(a.id)).map((a): SetupTask => ({ key: `opening:${a.id}`, kind: 'opening', accountId: a.id, name: a.name, type: a.type as AccountType })),
    ...plan.fixed.filter((f) => !covered(f)).map((fixed): SetupTask => ({ key: `fixed:${fixed.key}`, kind: 'fixed', fixed, accountId: main?.id ?? null })),
    ...plan.setup.flatMap((step): SetupTask[] => {
      if (step === 'card') return card === undefined ? [] : [{ key: 'card', kind: 'card', accountId: card.id }];
      if (step === 'subscriptions') return Number(facts!.subs) === 1 || off(step) ? [] : [{ key: step, kind: step }];
      if (step === 'san') return Number(facts!.sans) === 1 || off(step) ? [] : [{ key: step, kind: step }];
      return facts!.lock === 'true' ? [] : [{ key: step, kind: step }];
    }),
  ];
  return tasks.filter((t) => !done.has(t.key));
}

/** Qué cambia al contestar esto en este espacio, con lo que hace falta para escribirlo. */
async function weigh(tx: SqlExecutor, workspaceId: Id, next: Profile, on: readonly string[] | undefined) {
  const ws = await loadWorkspaceContext(tx, workspaceId);
  const settings = await readSettings(tx, workspaceId, ['profile', 'modules']);
  const prev = parseProfile(settings['profile']);
  const own = (WORKSPACE_SETTINGS_SPEC.modules.valid(settings['modules']) ? settings['modules'] : {}) as Record<string, boolean>;
  const field = [...ws.fields.values()].find((f) => f.role === 'category' && f.type === 'list' && f.deactivated_at === null);
  const options = [...ws.options.values()].filter((o) => o.field_id === field?.id);
  const used = new Set(
    (await tx.all<{ id: string }>(
      `SELECT DISTINCT value_option_id AS id FROM transaction_field_values WHERE field_id = :f AND value_option_id IS NOT NULL
       UNION SELECT value_option_id FROM schedule_field_values WHERE field_id = :f AND value_option_id IS NOT NULL
       UNION SELECT option_id FROM budget_lines WHERE workspace_id = :ws`,
      { f: field?.id ?? '', ws: workspaceId },
    )).map((r) => r.id),
  );
  const change = profileChange(prev, next, {
    modules: PLAN_MODULES.filter((m): m is PlanModule => (on === undefined ? own[m] === true : on.includes(m))),
    categories: options.flatMap((o) => (o.key === null || o.merged_into_id !== null ? [] : [{ key: o.key, used: used.has(o.id), active: o.deactivated_at === null }])),
  });
  return { ws, prev, own, field, options, change };
}

export function createProfileService(deps: CoreDeps, templates: TemplatesService): ProfileService {
  const templateOf = (profile: Profile): { file: TemplateFile; plan: ReturnType<typeof planFromProfile> } => {
    const plan = planFromProfile(profile);
    return { plan, file: templates.get(plan.templateId) };
  };
  const writeSetting = async (tx: SqlExecutor, workspaceId: Id, key: string, value: unknown, at: string): Promise<void> => {
    await tx.run(
      `INSERT INTO settings (scope_id, key, value, updated_at) VALUES (?, ?, ?, ?)
       ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
      [workspaceId, key, JSON.stringify(value), at],
    );
  };

  return {
    async start({ profile: raw, name, currency, homeCards }) {
      const profile = parseProfile(raw);
      if (profile === null) throw new DomainError('invalid_setting', { key: 'profile', reason: 'invalid_value' });
      const { plan, file } = templateOf(profile);
      const { navBar, ...trimmed } = templateForPlan(file, plan);
      return templates.apply(trimmed, {
        name,
        ...(currency === undefined ? {} : { currency }),
        setup: {
          // Cada módulo dicho, también los que no: la plantilla ya no decide por el perfil.
          modules: Object.fromEntries(PLAN_MODULES.map((m) => [m, plan.modules.includes(m)])),
          ...(navBar === undefined ? {} : { navBar }),
          ...(homeCards === undefined || homeCards.length === 0 ? {} : { homeCards }),
          profile,
          period: plan.period,
        },
      });
    },

    get: (workspaceId) => readTx(deps, async (tx) => parseProfile((await readSettings(tx, workspaceId, ['profile']))['profile'])),
    tasks: (workspaceId) => readTx(deps, (tx) => pendingTasks(tx, workspaceId)),

    async dismiss(workspaceId, key, done = true) {
      await mutate(deps, workspaceId, 'profile.dismiss', async (ctx) => {
        await loadWorkspaceContext(ctx.tx, workspaceId);
        const now = doneOf(await readSettings(ctx.tx, workspaceId, ['setup.done']));
        if (now.includes(key) === done) return;
        await writeSetting(ctx.tx, workspaceId, 'setup.done', done ? [...now, key] : now.filter((k) => k !== key), ctx.clock.now().toISOString());
        ctx.touch('settings');
      });
    },

    addFixed: (workspaceId, key, input) =>
      mutate(deps, workspaceId, 'profile.addFixed', async (ctx) => {
        const task = (await pendingTasks(ctx.tx, workspaceId)).find((t) => t.key === key);
        if (task?.kind !== 'fixed') throw new DomainError('not_found', { entity: 'task', key });
        const { fixed } = task;
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        const option = categoryId(ws, fixed.category);
        const values: FieldValues = option === null ? {} : { [ws.options.get(option)!.field_id]: { type: 'list', optionId: option } };
        const days = input.day === undefined ? fixed.days : [input.day];
        const today = ctx.clock.today();
        // La primera fecha de hoy en adelante: poner el alquiler el 15 no debe el del día 1.
        const first = nextOccurrence({ freq: fixed.freq, every: 1, days, weekend: 'keep', startDate: today, endDate: null, maxTimes: null }, today, 'dueDate');
        const { schedule, changes } = await insertSchedule(ctx, ws, {
          workspaceId, kind: fixed.kind, accountId: input.accountId, amountMinor: input.amountMinor, amountIsEstimate: fixed.estimate, description: input.description, values,
          rule: { freq: fixed.freq, days, startDate: first?.dueDate ?? today },
        });
        const at = ctx.clock.now().toISOString();
        await writeSetting(ctx.tx, workspaceId, 'setup.done', [...doneOf(await readSettings(ctx.tx, workspaceId, ['setup.done'])), key], at);
        ctx.touch('settings');
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'create', entityType: 'schedule', entityId: schedule.id, accountId: schedule.accountId, batchId: null, message: 'audit.schedule.create',
          params: { description: schedule.description, kind: schedule.kind, amountMinor: schedule.amountMinor }, changes,
        });
        const st = await loadUpcoming(ctx.tx, workspaceId, today, { includeEnded: true });
        return toView(st, st.schedules.find((s) => s.id === schedule.id)!);
      }),

    preview: (workspaceId, raw, opts) =>
      readTx(deps, async (tx) => {
        const next = parseProfile(raw);
        if (next === null) throw new DomainError('invalid_setting', { key: 'profile', reason: 'invalid_value' });
        return (await weigh(tx, workspaceId, next, opts?.modules)).change;
      }),

    async change(workspaceId, raw, opts) {
      const next = parseProfile(raw);
      if (next === null) throw new DomainError('invalid_setting', { key: 'profile', reason: 'invalid_value' });
      const { plan, file } = templateOf(next);
      return mutate(deps, workspaceId, 'profile.change', async (ctx) => {
        const { ws, prev, own, field, options, change } = await weigh(ctx.tx, workspaceId, next, opts?.modules);
        const moved = change.turnOn.length + change.turnOff.length + change.add.length + change.show.length + change.hide.length > 0;
        if (!moved && JSON.stringify(prev) === JSON.stringify(next)) return change;

        const at = ctx.clock.now().toISOString();
        await writeSpaceSetupTx(ctx, workspaceId, {
          modules: { ...own, ...Object.fromEntries([...change.turnOn.map((m) => [m, true]), ...change.turnOff.map((m) => [m, false])]) },
          profile: next,
          period: plan.period,
        });
        const active = new Set(options.filter((o) => o.deactivated_at === null).map((o) => labelKey(o.label)));
        const defs = new Map((file.fields.find((f) => f.role === 'category')?.options ?? []).map((o) => [o.key, o]));
        // Si ya hay una con ese nombre, hecha a mano, sirve la suya.
        const add = change.add.flatMap((k) => defs.get(k) ?? []).filter((o) => !active.has(labelKey(o.label)));
        const created = field === undefined || add.length === 0 ? [] : await insertOptionsTx(ctx, field.id, add);
        const flip = async (keys: readonly string[], value: string | null) => {
          for (const o of options.filter((x) => x.key !== null && keys.includes(x.key))) await ctx.tx.run('UPDATE field_options SET deactivated_at = ?, updated_at = ? WHERE id = ?', [value, at, o.id]);
        };
        const show = change.show.filter((k) => !active.has(labelKey(options.find((o) => o.key === k)!.label)));
        await flip(show, null);
        await flip(change.hide, at);
        if (add.length + change.show.length + change.hide.length > 0) ctx.touch('field_options');
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'config', entityType: 'workspace', entityId: workspaceId, accountId: null, batchId: null, message: 'audit.profile.change',
          params: { name: ws.workspace.name },
          changes: [
            { entityId: workspaceId, path: 'profile', old: prev, new: next },
            ...change.turnOn.map((m) => ({ entityId: workspaceId, path: `module:${m}`, old: false, new: true })),
            ...change.turnOff.map((m) => ({ entityId: workspaceId, path: `module:${m}`, old: true, new: false })),
            ...created.map((o) => ({ entityId: o.id, path: '*', new: { fieldId: o.field_id, label: o.label, color: o.color, appliesTo: o.applies_to } })),
            ...show.map((k) => options.find((o) => o.key === k)!).map((o) => ({ entityId: o.id, path: 'deactivated_at', old: o.deactivated_at, new: null })),
            ...change.hide.map((k) => ({ entityId: options.find((o) => o.key === k)!.id, path: 'deactivated_at', old: null, new: at })),
          ],
        });
        return change;
      });
    },
  };
}
