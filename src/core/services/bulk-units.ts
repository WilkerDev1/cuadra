// Qué movimientos entran en un cambio en bloque y cómo se cuenta lo que pasó. Lo comparten bulk.ts (categoría,
// contacto…) y bulk-moves.ts (fecha, cuenta, anular).
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor, SqlValue } from '../ports';
import { compileFilter } from '../sql/filter';
import type { Direction, Id, IsoDate, Minor, TxFilter, TxKind } from '../types';
import type { CoreDeps, UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { spaceClock } from './space-clock';

/**
 * Por qué un movimiento se queda como está:
 * - period_closed: su mes está cerrado, o lo está el de la fecha nueva.
 * - reconciled: está en una conciliación terminada. Al cambiar la categoría se puede pedir que entre (`include`): no
 *   cambia el banco.
 * - invoiced: paga una factura, y lo que se vendió lo dice la factura.
 * - voided: está anulado.
 * - split: es una compra dividida. Su categoría es de cada parte y su cuenta es de la compra entera.
 * - transfer: tiene dos cuentas, así que no se le cambia «la cuenta».
 * - debt_settled: su deuda se dio por perdonada con lo que faltaba ese día.
 * - not_applicable: el cambio no va en ese tipo de movimiento (una categoría de gasto en una entrada).
 * - changed_later: al deshacer, alguien lo cambió después.
 * - moved: pasó a otra cuenta y el que lo sustituye sigue vivo.
 */
export type BulkSkipReason =
  | 'voided'
  | 'period_closed'
  | 'invoiced'
  | 'reconciled'
  | 'debt_settled'
  | 'split'
  | 'transfer'
  | 'not_applicable'
  | 'changed_later'
  | 'moved';

export interface BulkSkip {
  reason: BulkSkipReason;
  count: number;
  totalMinor: Minor;
  ids: Id[];
}

export interface BulkChangeResult {
  /** Movimientos pedidos. Es changed + unchanged + los de skipped. */
  matched: number;
  changed: number;
  /** Ya estaban así. */
  unchanged: number;
  /** Suma de los montos de los que cambian, sin signo. */
  totalMinor: Minor;
  /** De esos, lo que son entradas y lo que son salidas (las transferencias no están en ninguno). */
  inMinor: Minor;
  outMinor: Minor;
  /** Solo las razones que se dan, en el orden de `BulkSkipReason`. */
  skipped: BulkSkip[];
}

export type BulkSelection = { ids: readonly Id[] } | { filter: TxFilter; except?: readonly Id[] };

export const SKIP_ORDER: readonly BulkSkipReason[] = ['voided', 'period_closed', 'invoiced', 'reconciled', 'debt_settled', 'split', 'transfer', 'not_applicable', 'changed_later', 'moved'];
/** Sentencias por ida: dentro de una ida el tiempo crece con el cuadrado de lo escrito (ports.ts). */
export const STEPS_PER_TRIP = 500;

export type Row = {
  id: Id;
  picked: 0 | 1;
  account_id: Id;
  seq: number;
  kind: TxKind;
  direction: Direction;
  amount_minor: Minor;
  date: IsoDate;
  status: 'active' | 'voided';
  void_reason: string | null;
  transfer_group_id: Id | null;
  split_group_id: Id | null;
  reconciled: 0 | 1;
  invoiced: 0 | 1;
};

/** Un movimiento: su fila, los dos lados de la transferencia (la salida primero) o las partes de la compra dividida. */
export interface Unit {
  /** El que se pidió. */
  id: Id;
  rows: Row[];
  /** Lo que cuenta una vez: el monto de la transferencia o la suma de las partes. */
  amountMinor: Minor;
}

const DONE_STATEMENT = `EXISTS (SELECT 1 FROM statement_items i JOIN statements s ON s.id = i.statement_id
  WHERE i.transaction_id = t.id AND s.status = 'done')`;
/** Cobra una factura, o es el cargo con el que se emitió. */
const ON_INVOICE = `EXISTS (SELECT 1 FROM debt_entries e WHERE e.transaction_id = t.id AND e.voided_at IS NULL
  AND (EXISTS (SELECT 1 FROM invoice_payments p WHERE p.debt_entry_id = e.id) OR EXISTS (SELECT 1 FROM invoices n WHERE n.debt_entry_id = e.id)))`;

/**
 * Lee los movimientos que cumplen `where` (sobre el alias t) y completa las transferencias con su otro lado. Con
 * `whole`, también las compras divididas con todas sus partes; sin él, cuentan solo las pedidas.
 */
export async function loadUnits(tx: SqlExecutor, where: string, params: Record<string, SqlValue>, opts: { whole?: boolean } = {}): Promise<Unit[]> {
  const rows = await tx.all<Row>(
    `WITH picked AS MATERIALIZED (SELECT t.id, t.transfer_group_id AS g FROM transactions t WHERE ${where}),
       every AS (SELECT id, MAX(picked) AS picked FROM (
         SELECT id, 1 AS picked FROM picked
         UNION ALL SELECT o.id, 0 FROM picked p JOIN transactions o ON o.transfer_group_id = p.g WHERE p.g IS NOT NULL
         ${opts.whole === true
           ? `UNION ALL SELECT o.id, 0 FROM picked p CROSS JOIN transaction_groups mine ON mine.transaction_id = p.id
              JOIN transaction_groups kin ON kin.group_id = mine.group_id JOIN transactions o ON o.id = kin.transaction_id AND o.amount_minor > 0`
           : ''}
       ) GROUP BY id)
     SELECT t.id, every.picked, t.account_id, t.seq, t.kind, t.direction, t.amount_minor, t.date, t.status, t.void_reason, t.transfer_group_id,
       (SELECT s.group_id FROM transaction_groups s WHERE s.transaction_id = t.id) AS split_group_id,
       ${DONE_STATEMENT} AS reconciled, ${ON_INVOICE} AS invoiced
     FROM every CROSS JOIN transactions t ON t.id = every.id ORDER BY t.id`,
    params,
  );
  const units = new Map<Id, Unit>();
  for (const r of rows) {
    const key = r.transfer_group_id ?? r.split_group_id ?? r.id;
    const unit = units.get(key);
    if (unit === undefined) units.set(key, { id: r.id, rows: [r], amountMinor: Number(r.amount_minor) });
    else {
      if (r.transfer_group_id !== null && r.direction === 'out') unit.rows.unshift(r);
      else unit.rows.push(r);
      if (r.transfer_group_id === null) unit.amountMinor = Money.add(unit.amountMinor, Number(r.amount_minor));
    }
  }
  for (const u of units.values()) u.id = (u.rows.find((r) => r.picked === 1) ?? u.rows[0]!).id;
  return [...units.values()];
}

export async function loadByIds(tx: SqlExecutor, workspaceId: Id, asked: readonly Id[], opts: { whole?: boolean } = {}): Promise<Unit[]> {
  const ids = [...new Set(asked)];
  const units = await loadUnits(tx, 't.workspace_id = :ws AND t.id IN (SELECT value FROM json_each(:ids))', { ws: workspaceId, ids: JSON.stringify(ids) }, opts);
  const found = new Set(units.flatMap((u) => u.rows.filter((r) => r.picked === 1).map((r) => r.id)));
  const missing = ids.find((id) => !found.has(id));
  if (missing !== undefined) throw new DomainError('not_found', { entity: 'transaction', id: missing });
  return units;
}

export async function selectUnits(tx: SqlExecutor, deps: Pick<CoreDeps, 'clock'>, workspaceId: Id, selection: BulkSelection, opts: { whole?: boolean } = {}): Promise<Unit[]> {
  if ('ids' in selection) return loadByIds(tx, workspaceId, selection.ids, opts);
  const { where, params } = compileFilter(selection.filter, { workspaceId, clock: await spaceClock(tx, deps.clock, workspaceId) });
  const units = await loadUnits(tx, where, params, opts);
  if (selection.except === undefined || selection.except.length === 0) return units;
  const except = new Set(selection.except);
  return units.filter((u) => !u.rows.some((r) => except.has(r.id)));
}

/** Lleva la cuenta de un bloque: cada movimiento cambia, ya estaba así o se queda fuera con su razón. */
export function tally(matched: number): { count(u: Unit, outcome: 'changed' | 'unchanged' | BulkSkipReason): void; result(): BulkChangeResult } {
  const r: BulkChangeResult = { matched, changed: 0, unchanged: 0, totalMinor: 0, inMinor: 0, outMinor: 0, skipped: [] };
  const skipped = new Map<BulkSkipReason, BulkSkip>();
  return {
    count(u, outcome) {
      if (outcome === 'unchanged') r.unchanged += 1;
      else if (outcome === 'changed') {
        r.changed += 1;
        r.totalMinor = Money.add(r.totalMinor, u.amountMinor);
        if (u.rows[0]!.kind === 'income') r.inMinor = Money.add(r.inMinor, u.amountMinor);
        if (u.rows[0]!.kind === 'expense') r.outMinor = Money.add(r.outMinor, u.amountMinor);
      } else {
        const skip = skipped.get(outcome) ?? { reason: outcome, count: 0, totalMinor: 0, ids: [] };
        skipped.set(outcome, skip);
        skip.count += 1;
        skip.totalMinor = Money.add(skip.totalMinor, u.amountMinor);
        skip.ids.push(u.id);
      }
    },
    result: () => ({ ...r, skipped: SKIP_ORDER.flatMap((reason) => skipped.get(reason) ?? []) }),
  };
}

/** Lo que una vuelta atrás anterior de la misma acción ya devolvió: no se toca otra vez ni cuenta como cambiado después. */
export async function revertedOf(tx: SqlExecutor, workspaceId: Id, actionId: Id): Promise<Set<Id>> {
  const rows = await tx.all<{ entity_id: Id }>(
    `SELECT DISTINCT c.entity_id FROM audit_log a JOIN audit_log_changes c ON c.action_id = a.id
     WHERE a.workspace_id = ? AND a.message = 'audit.bulk.revert' AND a.params ->> '$.reverts' = ? AND c.entity_id IS NOT NULL`,
    [workspaceId, actionId],
  );
  return new Set(rows.map((r) => r.entity_id));
}

/** Lo que una vuelta atrás tuvo que dejar como está: va en sus parámetros, solo si hay algo. */
export function leftBy(result: BulkChangeResult): { left?: number } {
  const left = result.skipped.reduce((n, s) => n + s.count, 0);
  return left > 0 ? { left } : {};
}

/** Un bloque es una sola acción del historial, sin una ficha a la que apuntar. */
export async function recordBulk(ctx: UowCtx, workspaceId: Id, input: Pick<AuditRecordInput, 'action' | 'message' | 'changes'> & { result: BulkChangeResult; params: Record<string, unknown> }): Promise<void> {
  await ctx.audit.record(ctx.tx, {
    workspaceId,
    action: input.action,
    entityType: 'transaction',
    entityId: null,
    accountId: null,
    batchId: null,
    message: input.message,
    params: { count: input.result.changed, sumMinor: input.result.totalMinor, ...input.params },
    changes: input.changes,
  });
}
