// En bloque, los mismos impuestos: justo los que se piden, con la tasa del día de cada movimiento; una lista vacía los
// quita. Quien ya lleva esos mismos se queda como está, aunque sus montos estén escritos a mano: los dijo el recibo.
import { DomainError } from '../errors';
import { runSeries, type SqlExecutor } from '../ports';
import { parseTaxes, taxesJsonSql } from '../sql/rows';
import { readBreakdown, resolveTaxes, sameTaxes, taxInForce } from '../tax-math';
import type { Id, Mutation, TaxAmount } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { leftBy, loadByIds, recordBulk, revertedOf, selectUnits, tally, type BulkChangeResult, type BulkSelection, type BulkSkipReason, type Row, type Unit } from './bulk-units';
import { applyEffects, linksOf, rulesFor, type LinkEffect } from './movement-guard';
import { loadWorkspaceContext, type WorkspaceContext } from './validation';

const MESSAGE = { set: 'audit.bulk.taxes', revert: 'audit.bulk.revert' } as const;

interface TaxPlan {
  result: BulkChangeResult;
  rows: Array<{ id: Id; before: TaxAmount[]; after: TaxAmount[] }>;
  effects: LinkEffect[];
}
/** Cómo quedan los impuestos de una fila, o por qué no pueden quedar así. */
type Wanted = (row: Row, before: readonly TaxAmount[]) => TaxAmount[] | BulkSkipReason;

async function taxesOf(tx: SqlExecutor, units: readonly Unit[]): Promise<Map<Id, TaxAmount[]>> {
  const rows = await tx.all<{ id: Id; taxes: string }>(`SELECT j.value AS id, ${taxesJsonSql('j.value')} AS taxes FROM json_each(?) j`, [
    JSON.stringify(units.flatMap((u) => u.rows.map((r) => r.id))),
  ]);
  return new Map(rows.map((r) => [r.id, parseTaxes(r.taxes)]));
}

const asked = (ws: WorkspaceContext, taxIds: readonly Id[]): Wanted => (row, before) => {
  const ids = taxIds.map((id) => taxInForce(ws.taxes, id, row.date));
  if (ids.some((id) => id === null)) return 'not_applicable';
  const wanted = new Set(ids as Id[]);
  if (wanted.size === before.length && before.every((x) => wanted.has(x.taxId))) return [...before];
  try {
    return resolveTaxes({ amountMinor: Number(row.amount_minor), direction: row.direction, date: row.date, taxes: [...wanted].map((taxId) => ({ taxId })) }, ws.taxes);
  } catch (error) {
    if (error instanceof DomainError && error.code === 'tax_not_applicable') return 'not_applicable';
    throw error;
  }
};

async function planTaxes(tx: SqlExecutor, ws: WorkspaceContext, units: readonly Unit[], wanted: Wanted, later: (r: Row) => boolean = () => false): Promise<TaxPlan> {
  const [taxes, links] = [await taxesOf(tx, units), await linksOf(tx, units.flatMap((u) => u.rows.map((r) => r.id)))];
  const sums = tally(units.length);
  const plan: Omit<TaxPlan, 'result'> = { rows: [], effects: [] };
  const state = (r: Row, x: readonly TaxAmount[]) => {
    const amountMinor = Number(r.amount_minor);
    return { id: r.id, direction: r.direction, amountMinor, date: r.date, status: r.status, taxes: x, withheldMinor: readBreakdown(amountMinor, x, ws.taxes).withheldMinor };
  };
  /** Un movimiento entero: si una de sus partes no puede, no cambia ninguna. */
  const outcome = (u: Unit): BulkSkipReason | 'unchanged' | TaxPlan => {
    const first = u.rows[0]!;
    if (first.status === 'voided') return 'voided';
    // Lo que va de una cuenta a otra, o ya estaba, no se vende ni se compra.
    if (first.kind !== 'income' && first.kind !== 'expense') return 'not_applicable';
    const rows: TaxPlan['rows'] = [];
    for (const r of u.rows) {
      const before = taxes.get(r.id) ?? [];
      const after = wanted(r, before);
      if (typeof after === 'string') return after;
      if (!sameTaxes(before, after)) rows.push({ id: r.id, before, after });
    }
    if (u.rows.some(later)) return 'changed_later';
    if (rows.length === 0) return 'unchanged';
    if (ws.closedThrough !== null && first.date <= ws.closedThrough) return 'period_closed';
    // Los de una venta facturada los dice la factura.
    if (u.rows.some((r) => r.invoiced)) return 'invoiced';
    const by = new Map(rows.map((x) => [x.id, x]));
    try {
      const effects = rulesFor(links, u.rows.map((r) => ({ before: state(r, taxes.get(r.id) ?? []), after: state(r, by.get(r.id)?.after ?? taxes.get(r.id) ?? []) })), ws.closedThrough);
      return { result: sums.result(), rows, effects };
    } catch (error) {
      // `period_closed` aquí es el del mes en que se declara su comprobante.
      if (error instanceof DomainError && (error.code === 'debt_settled' || error.code === 'period_closed')) return error.code;
      throw error;
    }
  };
  for (const u of units) {
    const out = outcome(u);
    sums.count(u, typeof out === 'string' ? out : 'changed');
    if (typeof out === 'string') continue;
    plan.rows.push(...out.rows);
    plan.effects.push(...out.effects);
  }
  return { ...plan, result: sums.result() };
}

async function writeTaxes(ctx: UowCtx, plan: TaxPlan): Promise<AuditRecordInput['changes']> {
  const ids = JSON.stringify(plan.rows.map((r) => r.id));
  await runSeries(ctx.tx, [
    { sql: 'DELETE FROM transaction_taxes WHERE transaction_id IN (SELECT value FROM json_each(?))', params: [ids] },
    {
      sql: `INSERT INTO transaction_taxes (transaction_id, tax_id, base_minor, amount_minor)
        SELECT json_extract(value, '$[0]'), json_extract(value, '$[1]'), json_extract(value, '$[2]'), json_extract(value, '$[3]') FROM json_each(?)`,
      params: [JSON.stringify(plan.rows.flatMap((r) => r.after.map((x) => [r.id, x.taxId, x.baseMinor, x.amountMinor])))],
    },
    { sql: 'UPDATE transactions SET updated_at = ? WHERE id IN (SELECT value FROM json_each(?))', params: [ctx.clock.now().toISOString(), ids] },
  ]);
  ctx.touch('transactions', 'transaction_taxes');
  const line = (x: TaxAmount | undefined) => (x === undefined ? null : { baseMinor: x.baseMinor, amountMinor: x.amountMinor });
  const changes = plan.rows.flatMap((r) =>
    [...new Set([...r.before, ...r.after].map((x) => x.taxId))].flatMap((taxId) => {
      const [old, next] = [r.before, r.after].map((list) => line(list.find((x) => x.taxId === taxId)));
      return JSON.stringify(old) === JSON.stringify(next) ? [] : [{ entityId: r.id, path: `tax:${taxId}`, old, new: next }];
    }),
  );
  return [...changes, ...(await applyEffects(ctx, plan.effects))];
}

export async function taxInBulk(
  deps: CoreDeps,
  input: { workspaceId: Id; select: BulkSelection; taxIds: readonly Id[]; dryRun?: boolean },
): Promise<Mutation<BulkChangeResult>> {
  const read = async (tx: SqlExecutor) => {
    const ws = await loadWorkspaceContext(tx, input.workspaceId);
    for (const id of input.taxIds) if (!ws.taxes.has(id)) throw new DomainError('not_found', { entity: 'tax', id });
    return { ws, plan: await planTaxes(tx, ws, await selectUnits(tx, deps, input.workspaceId, input.select), asked(ws, input.taxIds)) };
  };
  if (input.dryRun === true) return { value: (await readTx(deps, read)).plan.result, warnings: [], auditActionId: null };
  return mutate(deps, input.workspaceId, 'bulk.taxes', async (ctx) => {
    const { ws, plan } = await read(ctx.tx);
    if (plan.result.changed === 0) return plan.result;
    const changes = await writeTaxes(ctx, plan);
    const what = input.taxIds.map((id) => ws.taxes.get(id)!.name).join(', ');
    await recordBulk(ctx, input.workspaceId, { action: 'edit', message: MESSAGE.set, result: plan.result, params: { op: 'taxes', what: what === '' ? '—' : what }, changes });
    return plan.result;
  });
}

/** Cada uno vuelve a los impuestos que tenía, con sus montos, salvo los que alguien tocó después. */
export async function revertTaxes(deps: CoreDeps, workspaceId: Id, actionId: Id): Promise<Mutation<BulkChangeResult>> {
  return mutate(deps, workspaceId, 'bulk.revert', async (ctx) => {
    const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
    const lines = await ctx.tx.all<{ entity_id: Id; path: string; old_value: string | null; later: 0 | 1 }>(
      `SELECT m.entity_id, m.path, m.old_value, EXISTS (
         SELECT 1 FROM audit_log_changes c JOIN audit_chain k ON k.action_id = c.action_id
         WHERE c.entity_id = m.entity_id AND (c.path LIKE 'tax:%' OR c.path IN ('amount_minor', 'direction')) AND k.scope = :ws
           AND k.pos > (SELECT pos FROM audit_chain WHERE action_id = :action)) AS later
       FROM audit_log_changes m WHERE m.action_id = :action AND m.path LIKE 'tax:%' ORDER BY m.ord`,
      { ws: workspaceId, action: actionId },
    );
    const old = new Map<Id, Map<Id, TaxAmount | null>>();
    const later = new Set<Id>();
    const gone = await revertedOf(ctx.tx, workspaceId, actionId);
    for (const l of lines) {
      if (gone.has(l.entity_id)) continue;
      const mine = old.get(l.entity_id) ?? new Map<Id, TaxAmount | null>();
      old.set(l.entity_id, mine);
      const taxId = l.path.slice('tax:'.length);
      const was = l.old_value === null ? null : (JSON.parse(l.old_value) as Omit<TaxAmount, 'taxId'> | null);
      mine.set(taxId, was === null ? null : { taxId, ...was });
      if (l.later) later.add(l.entity_id);
    }
    const plan = await planTaxes(
      ctx.tx,
      ws,
      await loadByIds(ctx.tx, workspaceId, [...old.keys()]),
      (r, before) => [...before.filter((x) => old.get(r.id)?.has(x.taxId) !== true), ...[...(old.get(r.id)?.values() ?? [])].filter((x) => x !== null)],
      (r) => later.has(r.id),
    );
    if (plan.result.changed === 0) return plan.result;
    const changes = await writeTaxes(ctx, plan);
    await recordBulk(ctx, workspaceId, { action: 'edit', message: MESSAGE.revert, result: plan.result, params: { op: 'taxes', reverts: actionId, ...leftBy(plan.result) }, changes });
    return plan.result;
  });
}
