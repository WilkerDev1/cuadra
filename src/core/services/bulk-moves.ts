// Cambiar en bloque la fecha o la cuenta, y anular (los impuestos, en bulk-taxes.ts): lo mismo que `transactions.update`, `moveToAccount` y `void` para
// uno, con las mismas reglas (movement-guard.ts), en UNA acción de historial y con una sola vuelta atrás.
//
// - Un movimiento es una unidad entera: los dos lados de una transferencia, todas las partes de una compra dividida.
// - Lo que las reglas no dejan cambiar se queda fuera con su razón; el resto sigue.
// - Se escribe por sentencia (json_each), no por fila, salvo los números nuevos de otra cuenta, que los da cada INSERT.
import { DomainError, type ErrorCode } from '../errors';
import { Money } from '../money';
import { runSeries, type SqlExecutor, type SqlStep } from '../ports';
import { groupFieldValues, selectColumns, type FieldValueRecord } from '../sql/rows';
import type { Id, IsoDate, Mutation, Warning } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { revertTaxes, taxInBulk } from './bulk-taxes';
import { leftBy, loadByIds, recordBulk, revertedOf, selectUnits, STEPS_PER_TRIP, tally, type BulkChangeResult, type BulkSelection, type BulkSkipReason, type Row, type Unit } from './bulk-units';
import { applyEffects, applyRules, inheritLinks, linksOf, NO_LINKS, rulesFor, type LinkEffect, type MovementLinks, type MovementState } from './movement-guard';
import { insertMovements, type TxDraft } from './transactions';
import { assertAccount, assertDate, assertMaxLength, computeWarnings, loadWorkspaceContext, MAX_NOTES_LENGTH, type Contribution, type Leg, type WorkspaceContext } from './validation';

export type BulkMove = { op: 'date'; date: IsoDate } | { op: 'account'; accountId: Id } | { op: 'void'; reason?: string } | { op: 'taxes'; taxIds: readonly Id[] };

const MESSAGES = { date: 'audit.bulk.date', account: 'audit.bulk.account', void: 'audit.bulk.void', taxes: 'audit.bulk.taxes', revert: 'audit.bulk.revert' } as const;
type Op = BulkMove['op'];

/** Cómo queda una fila. Lo que no se nombra sigue igual. */
interface Target {
  date?: IsoDate;
  status?: 'active' | 'voided';
  voidReason?: string | null;
}

/** Qué razón se le da a quien las reglas no dejan pasar. Lo que no está aquí es un error de verdad y se lanza. */
const REASONS: Partial<Record<ErrorCode, BulkSkipReason>> = {
  period_closed: 'period_closed',
  movement_reconciled: 'reconciled',
  debt_settled: 'debt_settled',
  split_mismatch: 'split',
  movement_moved: 'moved',
};

function reasonOf(error: unknown): BulkSkipReason {
  const reason = error instanceof DomainError ? REASONS[error.code] : undefined;
  if (reason === undefined) throw error;
  return reason;
}

const stateOf = (r: Row): MovementState => ({ id: r.id, direction: r.direction, amountMinor: Number(r.amount_minor), date: r.date, status: r.status });
const contributionOf = (r: Row, state: MovementState): Contribution[] =>
  state.status === 'active' ? [{ accountId: r.account_id, date: state.date, signedMinor: Money.signed(state.amountMinor, r.direction) }] : [];

// ── Fecha y estado ───────────────────────────────────────────────────────────────────

interface StatePlan {
  result: BulkChangeResult;
  rows: Array<{ row: Row; after: MovementState; voidReason: string | null }>;
  effects: LinkEffect[];
}

async function planState(
  tx: SqlExecutor,
  ws: WorkspaceContext,
  units: readonly Unit[],
  targetOf: (r: Row) => Target,
  opts: { skip?: (u: Unit) => BulkSkipReason | null } = {},
): Promise<StatePlan> {
  const links = await linksOf(tx, units.flatMap((u) => u.rows.map((r) => r.id)));
  const sums = tally(units.length);
  const plan: Omit<StatePlan, 'result'> = { rows: [], effects: [] };
  for (const u of units) {
    const pairs = u.rows.map((row) => {
      const t = targetOf(row);
      const after: MovementState = { ...stateOf(row), date: t.date ?? row.date, status: t.status ?? row.status };
      return { row, after, voidReason: t.voidReason === undefined ? row.void_reason : t.voidReason };
    });
    const moving = pairs.filter((p) => p.after.date !== p.row.date || p.after.status !== p.row.status);
    const skip = opts.skip?.(u) ?? null;
    if (skip !== null || moving.length === 0) {
      sums.count(u, skip ?? 'unchanged');
      continue;
    }
    try {
      plan.effects.push(...rulesFor(links, pairs.map((p) => ({ before: stateOf(p.row), after: p.after })), ws.closedThrough));
    } catch (error) {
      sums.count(u, reasonOf(error));
      continue;
    }
    sums.count(u, 'changed');
    plan.rows.push(...moving);
  }
  return { ...plan, result: sums.result() };
}

async function writeState(ctx: UowCtx, plan: Pick<StatePlan, 'rows'>): Promise<AuditRecordInput['changes']> {
  const now = ctx.clock.now().toISOString();
  const groups = new Map<string, { sql: string; params: Array<string | null>; ids: Id[] }>();
  const add = (sql: string, params: Array<string | null>, id: Id) => {
    const key = JSON.stringify([sql, params]);
    const g = groups.get(key);
    if (g === undefined) groups.set(key, { sql, params, ids: [id] });
    else g.ids.push(id);
  };
  const changes: AuditRecordInput['changes'] = [];
  for (const { row, after, voidReason } of plan.rows) {
    if (after.date !== row.date) {
      add('date = ?', [after.date], row.id);
      changes.push({ entityId: row.id, path: 'date', old: row.date, new: after.date });
    }
    if (after.status !== row.status) {
      // Anulado o restaurado aquí, deja de ser cosa de su lote.
      add('status = ?, void_reason = ?, voided_at = ?, voided_with_batch = 0', [after.status, voidReason, after.status === 'voided' ? now : null], row.id);
      changes.push({ entityId: row.id, path: 'status', old: row.status, new: after.status });
      if (voidReason !== row.void_reason) changes.push({ entityId: row.id, path: 'void_reason', old: row.void_reason, new: voidReason });
    }
  }
  const steps: SqlStep[] = [...groups.values()].map((g) => ({
    sql: `UPDATE transactions SET ${g.sql}, updated_at = ? WHERE id IN (SELECT value FROM json_each(?))`,
    params: [...g.params, now, JSON.stringify(g.ids)],
  }));
  for (let i = 0; i < steps.length; i += STEPS_PER_TRIP) await runSeries(ctx.tx, steps.slice(i, i + STEPS_PER_TRIP));
  ctx.touch('transactions');
  return changes;
}

/** Solo lo que importa de un bloque: qué cuenta queda en rojo o por debajo de lo apartado. Una vez por cuenta. */
async function warnBalances(ctx: UowCtx, plan: Pick<StatePlan, 'rows'>): Promise<void> {
  const legs = plan.rows
    .filter((p) => p.after.status === 'active')
    .map(({ row, after }): Leg => ({ accountId: row.account_id, kind: row.kind, direction: row.direction, amountMinor: after.amountMinor, date: after.date, description: '', notes: '', values: {} }));
  const previous = plan.rows.flatMap((p) => contributionOf(p.row, stateOf(p.row)));
  const [warnings = []] = await computeWarnings(ctx.tx, [{ legs, previous }], { today: ctx.clock.today(), basic: false, duplicates: false });
  for (const w of lastPerAccount(warnings)) ctx.warn(w);
}

function lastPerAccount(warnings: readonly Warning[]): Warning[] {
  const last = new Map<string, Warning>();
  for (const w of warnings) if (w.code === 'negative_balance' || w.code === 'reserved_over_balance') last.set(w.accountId, w);
  return [...last.values()];
}

// ── Cuenta ───────────────────────────────────────────────────────────────────────────

interface AccountPlan {
  result: BulkChangeResult;
  rows: Array<{ row: Row; accountId: Id }>;
  links: Map<Id, MovementLinks>;
}

async function planAccounts(tx: SqlExecutor, ws: WorkspaceContext, units: readonly Unit[], accountOf: (u: Unit) => Id): Promise<AccountPlan> {
  const links = await linksOf(tx, units.flatMap((u) => u.rows.map((r) => r.id)));
  const sums = tally(units.length);
  const rows: AccountPlan['rows'] = [];
  for (const u of units) {
    const row = u.rows[0]!;
    const accountId = accountOf(u);
    const reason = ((): BulkSkipReason | 'unchanged' | null => {
      if (row.status === 'voided') return 'voided';
      if (row.transfer_group_id !== null) return 'transfer';
      if (row.account_id === accountId) return 'unchanged';
      if (row.kind === 'opening') return 'not_applicable'; // el saldo inicial es de su cuenta
      if (u.rows.length > 1) return 'split';
      if (row.invoiced && (links.get(row.id)?.debt?.kind ?? 'payment') === 'charge') return 'invoiced';
      try {
        // Solo importa si deja anularlo: la deuda, el fijo y los impuestos pasan al nuevo.
        applyRules({ ...NO_LINKS, statement: links.get(row.id)?.statement ?? null }, stateOf(row), { ...stateOf(row), status: 'voided' }, ws.closedThrough);
      } catch (error) {
        return reasonOf(error);
      }
      return null;
    })();
    sums.count(u, reason ?? 'changed');
    if (reason === null) rows.push({ row, accountId });
  }
  rows.sort((a, b) => (a.row.date < b.row.date ? -1 : a.row.date > b.row.date ? 1 : a.row.seq - b.row.seq));
  return { result: sums.result(), rows, links };
}

async function writeAccounts(ctx: UowCtx, ws: WorkspaceContext, plan: AccountPlan): Promise<AuditRecordInput['changes']> {
  const ids = plan.rows.map((p) => p.row.id);
  const [texts, values] = [
    new Map((await ctx.tx.all<{ id: Id; description: string; notes: string }>('SELECT id, description, notes FROM transactions WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(ids)])).map((r) => [r.id, r])),
    groupFieldValues(
      await ctx.tx.all<FieldValueRecord>(
        `SELECT ${selectColumns('transaction_field_values', 'v')} FROM json_each(?) j CROSS JOIN transaction_field_values v ON v.transaction_id = j.value`,
        [JSON.stringify(ids)],
      ),
    ),
  ];
  const voided = await writeState(ctx, {
    rows: plan.rows.map(({ row, accountId }) => ({ row, after: { ...stateOf(row), status: 'voided' }, voidReason: `Pasó a «${ws.accounts.get(accountId)!.name}»` })),
  });
  const drafts = plan.rows.map(({ row, accountId }): TxDraft => ({
    accountId,
    kind: row.kind as 'income' | 'expense',
    amountMinor: Number(row.amount_minor),
    date: row.date,
    description: texts.get(row.id)!.description,
    notes: texts.get(row.id)!.notes,
    values: values.get(row.id) ?? {},
  }));
  const warnings: Warning[] = [];
  const inserted = await insertMovements({ ...ctx, warn: (w) => warnings.push(w) }, ws, drafts, { inherited: true });
  for (const w of lastPerAccount(warnings)) ctx.warn(w);
  const inherited = await inheritLinks(ctx, ids.map((from, i) => ({ from, to: inserted.items[i]![0]!.id, links: plan.links.get(from) ?? NO_LINKS })));
  // El orden une cada anulado con el suyo de la otra cuenta: así sabe deshacerse (`revertMove`).
  return [...voided, ...inserted.changes, ...inherited];
}

// ── Las dos puertas ──────────────────────────────────────────────────────────────────

export async function moveInBulk(
  deps: CoreDeps,
  input: { workspaceId: Id; select: BulkSelection; change: BulkMove; dryRun?: boolean },
): Promise<Mutation<BulkChangeResult>> {
  const { workspaceId, change, select, dryRun } = input;
  if (change.op === 'taxes') return taxInBulk(deps, { workspaceId, select, taxIds: change.taxIds, ...(dryRun === undefined ? {} : { dryRun }) });
  if (change.op === 'date') assertDate(change.date);
  const reason = change.op === 'void' ? (change.reason ?? '').trim() || null : null;
  if (reason !== null) assertMaxLength(reason, MAX_NOTES_LENGTH, 'notes');

  const read = async (tx: SqlExecutor) => {
    const ws = await loadWorkspaceContext(tx, workspaceId);
    if (change.op === 'account') assertAccount(ws, change.accountId, { isNew: true });
    return { ws, units: await selectUnits(tx, deps, workspaceId, select, { whole: true }) };
  };
  const planOf = async (tx: SqlExecutor, ws: WorkspaceContext, units: Unit[]): Promise<StatePlan | AccountPlan> => {
    if (change.op === 'account') return planAccounts(tx, ws, units, () => change.accountId);
    const target: Target = change.op === 'date' ? { date: change.date } : { status: 'voided', voidReason: reason };
    // Anular un cobro dejaría sin pagar una factura ya entregada: eso se hace desde la factura, de una en una.
    const skip = (u: Unit): BulkSkipReason | null => (u.rows[0]!.status === 'voided' ? 'voided' : change.op === 'void' && u.rows.some((r) => r.invoiced) ? 'invoiced' : null);
    return planState(tx, ws, units, () => target, { skip });
  };
  if (dryRun === true) {
    const result = await readTx(deps, async (tx) => {
      const { ws, units } = await read(tx);
      return (await planOf(tx, ws, units)).result;
    });
    return { value: result, warnings: [], auditActionId: null };
  }
  return mutate(deps, workspaceId, `bulk.${change.op}`, async (ctx) => {
    const { ws, units } = await read(ctx.tx);
    const plan = await planOf(ctx.tx, ws, units);
    if (plan.result.changed === 0) return plan.result;
    let changes: AuditRecordInput['changes'];
    if ('effects' in plan) {
      await warnBalances(ctx, plan);
      const moved = await writeState(ctx, plan);
      changes = [...moved, ...(await applyEffects(ctx, plan.effects))];
    } else changes = await writeAccounts(ctx, ws, plan);
    const params = change.op === 'date' ? { date: change.date } : change.op === 'account' ? { to: ws.accounts.get(change.accountId)!.name, toAccountId: change.accountId } : { reason };
    await recordBulk(ctx, workspaceId, { action: change.op === 'void' ? 'void' : 'edit', message: MESSAGES[change.op], result: plan.result, params: { op: change.op, ...params }, changes });
    return plan.result;
  });
}

const opOf = (params: string | null): Op | null => {
  const op = (JSON.parse(params ?? '{}') as { op?: unknown }).op;
  return op === 'date' || op === 'account' || op === 'void' || op === 'taxes' ? op : null;
};

/** ¿Es de aquí, o su vuelta atrás? Los de `reclassify` no llevan `op`. */
export const isBulkMove = (a: { message: string; params: string | null }): boolean =>
  (Object.values(MESSAGES) as string[]).includes(a.message) && opOf(a.params) !== null;

export async function revertMove(deps: CoreDeps, workspaceId: Id, actionId: Id, action: { params: string | null }): Promise<Mutation<BulkChangeResult>> {
  const op = opOf(action.params)!;
  if (op === 'taxes') return revertTaxes(deps, workspaceId, actionId);
  return mutate(deps, workspaceId, 'bulk.revert', async (ctx) => {
    const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
    const lines = await ctx.tx.all<{ entity_id: Id; path: string; old_value: string | null; later: 0 | 1 }>(
      `SELECT m.entity_id, m.path, m.old_value, EXISTS (
         SELECT 1 FROM audit_log_changes c JOIN audit_chain k ON k.action_id = c.action_id
         WHERE c.entity_id = m.entity_id AND c.path = m.path AND k.scope = :ws
           AND k.pos > (SELECT pos FROM audit_chain WHERE action_id = :action)) AS later
       FROM audit_log_changes m WHERE m.action_id = :action AND m.path IN ('date', 'status', 'void_reason', '*') ORDER BY m.ord`,
      { ws: workspaceId, action: actionId },
    );
    let result: BulkChangeResult;
    let changes: AuditRecordInput['changes'] = [];
    const gone = await revertedOf(ctx.tx, workspaceId, actionId);
    if (op === 'account') {
      const origins = lines.filter((l) => l.path === 'status').map((l) => l.entity_id);
      const moved = lines.filter((l) => l.path === '*').map((l) => l.entity_id);
      // Van en pareja: el que se fue y el que lo sustituyó.
      const pending = moved.flatMap((id, i) => (gone.has(id) ? [] : [{ from: origins[i]!, to: id }]));
      const from = pending.map((p) => p.from);
      const to = pending.map((p) => p.to);
      const origin = new Map((await loadByIds(ctx.tx, workspaceId, from)).map((u) => [u.id, u.rows[0]!.account_id]));
      const home = new Map(to.map((id, i) => [id, origin.get(from[i]!)!]));
      const units = await loadByIds(ctx.tx, workspaceId, to, { whole: true });
      for (const accountId of new Set(home.values())) assertAccount(ws, accountId, { isNew: true });
      const plan = await planAccounts(ctx.tx, ws, units, (u) => home.get(u.id)!);
      result = plan.result;
      if (result.changed > 0) changes = await writeAccounts(ctx, ws, plan);
    } else {
      const before = new Map<Id, Target>();
      const later = new Set<Id>();
      for (const l of lines) {
        if (gone.has(l.entity_id)) continue;
        const target = before.get(l.entity_id) ?? {};
        before.set(l.entity_id, target);
        const old = l.old_value === null ? null : (JSON.parse(l.old_value) as string | null);
        if (l.path === 'date') target.date = old!;
        else if (l.path === 'status') target.status = old as 'active' | 'voided';
        else if (l.path === 'void_reason') target.voidReason = old;
        if (l.later && l.path !== 'void_reason') later.add(l.entity_id);
      }
      const units = await loadByIds(ctx.tx, workspaceId, [...before.keys()], { whole: true });
      const skip = (u: Unit): BulkSkipReason | null => (op === 'date' && u.rows[0]!.status === 'voided' ? 'voided' : u.rows.some((r) => later.has(r.id)) ? 'changed_later' : null);
      const plan = await planState(ctx.tx, ws, units, (r) => before.get(r.id) ?? {}, { skip });
      result = plan.result;
      if (result.changed > 0) {
        await warnBalances(ctx, plan);
        const moved = await writeState(ctx, plan);
        changes = [...moved, ...(await applyEffects(ctx, plan.effects))];
      }
    }
    if (result.changed === 0) return result;
    const restores = op === 'void' && lines.some((l) => l.path === 'status' && l.old_value === '"active"');
    await recordBulk(ctx, workspaceId, { action: restores ? 'restore' : op === 'void' ? 'void' : 'edit', message: MESSAGES.revert, result, params: { op, reverts: actionId, ...leftBy(result) }, changes });
    return result;
  });
}
