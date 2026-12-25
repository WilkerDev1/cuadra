// Apartados (docs/ARCHITECTURE.md 3.13): dinero separado dentro de una cuenta para algo, sin moverlo. No es un
// movimiento: no toca el saldo, ni el arqueo, ni los informes; solo baja el disponible (services/balances.ts).
//
// - Lo apartado es la suma de sus líneas, que solo crecen: sacar es una línea negativa, nada se reescribe.
// - No se aparta más de lo disponible hoy ni se saca más de lo que había en esa fecha.
// - Si después el saldo baja de lo apartado, se avisa (`reserved_over_balance`) y no se impide: el gasto ya pasó.
// - Cerrar devuelve el dinero al disponible y conserva lo que se había juntado; reabrir lo vuelve a apartar.
import { addMonths, monthKey, shiftMonth } from '../dates';
import { DomainError } from '../errors';
import { goalReached } from '../facts';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type GoalMoveRecord, type GoalRecord } from '../sql/rows';
import type { Goal, GoalMove, Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { cleanName, requireAccount } from './accounts';
import type { AuditRecordInput } from './audit';
import { accountMoney, spaceMoney } from './balances';
import { assertMaxLength, isStorableDate, MAX_LABEL_LENGTH, MAX_NOTES_LENGTH } from './validation';
import { requireWorkspace } from './workspaces';

/** closed: cerrado. completed: llegó al objetivo. overdue: pasó la fecha sin llegar. open: en marcha. */
export type GoalState = 'open' | 'completed' | 'overdue' | 'closed';

export interface GoalPlan {
  state: GoalState;
  /** Lo que falta para el objetivo; 0 si ya se llegó. null sin objetivo. */
  remainingMinor: Minor | null;
  /** 0 a 100, hacia abajo: 100 solo al llegar. null sin objetivo. */
  percent: number | null;
  /** Meses que quedan contando este; 0 si la fecha ya pasó. null sin objetivo o sin fecha. */
  monthsLeft: number | null;
  /** Cuánto al mes para llegar. No cambia al meter dinero dentro del mismo mes. */
  monthlyMinor: Minor | null;
  /** Lo que falta por meter este mes para cumplir esa cuota. */
  dueThisMonthMinor: Minor | null;
}

export interface GoalView extends Goal, GoalPlan {
  /** Lo metido menos lo sacado este mes. */
  thisMonthMinor: Minor;
  /** Lo mismo de cada mes en que se movió algo, del más viejo al más nuevo. */
  months: GoalMonth[];
  /** Lo que se viene metiendo al mes (`goalPace`). */
  paceMinor: Minor | null;
  /** El mes en que se llega a ese paso: `2027-03`. null sin objetivo, sin paso o ya completo. */
  arrivesIn: string | null;
  createdAt: string;
}
export interface GoalMonth {
  month: string;
  minor: Minor;
}
export interface GoalDetail extends GoalView {
  /** De lo más nuevo a lo más viejo. */
  moves: GoalMove[];
}

export interface GoalMoveInput {
  amountMinor: Minor;
  /** Por defecto hoy. Nunca futura: apartar es algo que ya se hizo. */
  date?: IsoDate;
  note?: string;
}
export interface GoalProposal {
  goalId: Id;
  name: string;
  amountMinor: Minor;
}

/** Los apartados de un vistazo. */
export interface GoalsOverview {
  /** Lo apartado en las cuentas del espacio: la cifra de Inicio y de Cuentas. */
  savedMinor: Minor;
  /** Lo que queda sin apartar en ellas. */
  availableMinor: Minor;
  open: GoalView[];
  closed: GoalView[];
}

export interface GoalsService {
  overview(workspaceId: Id): Promise<GoalsOverview>;
  /** Abiertos en su orden y, si se piden, los cerrados detrás. */
  list(workspaceId: Id, opts?: { includeClosed?: boolean; accountId?: Id }): Promise<GoalView[]>;
  get(id: Id): Promise<GoalDetail>;
  create(input: {
    workspaceId: Id;
    accountId: Id;
    name: string;
    color?: string | null;
    targetMinor?: Minor | null;
    targetDate?: IsoDate | null;
    /** Lo que se mete de entrada, en el mismo guardado. */
    initialMinor?: Minor;
  }): Promise<Mutation<GoalView>>;
  /** Cambiar la cuenta lleva consigo lo apartado: en la nueva tiene que haber disponible. */
  update(id: Id, patch: Partial<Pick<Goal, 'name' | 'color' | 'targetMinor' | 'targetDate' | 'accountId'>>): Promise<Mutation<GoalView>>;
  reorder(workspaceId: Id, ids: Id[]): Promise<void>;
  /** Mete dinero. `goal_exceeds_balance` con `availableMinor` si no hay tanto. */
  put(id: Id, input: GoalMoveInput): Promise<Mutation<GoalView>>;
  /** Saca dinero. `goal_exceeds_balance` con `reason: 'saved'` si no hay tanto dentro. */
  take(id: Id, input: GoalMoveInput): Promise<Mutation<GoalView>>;
  /** Mete en varios a la vez: todo o nada, con una sola acción. */
  putMany(workspaceId: Id, items: ReadonlyArray<{ goalId: Id; amountMinor: Minor }>): Promise<Mutation<GoalView[]>>;
  /** Tras una entrada: cuánto apartar en cada uno para cumplir la cuota del mes. No guarda nada. */
  propose(workspaceId: Id, input: { accountId: Id; amountMinor: Minor }): Promise<GoalProposal[]>;
  close(id: Id): Promise<Mutation<GoalView>>;
  reopen(id: Id): Promise<Mutation<GoalView>>;
}

// ── Cuánto falta y cuánto al mes ─────────────────────────────────────────────────────

const monthNumber = (date: IsoDate): number => Number(date.slice(0, 4)) * 12 + Number(date.slice(5, 7));

/**
 * Cuota = lo que faltaba al empezar el mes ÷ los meses que quedan, contando este, hacia arriba. Al partir de cómo
 * empezó el mes, meter dinero no la mueve: baja lo que falta de este mes, que es lo que la gente espera ver.
 */
export function goalPlan(g: {
  targetMinor: Minor | null;
  targetDate: IsoDate | null;
  savedMinor: Minor;
  thisMonthMinor: Minor;
  closed: boolean;
  today: IsoDate;
}): GoalPlan {
  const { targetMinor: target, savedMinor: saved } = g;
  const remainingMinor = target === null ? null : Math.max(0, target - saved);
  const reached = remainingMinor === 0;
  const percent = target === null ? null : reached ? 100 : Math.min(99, Math.max(0, Math.floor((saved / target) * 100)));
  const overdue = !reached && g.targetDate !== null && g.targetDate < g.today;
  const state: GoalState = g.closed ? 'closed' : reached ? 'completed' : overdue && target !== null ? 'overdue' : 'open';
  const base = { state, remainingMinor, percent };
  if (target === null || g.targetDate === null || g.closed) return { ...base, monthsLeft: null, monthlyMinor: null, dueThisMonthMinor: null };
  const monthsLeft = overdue ? 0 : Math.max(0, monthNumber(g.targetDate) - monthNumber(g.today) + 1);
  if (reached) return { ...base, monthsLeft, monthlyMinor: 0, dueThisMonthMinor: 0 };
  const atStart = Math.max(0, target - (saved - g.thisMonthMinor));
  const monthlyMinor = Math.ceil(atStart / Math.max(1, monthsLeft));
  return { ...base, monthsLeft, monthlyMinor, dueThisMonthMinor: Math.min(remainingMinor!, Math.max(0, monthlyMinor - g.thisMonthMinor)) };
}

// ── A este paso ──────────────────────────────────────────────────────────────────────

/** Meses que mira el paso: lo de hace un año ya no dice cómo se guarda ahora. */
const PACE_MONTHS = 6;
/** Más lejos que esto no es una fecha con la que se pueda contar. */
const MAX_ARRIVAL_MONTHS = 600;
const monthsBetween = (from: string, to: string): number => monthNumber(`${to}-01`) - monthNumber(`${from}-01`);

/**
 * Lo que se mete al mes: lo neto de los últimos seis meses entre los que han pasado desde la primera vez. Un mes sin
 * meter nada cuenta; el de hoy, solo cuando ya se movió algo en él. null si no se mete nada o se saca más.
 */
export function goalPace(months: readonly GoalMonth[], month: string): Minor | null {
  const from = shiftMonth(month, 1 - PACE_MONTHS);
  const first = months.find((m) => m.month <= month)?.month;
  if (first === undefined) return null;
  const seen = months.filter((m) => m.month >= from && m.month <= month);
  const start = first > from ? first : from;
  const count = monthsBetween(start, month) + (seen.at(-1)?.month === month ? 1 : 0);
  const pace = Math.floor(seen.reduce((sum, m) => Money.add(sum, m.minor), 0) / Math.max(1, count));
  return pace > 0 ? pace : null;
}

/**
 * En qué mes se llega metiendo `monthlyMinor` cada mes. Este cuenta por lo que falta hasta esa cantidad: subir el paso a
 * mitad de mes ya sirve de algo.
 */
export function arrivalMonth(g: { remainingMinor: Minor; monthlyMinor: Minor; thisMonthMinor: Minor; month: string }): string | null {
  if (g.remainingMinor <= 0 || g.monthlyMinor <= 0) return null;
  const now = Math.max(0, g.monthlyMinor - Math.max(0, g.thisMonthMinor));
  const after = Math.ceil(Math.max(0, g.remainingMinor - now) / g.monthlyMinor);
  return after > MAX_ARRIVAL_MONTHS ? null : shiftMonth(g.month, after);
}

/** Lo menos que hay que meter al mes para llegar en `by` o antes. */
export function paceToArrive(g: { remainingMinor: Minor; thisMonthMinor: Minor; month: string; by: string }): Minor {
  const after = Math.max(0, monthsBetween(g.month, g.by));
  const put = Math.max(0, g.thisMonthMinor);
  // Si toca menos de lo que ya se metió este mes, este no pone nada más.
  const alone = after === 0 ? Infinity : Math.ceil(g.remainingMinor / after);
  return Math.min(alone <= put ? alone : Infinity, Math.ceil((g.remainingMinor + put) / (after + 1)));
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

type GoalRow = GoalRecord & { saved: number; this_month: number };

export async function loadGoals(tx: SqlExecutor, where: { ids: readonly Id[] } | { workspaceId: Id; includeClosed: boolean; accountId?: Id }, today: IsoDate): Promise<GoalView[]> {
  const month = `${monthKey(today)}-01`;
  const conds: string[] = [];
  const params: Array<string> = [month, addMonths(month, 1)];
  if ('ids' in where) {
    conds.push('g.id IN (SELECT value FROM json_each(?))');
    params.push(JSON.stringify(where.ids));
  } else {
    conds.push('g.workspace_id = ?');
    params.push(where.workspaceId);
    if (!where.includeClosed) conds.push('g.closed_at IS NULL');
    if (where.accountId !== undefined) {
      conds.push('g.account_id = ?');
      params.push(where.accountId);
    }
  }
  const rows = await tx.all<GoalRow>(
    `SELECT ${selectColumns('goals', 'g')}, COALESCE(SUM(m.amount_minor), 0) AS saved,
       COALESCE(SUM(CASE WHEN m.date >= ? AND m.date < ? THEN m.amount_minor END), 0) AS this_month
     FROM goals g LEFT JOIN goal_moves m ON m.goal_id = g.id
     WHERE ${conds.join(' AND ')} GROUP BY g.id
     ORDER BY g.closed_at IS NOT NULL, g.sort_order, g.created_at, g.id`,
    params,
  );
  const byGoal = new Map<Id, GoalMonth[]>(rows.map((r) => [r.id, []]));
  for (const m of await tx.all<{ goal_id: string; month: string; minor: number }>(
    `SELECT goal_id, substr(date, 1, 7) AS month, SUM(amount_minor) AS minor FROM goal_moves
     WHERE goal_id IN (SELECT value FROM json_each(?)) GROUP BY 1, 2 HAVING SUM(amount_minor) <> 0 ORDER BY 1, 2`,
    [JSON.stringify(rows.map((r) => r.id))],
  )) byGoal.get(m.goal_id)!.push({ month: m.month, minor: Number(m.minor) });
  const now = monthKey(today);
  return rows.map((r) => {
    const savedMinor = Number(r.saved);
    const thisMonthMinor = Number(r.this_month);
    const targetMinor = r.target_minor === null ? null : Number(r.target_minor);
    const plan = goalPlan({ targetMinor, targetDate: r.target_date, savedMinor, thisMonthMinor, closed: r.closed_at !== null, today });
    const months = byGoal.get(r.id)!;
    const paceMinor = goalPace(months, now);
    return {
      id: r.id,
      workspaceId: r.workspace_id,
      accountId: r.account_id,
      name: r.name,
      color: r.color,
      targetMinor,
      targetDate: r.target_date,
      sortOrder: Number(r.sort_order),
      closedAt: r.closed_at,
      savedMinor,
      thisMonthMinor,
      createdAt: r.created_at,
      ...plan,
      months,
      paceMinor,
      arrivesIn: plan.state === 'closed' || paceMinor === null ? null : arrivalMonth({ remainingMinor: plan.remainingMinor ?? 0, monthlyMinor: paceMinor, thisMonthMinor, month: now }),
    };
  });
}

export async function requireGoal(tx: SqlExecutor, id: Id, today: IsoDate): Promise<GoalView> {
  const [goal] = await loadGoals(tx, { ids: [id] }, today);
  if (goal === undefined) throw new DomainError('not_found', { entity: 'goal', id });
  return goal;
}

/** Disponible de una cuenta con el dinero que hay hoy: lo fechado para después aún no se puede apartar. */
export async function availableToday(tx: SqlExecutor, accountId: Id, today: IsoDate): Promise<Minor> {
  const money = (await accountMoney(tx, [accountId], today)).get(accountId);
  if (money === undefined) throw new DomainError('not_found', { entity: 'account', id: accountId });
  const available = money.availableMinor;
  if (available === null) throw new DomainError('goal_exceeds_balance', { reason: 'card', accountId });
  return available;
}

// ── Validación ───────────────────────────────────────────────────────────────────────

function assertPositive(amountMinor: unknown): asserts amountMinor is Minor {
  if (!Money.isValidAmount(amountMinor) || amountMinor === 0) throw new DomainError('invalid_amount', { amount: amountMinor });
}
function assertTarget(targetMinor: unknown, targetDate: unknown): void {
  if (targetMinor !== null) assertPositive(targetMinor);
  if (targetDate !== null && !isStorableDate(targetDate as string)) throw new DomainError('invalid_date', { field: 'targetDate', date: targetDate });
}
function cleanGoalName(name: unknown): string {
  const text = cleanName(name, 'name');
  assertMaxLength(text, MAX_LABEL_LENGTH, 'label');
  return text;
}

async function assertNameFree(tx: SqlExecutor, workspaceId: Id, name: string, exceptId: Id | null): Promise<void> {
  const rows = await tx.all<{ id: string; name: string }>('SELECT id, name FROM goals WHERE workspace_id = ? AND closed_at IS NULL', [workspaceId]);
  const wanted = name.toLocaleLowerCase('es');
  const clash = rows.find((r) => r.id !== exceptId && r.name.toLocaleLowerCase('es') === wanted);
  if (clash) throw new DomainError('duplicate_label', { entity: 'goal', name, existingId: clash.id });
}

/** La cuenta donde se aparta: activa, del mismo espacio y que no sea una tarjeta. */
export async function assertHolder(tx: SqlExecutor, workspaceId: Id, accountId: Id): Promise<void> {
  const account = await requireAccount(tx, accountId);
  if (account.workspace_id !== workspaceId) throw new DomainError('workspace_mismatch', { accountId });
  if (account.archived_at !== null) throw new DomainError('account_archived', { accountId });
  if (account.type === 'card') throw new DomainError('goal_exceeds_balance', { reason: 'card', accountId });
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

/** Escribe una línea ya validada. `amountMinor` con signo. */
export async function insertGoalMove(ctx: UowCtx, goalId: Id, move: { amountMinor: Minor; date: IsoDate; note: string }): Promise<AuditRecordInput['changes'][number]> {
  const record: GoalMoveRecord = {
    id: ctx.ids.next(),
    goal_id: goalId,
    amount_minor: move.amountMinor,
    date: move.date,
    note: move.note,
    created_at: ctx.clock.now().toISOString(),
  };
  await ctx.tx.run(insertSql('goal_moves'), recordValues('goal_moves', record));
  ctx.touch('goal_moves');
  return { entityId: goalId, path: `entry:${record.id}`, new: { amountMinor: move.amountMinor, date: move.date, note: move.note } };
}

/** No se saca lo que no había: ni hoy ni, si la fecha es anterior, en ningún día desde entonces. */
export async function assertSaved(tx: SqlExecutor, goal: GoalView, amountMinor: Minor, date: IsoDate): Promise<void> {
  const days = await tx.all<{ date: string; saved: number }>(
    'SELECT date, SUM(SUM(amount_minor)) OVER (ORDER BY date) AS saved FROM goal_moves WHERE goal_id = ? GROUP BY date ORDER BY date',
    [goal.id],
  );
  const before = days.filter((d) => d.date <= date).at(-1);
  const least = Math.min(Number(before?.saved ?? 0), ...days.filter((d) => d.date > date).map((d) => Number(d.saved)));
  if (amountMinor > least) throw new DomainError('goal_exceeds_balance', { reason: 'saved', goalId: goal.id, savedMinor: least });
}

export function createGoalsService(deps: CoreDeps): GoalsService {
  const workspaceOf = async (id: Id): Promise<Id> => {
    const r = await deps.driver.get<{ workspace_id: string }>('SELECT workspace_id FROM goals WHERE id = ?', [id]);
    if (r === undefined) throw new DomainError('not_found', { entity: 'goal', id });
    return r.workspace_id;
  };

  const record = (ctx: UowCtx, goal: Pick<Goal, 'id' | 'workspaceId' | 'accountId'>, entry: Pick<AuditRecordInput, 'action' | 'message' | 'params' | 'changes'>) =>
    ctx.audit.record(ctx.tx, { workspaceId: goal.workspaceId, entityType: 'goal', entityId: goal.id, accountId: goal.accountId, batchId: null, ...entry });

  async function requireOpen(ctx: UowCtx, id: Id): Promise<GoalView> {
    const goal = await requireGoal(ctx.tx, id, ctx.clock.today());
    if (goal.closedAt !== null) throw new DomainError('goal_closed', { goalId: id });
    return goal;
  }

  async function assertWritable(ctx: UowCtx, workspaceId: Id): Promise<void> {
    const ws = await requireWorkspace(ctx.tx, workspaceId);
    if (ws.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
  }

  async function assertRoom(ctx: UowCtx, accountId: Id, amountMinor: Minor): Promise<void> {
    const availableMinor = await availableToday(ctx.tx, accountId, ctx.clock.today());
    if (amountMinor > availableMinor) throw new DomainError('goal_exceeds_balance', { accountId, availableMinor });
  }

  /** Mete (+) o saca (−) y deja su acción. */
  async function move(id: Id, sign: 1 | -1, input: GoalMoveInput): Promise<Mutation<GoalView>> {
    const workspaceId = await workspaceOf(id);
    return mutate(deps, workspaceId, sign === 1 ? 'goals.put' : 'goals.take', async (ctx) => {
      const goal = await requireOpen(ctx, id);
      await assertWritable(ctx, workspaceId);
      assertPositive(input.amountMinor);
      const today = ctx.clock.today();
      const date = input.date ?? today;
      if (!isStorableDate(date)) throw new DomainError('invalid_date', { date });
      if (date > today) throw new DomainError('invalid_date', { date, reason: 'future' });
      const note = (input.note ?? '').trim();
      assertMaxLength(note, MAX_NOTES_LENGTH, 'notes');
      assertOpenDates(await closedThrough(ctx.tx, workspaceId), [date], { goalId: id });
      if (sign === 1) {
        await assertHolder(ctx.tx, workspaceId, goal.accountId);
        await assertRoom(ctx, goal.accountId, input.amountMinor);
      } else await assertSaved(ctx.tx, goal, input.amountMinor, date);
      const change = await insertGoalMove(ctx, id, { amountMinor: sign * input.amountMinor, date, note });
      const after = await requireGoal(ctx.tx, id, today);
      await record(ctx, goal, {
        action: 'reserve',
        message: sign === 1 ? 'audit.goal.put' : 'audit.goal.take',
        params: { name: goal.name, amountMinor: input.amountMinor, savedMinor: after.savedMinor, targetMinor: goal.targetMinor, date, note },
        changes: [change],
      });
      ctx.fact(goalReached(goal, goal.savedMinor, after.savedMinor));
      return after;
    });
  }

  return {
    overview: (workspaceId) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        const today = deps.clock.today();
        const goals = await loadGoals(tx, { workspaceId, includeClosed: true }, today);
        const { reservedMinor, availableMinor } = await spaceMoney(tx, workspaceId, today);
        return { savedMinor: reservedMinor, availableMinor, open: goals.filter((g) => g.closedAt === null), closed: goals.filter((g) => g.closedAt !== null) };
      }),

    list: (workspaceId, opts = {}) =>
      readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        return loadGoals(tx, { workspaceId, includeClosed: opts.includeClosed ?? false, ...(opts.accountId === undefined ? {} : { accountId: opts.accountId }) }, deps.clock.today());
      }),

    get: (id) =>
      readTx(deps, async (tx) => {
        const goal = await requireGoal(tx, id, deps.clock.today());
        const moves = await tx.all<GoalMoveRecord>(`SELECT ${selectColumns('goal_moves')} FROM goal_moves WHERE goal_id = ? ORDER BY date DESC, created_at DESC, id DESC`, [id]);
        return {
          ...goal,
          moves: moves.map((m) => ({ id: m.id, goalId: m.goal_id, amountMinor: Number(m.amount_minor), date: m.date, note: m.note, createdAt: m.created_at })),
        };
      }),

    create: (input) =>
      mutate(deps, input.workspaceId, 'goals.create', async (ctx) => {
        await assertWritable(ctx, input.workspaceId);
        const name = cleanGoalName(input.name);
        const targetMinor = input.targetMinor ?? null;
        const targetDate = input.targetDate ?? null;
        assertTarget(targetMinor, targetDate);
        await assertHolder(ctx.tx, input.workspaceId, input.accountId);
        await assertNameFree(ctx.tx, input.workspaceId, name, null);
        const initial = input.initialMinor ?? 0;
        if (initial !== 0) {
          assertPositive(initial);
          assertOpenDates(await closedThrough(ctx.tx, input.workspaceId), [ctx.clock.today()]);
          await assertRoom(ctx, input.accountId, initial);
        }
        const last = await ctx.tx.get<{ m: number | null }>('SELECT MAX(sort_order) AS m FROM goals WHERE workspace_id = ?', [input.workspaceId]);
        const now = ctx.clock.now().toISOString();
        const goal: GoalRecord = {
          id: ctx.ids.next(),
          workspace_id: input.workspaceId,
          account_id: input.accountId,
          name,
          color: input.color ?? null,
          target_minor: targetMinor,
          target_date: targetDate,
          sort_order: Number(last?.m ?? -1) + 1,
          closed_at: null,
          created_at: now,
          updated_at: now,
        };
        await ctx.tx.run(insertSql('goals'), recordValues('goals', goal));
        ctx.touch('goals');
        const changes: AuditRecordInput['changes'] = [
          { entityId: goal.id, path: '*', new: { name, accountId: input.accountId, targetMinor, targetDate, color: goal.color } },
        ];
        if (initial !== 0) changes.push(await insertGoalMove(ctx, goal.id, { amountMinor: initial, date: ctx.clock.today(), note: '' }));
        await record(ctx, { id: goal.id, workspaceId: input.workspaceId, accountId: input.accountId }, {
          action: 'create',
          message: 'audit.goal.create',
          params: { name, ...(initial === 0 ? {} : { amountMinor: initial }) },
          changes,
        });
        return requireGoal(ctx.tx, goal.id, ctx.clock.today());
      }),

    async update(id, patch) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'goals.update', async (ctx) => {
        const goal = await requireOpen(ctx, id);
        await assertWritable(ctx, workspaceId);
        const next = {
          name: patch.name === undefined ? goal.name : cleanGoalName(patch.name),
          color: patch.color === undefined ? goal.color : patch.color,
          targetMinor: patch.targetMinor === undefined ? goal.targetMinor : patch.targetMinor,
          targetDate: patch.targetDate === undefined ? goal.targetDate : patch.targetDate,
          accountId: patch.accountId ?? goal.accountId,
        };
        assertTarget(next.targetMinor, next.targetDate);
        const paths = { name: 'name', color: 'color', targetMinor: 'target_minor', targetDate: 'target_date', accountId: 'account_id' } as const;
        const changes = (Object.keys(paths) as Array<keyof typeof paths>)
          .filter((k) => next[k] !== goal[k])
          .map((k) => ({ entityId: id, path: paths[k], old: goal[k], new: next[k] }));
        if (changes.length === 0) return goal;
        if (next.name !== goal.name) await assertNameFree(ctx.tx, workspaceId, next.name, id);
        if (next.accountId !== goal.accountId) {
          await assertHolder(ctx.tx, workspaceId, next.accountId);
          await assertRoom(ctx, next.accountId, goal.savedMinor);
        }
        await ctx.tx.run('UPDATE goals SET name = ?, color = ?, target_minor = ?, target_date = ?, account_id = ?, updated_at = ? WHERE id = ?', [
          next.name, next.color, next.targetMinor, next.targetDate, next.accountId, ctx.clock.now().toISOString(), id,
        ]);
        ctx.touch('goals');
        await record(ctx, { ...goal, accountId: next.accountId }, { action: 'edit', message: 'audit.goal.edit', params: { name: next.name }, changes });
        return requireGoal(ctx.tx, id, ctx.clock.today());
      });
    },

    async reorder(workspaceId, ids) {
      await mutate(deps, workspaceId, 'goals.reorder', async (ctx) => {
        await requireWorkspace(ctx.tx, workspaceId);
        const known = new Set((await ctx.tx.all<{ id: string }>('SELECT id FROM goals WHERE workspace_id = ?', [workspaceId])).map((r) => r.id));
        const unknown = ids.find((id) => !known.has(id));
        if (unknown !== undefined) throw new DomainError('not_found', { entity: 'goal', id: unknown });
        if (new Set(ids).size !== ids.length) throw new RangeError('ids repetidos al ordenar apartados');
        await ctx.tx.runMany('UPDATE goals SET sort_order = ? WHERE id = ? AND sort_order <> ?', ids.map((id, i) => [i, id, i]));
        ctx.touch('goals');
      });
    },

    put: (id, input) => move(id, 1, input),
    take: (id, input) => move(id, -1, input),

    async putMany(workspaceId, items) {
      return mutate(deps, workspaceId, 'goals.putMany', async (ctx) => {
        await assertWritable(ctx, workspaceId);
        const today = ctx.clock.today();
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), items.length > 0 ? [today] : []);
        const changes: AuditRecordInput['changes'] = [];
        const before = new Map<Id, Minor>();
        let sumMinor = 0;
        for (const { goalId, amountMinor } of items) {
          const goal = await requireOpen(ctx, goalId);
          if (!before.has(goalId)) before.set(goalId, goal.savedMinor);
          if (goal.workspaceId !== workspaceId) throw new DomainError('workspace_mismatch', { goalId });
          assertPositive(amountMinor);
          await assertHolder(ctx.tx, workspaceId, goal.accountId);
          await assertRoom(ctx, goal.accountId, amountMinor);
          changes.push(await insertGoalMove(ctx, goalId, { amountMinor, date: today, note: '' }));
          sumMinor = Money.add(sumMinor, amountMinor);
        }
        const ids = [...new Set(items.map((i) => i.goalId))];
        const after = new Map((await loadGoals(ctx.tx, { ids }, today)).map((g) => [g.id, g]));
        for (const g of after.values()) ctx.fact(goalReached(g, before.get(g.id)!, g.savedMinor));
        if (items.length > 0) {
          await ctx.audit.record(ctx.tx, {
            workspaceId, action: 'reserve', entityType: 'goal', entityId: ids.length === 1 ? ids[0]! : null, accountId: null, batchId: null,
            message: 'audit.goal.put_many', params: { count: ids.length, amountMinor: sumMinor }, changes,
          });
        }
        return ids.map((id) => after.get(id)!);
      });
    },

    propose: (workspaceId, { accountId, amountMinor }) =>
      readTx(deps, async (tx) => {
        const today = deps.clock.today();
        const goals = (await loadGoals(tx, { workspaceId, includeClosed: false, accountId }, today)).filter((g) => (g.dueThisMonthMinor ?? 0) > 0);
        if (goals.length === 0) return [];
        let left = Math.min(amountMinor, await availableToday(tx, accountId, today));
        goals.sort((a, b) => (a.targetDate! < b.targetDate! ? -1 : a.targetDate! > b.targetDate! ? 1 : a.sortOrder - b.sortOrder));
        const out: GoalProposal[] = [];
        for (const g of goals) {
          const amount = Math.min(left, g.dueThisMonthMinor!);
          if (amount <= 0) break;
          out.push({ goalId: g.id, name: g.name, amountMinor: amount });
          left -= amount;
        }
        return out;
      }),

    async close(id) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'goals.close', async (ctx) => {
        const goal = await requireOpen(ctx, id);
        const now = ctx.clock.now().toISOString();
        await ctx.tx.run('UPDATE goals SET closed_at = ?, updated_at = ? WHERE id = ?', [now, now, id]);
        ctx.touch('goals');
        await record(ctx, goal, {
          action: 'end',
          message: 'audit.goal.close',
          params: { name: goal.name, amountMinor: goal.savedMinor, targetMinor: goal.targetMinor },
          changes: [{ entityId: id, path: 'closed_at', old: null, new: now }],
        });
        return requireGoal(ctx.tx, id, ctx.clock.today());
      });
    },

    async reopen(id) {
      const workspaceId = await workspaceOf(id);
      return mutate(deps, workspaceId, 'goals.reopen', async (ctx) => {
        const today = ctx.clock.today();
        const goal = await requireGoal(ctx.tx, id, today);
        if (goal.closedAt === null) return goal;
        await assertWritable(ctx, workspaceId);
        await assertHolder(ctx.tx, workspaceId, goal.accountId);
        await assertNameFree(ctx.tx, workspaceId, goal.name, id);
        await ctx.tx.run('UPDATE goals SET closed_at = NULL, updated_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), id]);
        ctx.touch('goals');
        // Mientras estuvo cerrado ese dinero se pudo gastar: se reabre igual y se dice.
        const availableMinor = await availableToday(ctx.tx, goal.accountId, today);
        if (availableMinor < 0) ctx.warn({ code: 'reserved_over_balance', accountId: goal.accountId, availableMinor });
        await record(ctx, goal, {
          action: 'resume',
          message: 'audit.goal.reopen',
          params: { name: goal.name, amountMinor: goal.savedMinor, targetMinor: goal.targetMinor },
          changes: [{ entityId: id, path: 'closed_at', old: goal.closedAt, new: null }],
        });
        return requireGoal(ctx.tx, id, today);
      });
    },
  };
}
