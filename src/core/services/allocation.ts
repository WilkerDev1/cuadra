// Repartir lo que llegó (plan R4): lo que hay para gastar, menos lo que sale antes de volver a cobrar, menos lo que se
// aparta y lo que se pasa a ahorros. La cuenta es la de «Hasta que cobres» (core/payday.ts); aquí se propone, se guarda en
// UNA acción y se deshace entera.
//
// - Apartar no mueve dinero (goals.ts); pasar a ahorros es una transferencia de verdad.
// - Propone lo de la vez pasada; en un apartado nuevo con fecha, lo que toca este mes; si no hay de dónde sacarlo, cero.
// - Solo se ofrece por un ingreso fijo recién registrado. A mano se puede abrir siempre.
import { addDays } from '../dates';
import { DomainError } from '../errors';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { Money } from '../money';
import { isSpendable } from '../payday';
import type { SqlExecutor } from '../ports';
import type { Id, IsoDate, Minor, Mutation } from '../types';
import { mutate, readTx, type CoreDeps } from '../uow';
import type { AuditRecordInput } from './audit';
import { assertHolder, assertSaved, availableToday, insertGoalMove, loadGoals, requireGoal } from './goals';
import { loadPayday } from './payday';
import { readWsSetting, writeWsSetting } from './settings';
import { insertMovements, type TransferDraft } from './transactions';
import { pastAction, voidMovements } from './undo';
import { loadWorkspaceContext } from './validation';

/** Días que se sigue ofreciendo repartir un ingreso. */
const ARRIVAL_DAYS = 5;

export interface Arrival {
  transactionId: Id;
  accountId: Id;
  amountMinor: Minor;
  date: IsoDate;
  description: string;
}
export interface AllocationView {
  /** El ingreso fijo que acaba de llegar y no se ha repartido. */
  arrival: Arrival | null;
  /** De dónde sale lo que se reparte. null: no hay ninguna cuenta de diario. */
  fromAccountId: Id | null;
  /** Lo que había para gastar sin contar lo que llegó. */
  beforeMinor: Minor;
  /** Hasta cuándo se cuenta lo que sale. null: sin ingreso fijo por delante, no se resta nada. */
  until: IsoDate | null;
  outMinor: Minor;
  approximate: boolean;
  /** Lo que queda para gastar antes de repartir: `leftMinor` de «Hasta que cobres», o lo disponible si no hay cobro. */
  baseMinor: Minor;
  /** Los apartados abiertos de esas cuentas, con lo que se propone meter. */
  goals: Array<{ goalId: Id; name: string; accountId: Id; amountMinor: Minor }>;
  /** Cuentas de ahorro, con lo que se propone pasar. */
  savings: Array<{ accountId: Id; name: string; amountMinor: Minor }>;
}
export interface AllocationInput {
  /** El ingreso que se reparte: no se vuelve a ofrecer. */
  transactionId?: Id | null;
  fromAccountId: Id;
  goals: ReadonlyArray<{ goalId: Id; amountMinor: Minor }>;
  /** `description`: el concepto de la transferencia. */
  savings: ReadonlyArray<{ accountId: Id; amountMinor: Minor; description: string }>;
}

export interface AllocationService {
  propose(workspaceId: Id, opts?: { transactionId?: Id }): Promise<AllocationView>;
  /** Todo o nada. `goal_exceeds_balance` con `accountId` y `availableMinor` si no hay tanto. */
  apply(workspaceId: Id, input: AllocationInput): Promise<Mutation<{ totalMinor: Minor }>>;
  /** Saca lo apartado y anula las transferencias de un reparto (`auditActionId`), en una acción. */
  undo(actionId: Id): Promise<Mutation<void>>;
  /** «Ahora no»: ese ingreso no se vuelve a ofrecer. */
  dismiss(workspaceId: Id, transactionId: Id): Promise<void>;
}

const MESSAGE = 'audit.allocation.apply';

async function arrivalOf(tx: SqlExecutor, workspaceId: Id, today: IsoDate, accounts: readonly Id[], wanted: Id | undefined, done: Id | null): Promise<Arrival | null> {
  const r = await tx.get<{ id: Id; account_id: Id; amount_minor: number; date: IsoDate; description: string }>(
    `SELECT t.id, t.account_id, t.amount_minor, t.date, t.description FROM transactions t
     WHERE t.workspace_id = :ws AND t.status = 'active' AND t.kind = 'income' AND t.date <= :today AND t.account_id IN (SELECT value FROM json_each(:accounts))
       AND CASE WHEN :wanted IS NULL THEN t.date >= :since AND t.id IS NOT :done AND EXISTS (SELECT 1 FROM schedule_occurrences o WHERE o.transaction_id = t.id) ELSE t.id = :wanted END
     ORDER BY t.date DESC, t.recorded_at DESC, t.id DESC LIMIT 1`,
    { ws: workspaceId, today, accounts: JSON.stringify(accounts), wanted: wanted ?? null, since: addDays(today, -ARRIVAL_DAYS), done },
  );
  return r === undefined ? null : { transactionId: r.id, accountId: r.account_id, amountMinor: Number(r.amount_minor), date: r.date, description: r.description };
}

export function createAllocationService(deps: CoreDeps): AllocationService {
  return {
    propose: (workspaceId, opts = {}) =>
      readTx(deps, async (tx) => {
        const today = deps.clock.today();
        const { view, accounts, st } = await loadPayday(tx, workspaceId, today);
        const last = await readWsSetting(tx, workspaceId, 'allocation.last');
        const pool = accounts.filter(isSpendable);
        const arrival = await arrivalOf(tx, workspaceId, today, pool.map((a) => a.id), opts.transactionId, last.transactionId);
        const richest = pool.reduce<(typeof pool)[number] | null>((best, a) => (best === null || (a.availableMinor ?? 0) > (best.availableMinor ?? 0) ? a : best), null);
        const goals = (await loadGoals(tx, { workspaceId, includeClosed: false }, today)).filter((g) => g.state !== 'completed' && pool.some((a) => a.id === g.accountId));
        return {
          arrival,
          fromAccountId: arrival?.accountId ?? richest?.id ?? null,
          beforeMinor: view.availableMinor - (arrival?.amountMinor ?? 0),
          until: view.until,
          outMinor: view.outMinor,
          approximate: view.approximate,
          baseMinor: view.leftMinor ?? view.availableMinor,
          goals: goals.map((g) => {
            const usual = last.goals[g.id] ?? g.dueThisMonthMinor ?? 0;
            return { goalId: g.id, name: g.name, accountId: g.accountId, amountMinor: Math.min(usual, g.remainingMinor ?? usual) };
          }),
          savings: accounts
            .filter((a) => a.type === 'savings' && a.apart !== true)
            .map((a) => ({ accountId: a.id, name: st.ws.accounts.get(a.id)!.name, amountMinor: last.savings[a.id] ?? 0 })),
        };
      }),

    apply: (workspaceId, input) =>
      mutate(deps, workspaceId, 'allocation.apply', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        if (ws.workspace.archived_at !== null) throw new DomainError('workspace_archived', { workspaceId });
        const today = ctx.clock.today();
        const goals = input.goals.filter((g) => g.amountMinor !== 0);
        const savings = input.savings.filter((s) => s.amountMinor !== 0);
        const amounts = [...goals, ...savings].map((x) => x.amountMinor);
        const bad = amounts.find((a) => !Money.isValidAmount(a));
        if (amounts.length === 0 || bad !== undefined) throw new DomainError('invalid_amount', { amount: bad ?? 0 });
        assertOpenDates(await closedThrough(ctx.tx, workspaceId), [today]);

        // Primero se mira si alcanza en cada cuenta, con todo lo que sale de ella.
        const wanted = new Map<Id, Minor>(savings.length === 0 ? [] : [[input.fromAccountId, Money.sum(savings.map((s) => s.amountMinor))]]);
        const views = [];
        for (const g of goals) {
          const goal = await requireGoal(ctx.tx, g.goalId, today);
          if (goal.workspaceId !== workspaceId) throw new DomainError('workspace_mismatch', { goalId: g.goalId });
          if (goal.closedAt !== null) throw new DomainError('goal_closed', { goalId: g.goalId });
          await assertHolder(ctx.tx, workspaceId, goal.accountId);
          wanted.set(goal.accountId, Money.add(wanted.get(goal.accountId) ?? 0, g.amountMinor));
          views.push({ goal, amountMinor: g.amountMinor });
        }
        for (const [accountId, minor] of wanted) {
          const availableMinor = await availableToday(ctx.tx, accountId, today);
          if (minor > availableMinor) throw new DomainError('goal_exceeds_balance', { accountId, availableMinor });
        }

        const drafts = savings.map((s): TransferDraft => ({ fromAccountId: input.fromAccountId, toAccountId: s.accountId, amountMinor: s.amountMinor, date: today, description: s.description }));
        const moved = drafts.length === 0 ? { items: [], changes: [] } : await insertMovements(ctx, ws, drafts);
        const changes: AuditRecordInput['changes'] = [...moved.changes];
        for (const v of views) changes.push(await insertGoalMove(ctx, v.goal.id, { amountMinor: v.amountMinor, date: today, note: '' }));

        const last = await readWsSetting(ctx.tx, workspaceId, 'allocation.last');
        await writeWsSetting(ctx, workspaceId, 'allocation.last', {
          transactionId: input.transactionId ?? last.transactionId,
          goals: Object.fromEntries(input.goals.map((g) => [g.goalId, g.amountMinor])),
          savings: Object.fromEntries(input.savings.map((s) => [s.accountId, s.amountMinor])),
        });
        const totalMinor = Money.sum(amounts);
        await ctx.audit.record(ctx.tx, {
          workspaceId, action: 'reserve', entityType: 'goal', entityId: null, accountId: input.fromAccountId, batchId: null, message: MESSAGE,
          params: { amountMinor: totalMinor, count: amounts.length, transactionId: input.transactionId ?? null, transfers: moved.items.map((legs) => legs[0]!.id) }, changes,
        });
        return { totalMinor };
      }),

    async undo(actionId) {
      const past = await pastAction(deps.driver, actionId, [MESSAGE]);
      return mutate(deps, past.workspaceId, 'allocation.undo', async (ctx) => {
        const already = await ctx.tx.get("SELECT 1 AS x FROM audit_log WHERE message = 'audit.allocation.undo' AND workspace_id = ? AND json_extract(params, '$.reverts') = ?", [past.workspaceId, actionId]);
        if (already !== undefined) return;
        const today = ctx.clock.today();
        const closed = await closedThrough(ctx.tx, past.workspaceId);
        const changes = await voidMovements(ctx, closed, (past.params['transfers'] as Id[] | undefined) ?? []);
        const voided = changes.length > 0;
        for (const l of past.lines) {
          if (!l.path.startsWith('entry:')) continue;
          const goal = await requireGoal(ctx.tx, l.entityId as Id, today);
          if (goal.closedAt !== null) throw new DomainError('goal_closed', { goalId: goal.id });
          const { amountMinor } = l.new as { amountMinor: Minor };
          assertOpenDates(closed, [today]);
          await assertSaved(ctx.tx, goal, amountMinor, today);
          changes.push(await insertGoalMove(ctx, goal.id, { amountMinor: -amountMinor, date: today, note: '' }));
        }
        const last = await readWsSetting(ctx.tx, past.workspaceId, 'allocation.last');
        if (last.transactionId === past.params['transactionId']) await writeWsSetting(ctx, past.workspaceId, 'allocation.last', { ...last, transactionId: null });
        await ctx.audit.record(ctx.tx, {
          workspaceId: past.workspaceId, action: voided ? 'void' : 'restore', entityType: 'goal', entityId: null, accountId: null, batchId: null,
          message: 'audit.allocation.undo', params: { amountMinor: past.params['amountMinor'], reverts: actionId }, changes,
        });
      });
    },

    async dismiss(workspaceId, transactionId) {
      await mutate(deps, workspaceId, 'allocation.dismiss', async (ctx) => {
        await loadWorkspaceContext(ctx.tx, workspaceId);
        await writeWsSetting(ctx, workspaceId, 'allocation.last', { ...(await readWsSetting(ctx.tx, workspaceId, 'allocation.last')), transactionId });
      });
    },
  };
}
