// Cambiar en bloque: el mismo valor de campo (categoría, contacto…) a muchos movimientos en UNA acción de
// historial, con vista previa y vuelta atrás. No cambia montos, fechas ni cuentas.
//
// - Se cuentan movimientos, no filas: una transferencia es uno y sus dos lados cambian juntos.
// - Lo que no se puede tocar no detiene al resto: se deja fuera y se dice cuál y por qué.
// - Se escribe por sentencia y valor (json_each), no por fila: 10 000 movimientos son un puñado de idas.
import { DomainError } from '../errors';
import { Money } from '../money';
import { runSeries, type SqlExecutor, type SqlStep, type SqlValue } from '../ports';
import { compileFilter } from '../sql/filter';
import { fieldValueToRecord, groupFieldValues, insertSql, recordValues, selectColumns, type FieldOptionRecord, type FieldValueRecord } from '../sql/rows';
import { escapeLike, normalizeSearch } from '../text';
import type { Direction, FieldValue, FieldValues, Id, IsoDate, Minor, Mutation, TxFilter, TxKind } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { spaceClock } from './space-clock';
import { assertValues, fieldValueEquals, loadWorkspaceContext, normalizeValues, type WorkspaceContext } from './validation';
import { canonicalVouchers, syncVoucherWrites } from './voucher-store';

/**
 * Por qué un movimiento se queda como está:
 * - period_closed: su mes está cerrado.
 * - reconciled: está en una conciliación terminada. Se puede pedir que entre (`include`): su categoría no cambia el banco.
 * - invoiced: paga una factura, y lo que se vendió lo dice la factura.
 * - voided: está anulado.
 * - not_applicable: el valor no va en ese tipo de movimiento (una categoría de gasto en una entrada).
 * - changed_later: al deshacer, alguien cambió ese campo después.
 */
export type BulkSkipReason = 'period_closed' | 'reconciled' | 'invoiced' | 'voided' | 'not_applicable' | 'changed_later';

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
  /** Ya tenían ese valor. */
  unchanged: number;
  /** Suma de los montos de los que cambian, sin signo. */
  totalMinor: Minor;
  /** De esos, lo que son entradas y lo que son salidas (las transferencias no están en ninguno). */
  inMinor: Minor;
  outMinor: Minor;
  /** Solo las razones que se dan, en este orden: voided, period_closed, invoiced, reconciled, not_applicable, changed_later. */
  skipped: BulkSkip[];
}

export type BulkSelection = { ids: readonly Id[] } | { filter: TxFilter; except?: readonly Id[] };

export interface ReclassifyInput {
  workspaceId: Id;
  select: BulkSelection;
  /** Campo → valor. null lo vacía. */
  set: Readonly<Record<Id, FieldValue | null>>;
  /** Solo dice qué pasaría. */
  dryRun?: boolean;
  include?: ReadonlyArray<'reconciled'>;
}

export interface SimilarMovements {
  /** Se parecen por el contacto o, si no tiene, por la descripción. */
  by: 'contact' | 'description';
  label: string;
  ids: Id[];
  totalMinor: Minor;
}

export interface BulkService {
  reclassify(input: ReclassifyInput): Promise<Mutation<BulkChangeResult>>;
  /** Devuelve a lo que tenían los movimientos de un cambio en bloque, salvo los que alguien tocó después. */
  revert(actionId: Id): Promise<Mutation<BulkChangeResult>>;
  /**
   * Tras corregir un campo de un movimiento: los demás del mismo contacto (o la misma descripción) que siguen vacíos o
   * con el valor que él tenía antes. null si no hay ninguno que se pueda cambiar.
   */
  similar(transactionId: Id, fieldId: Id): Promise<SimilarMovements | null>;
}

const MESSAGE = { set: 'audit.bulk.reclassify', revert: 'audit.bulk.revert' } as const;
const SKIP_ORDER: readonly BulkSkipReason[] = ['voided', 'period_closed', 'invoiced', 'reconciled', 'not_applicable', 'changed_later'];
/** Sentencias por ida: dentro de una ida el tiempo crece con el cuadrado de lo escrito (ports.ts). */
const STEPS_PER_TRIP = 500;

// ── Qué movimientos ──────────────────────────────────────────────────────────────────

type Row = {
  id: Id;
  picked: 0 | 1;
  kind: TxKind;
  direction: Direction;
  amount_minor: Minor;
  date: IsoDate;
  status: 'active' | 'voided';
  transfer_group_id: Id | null;
  reconciled: 0 | 1;
  invoiced: 0 | 1;
};

/** Un movimiento: su fila o los dos lados de la transferencia (la salida primero). */
interface Unit {
  /** El que se pidió. */
  id: Id;
  rows: Row[];
}

const DONE_STATEMENT = `EXISTS (SELECT 1 FROM statement_items i JOIN statements s ON s.id = i.statement_id
  WHERE i.transaction_id = t.id AND s.status = 'done')`;
const PAYS_INVOICE = `EXISTS (SELECT 1 FROM debt_entries e JOIN invoice_payments p ON p.debt_entry_id = e.id
  WHERE e.transaction_id = t.id AND e.voided_at IS NULL)`;

/** Lee los movimientos que cumplen `where` (sobre el alias t) y completa las transferencias con su otro lado. */
async function loadUnits(tx: SqlExecutor, where: string, params: Record<string, SqlValue>): Promise<Unit[]> {
  const rows = await tx.all<Row>(
    `WITH picked AS MATERIALIZED (SELECT t.id, t.transfer_group_id AS g FROM transactions t WHERE ${where}),
       every AS (SELECT id, MAX(picked) AS picked FROM (
         SELECT id, 1 AS picked FROM picked
         UNION ALL SELECT o.id, 0 FROM picked p JOIN transactions o ON o.transfer_group_id = p.g WHERE p.g IS NOT NULL
       ) GROUP BY id)
     SELECT t.id, every.picked, t.kind, t.direction, t.amount_minor, t.date, t.status, t.transfer_group_id,
       ${DONE_STATEMENT} AS reconciled, ${PAYS_INVOICE} AS invoiced
     FROM every CROSS JOIN transactions t ON t.id = every.id ORDER BY t.id`,
    params,
  );
  const units = new Map<Id, Unit>();
  for (const r of rows) {
    const key = r.transfer_group_id ?? r.id;
    const unit = units.get(key);
    if (unit === undefined) units.set(key, { id: r.id, rows: [r] });
    else if (r.direction === 'out') unit.rows.unshift(r);
    else unit.rows.push(r);
  }
  for (const u of units.values()) u.id = (u.rows.find((r) => r.picked === 1) ?? u.rows[0]!).id;
  return [...units.values()];
}

async function loadByIds(tx: SqlExecutor, workspaceId: Id, asked: readonly Id[]): Promise<Unit[]> {
  const ids = [...new Set(asked)];
  const units = await loadUnits(tx, 't.workspace_id = :ws AND t.id IN (SELECT value FROM json_each(:ids))', { ws: workspaceId, ids: JSON.stringify(ids) });
  const found = new Set(units.flatMap((u) => u.rows.filter((r) => r.picked === 1).map((r) => r.id)));
  const missing = ids.find((id) => !found.has(id));
  if (missing !== undefined) throw new DomainError('not_found', { entity: 'transaction', id: missing });
  return units;
}

async function select(tx: SqlExecutor, deps: Pick<CoreDeps, 'clock'>, workspaceId: Id, selection: BulkSelection): Promise<Unit[]> {
  if ('ids' in selection) return loadByIds(tx, workspaceId, selection.ids);
  const { where, params } = compileFilter(selection.filter, { workspaceId, clock: await spaceClock(tx, deps.clock, workspaceId) });
  const units = await loadUnits(tx, where, params);
  if (selection.except === undefined || selection.except.length === 0) return units;
  const except = new Set(selection.except);
  return units.filter((u) => !u.rows.some((r) => except.has(r.id)));
}

// ── Qué cambia ───────────────────────────────────────────────────────────────────────

type Wanted = Readonly<Record<Id, FieldValue | null>>;
export interface FieldWrite {
  id: Id;
  fieldId: Id;
  old: FieldValue | null;
  value: FieldValue | null;
}
export interface Plan {
  result: BulkChangeResult;
  writes: FieldWrite[];
  /** Los que cambian, con el id que se pidió. */
  changedIds: Id[];
}

/** ¿Va este valor en un movimiento de este tipo? Una transferencia no es ni gasto ni ingreso: no lleva categoría. */
function applies(ws: WorkspaceContext, kind: TxKind, fieldId: Id, value: FieldValue): boolean {
  const field = ws.fields.get(fieldId);
  const side = kind === 'income' ? 'in' : kind === 'expense' ? 'out' : null;
  if (field === undefined || (field.role === 'category' && side === null)) return false;
  const fits = (to: string) => to === 'both' || to === side;
  return fits(field.applies_to) && (value.type !== 'list' || fits(ws.options.get(value.optionId)?.applies_to ?? 'both'));
}

async function valuesOf(tx: SqlExecutor, ids: readonly Id[], fieldIds: readonly Id[]): Promise<Map<Id, FieldValues>> {
  if (ids.length === 0 || fieldIds.length === 0) return new Map();
  return groupFieldValues(
    await tx.all<FieldValueRecord>(
      `SELECT ${selectColumns('transaction_field_values', 'v')} FROM json_each(?) j
       CROSS JOIN transaction_field_values v ON v.transaction_id = j.value AND v.field_id IN (SELECT value FROM json_each(?))`,
      [JSON.stringify(ids), JSON.stringify(fieldIds)],
    ),
  );
}

async function planChange(
  tx: SqlExecutor,
  ws: WorkspaceContext,
  units: readonly Unit[],
  wantedOf: (row: Row) => Wanted,
  opts: { include?: ReadonlyArray<'reconciled'>; touchedLater?: (row: Row) => boolean; checkApplies: boolean },
): Promise<Plan> {
  const wanted = units.map((u) => u.rows.map(wantedOf));
  const fieldIds = [...new Set(wanted.flat().flatMap((w) => Object.keys(w)))];
  const values = await valuesOf(tx, units.flatMap((u) => u.rows.map((r) => r.id)), fieldIds);
  const result: BulkChangeResult = { matched: units.length, changed: 0, unchanged: 0, totalMinor: 0, inMinor: 0, outMinor: 0, skipped: [] };
  const skipped = new Map<BulkSkipReason, BulkSkip>();
  const writes: FieldWrite[] = [];
  const changedIds: Id[] = [];

  const reasonFor = (u: Unit, changes: readonly FieldWrite[]): BulkSkipReason | null => {
    const row = u.rows[0]!;
    if (row.status !== 'active') return 'voided';
    if (ws.closedThrough !== null && row.date <= ws.closedThrough) return 'period_closed';
    if (u.rows.some((r) => r.invoiced)) return 'invoiced';
    if (u.rows.some((r) => r.reconciled) && opts.include?.includes('reconciled') !== true) return 'reconciled';
    if (opts.checkApplies && changes.some((w) => w.value !== null && !applies(ws, row.kind, w.fieldId, w.value))) return 'not_applicable';
    if (opts.touchedLater !== undefined && u.rows.some(opts.touchedLater)) return 'changed_later';
    return null;
  };

  for (const [i, u] of units.entries()) {
    const changes: FieldWrite[] = [];
    for (const [j, row] of u.rows.entries()) {
      for (const [fieldId, value] of Object.entries(wanted[i]![j]!)) {
        const old = values.get(row.id)?.[fieldId] ?? null;
        if (!fieldValueEquals(old, value)) changes.push({ id: row.id, fieldId, old, value });
      }
    }
    const { kind, amount_minor: amount } = u.rows[0]!;
    const reason = changes.length === 0 && opts.touchedLater?.(u.rows[0]!) !== true ? 'unchanged' : reasonFor(u, changes);
    if (reason === 'unchanged') {
      result.unchanged += 1;
    } else if (reason !== null) {
      const skip = skipped.get(reason) ?? { reason, count: 0, totalMinor: 0, ids: [] };
      skipped.set(reason, skip);
      skip.count += 1;
      skip.totalMinor = Money.add(skip.totalMinor, Number(amount));
      skip.ids.push(u.id);
    } else {
      result.changed += 1;
      result.totalMinor = Money.add(result.totalMinor, Number(amount));
      if (kind === 'income') result.inMinor = Money.add(result.inMinor, Number(amount));
      if (kind === 'expense') result.outMinor = Money.add(result.outMinor, Number(amount));
      writes.push(...changes);
      changedIds.push(u.id);
    }
  }
  result.skipped = SKIP_ORDER.flatMap((r) => skipped.get(r) ?? []);
  return { result, writes, changedIds };
}

/** El mismo plan que `reclassify` para unos movimientos, dentro de la unidad de trabajo de otro servicio. */
export async function planValues(tx: SqlExecutor, ws: WorkspaceContext, ids: readonly Id[], set: Wanted): Promise<Plan> {
  assertValues(ws, set);
  // Quien contesta por un movimiento conciliado no cambia nada de lo que dijo el banco.
  return planChange(tx, ws, await loadByIds(tx, ws.workspace.id, ids), () => set, { include: ['reconciled'], checkApplies: true });
}

/** Escribe los valores: una sentencia por campo y valor distinto, sean cuantos sean los movimientos. */
export async function writeValues(ctx: Pick<UowCtx, 'tx' | 'clock' | 'touch'>, writes: readonly FieldWrite[]): Promise<void> {
  const groups = new Map<string, { fieldId: Id; value: FieldValue | null; ids: Id[] }>();
  for (const w of writes) {
    const key = JSON.stringify([w.fieldId, w.value]);
    const g = groups.get(key);
    if (g === undefined) groups.set(key, { fieldId: w.fieldId, value: w.value, ids: [w.id] });
    else g.ids.push(w.id);
  }
  const steps: SqlStep[] = [...groups.values()].map(({ fieldId, value, ids }) => {
    if (value === null) {
      return { sql: 'DELETE FROM transaction_field_values WHERE field_id = ? AND transaction_id IN (SELECT value FROM json_each(?))', params: [fieldId, JSON.stringify(ids)] };
    }
    const [, ...rest] = recordValues('transaction_field_values', fieldValueToRecord('', fieldId, value));
    return {
      sql: `${insertSql('transaction_field_values').replace(/VALUES[\s\S]*$/, '')}
        SELECT value, ${rest.map(() => '?').join(', ')} FROM json_each(?) WHERE true
        ON CONFLICT (transaction_id, field_id) DO UPDATE SET value_text = excluded.value_text, value_number = excluded.value_number,
          value_date = excluded.value_date, value_option_id = excluded.value_option_id, value_bool = excluded.value_bool`,
      params: [...rest, JSON.stringify(ids)],
    };
  });
  steps.push({
    sql: 'UPDATE transactions SET updated_at = ? WHERE id IN (SELECT value FROM json_each(?))',
    params: [ctx.clock.now().toISOString(), JSON.stringify([...new Set(writes.map((w) => w.id))])],
  });
  for (let i = 0; i < steps.length; i += STEPS_PER_TRIP) await runSeries(ctx.tx, steps.slice(i, i + STEPS_PER_TRIP));
  ctx.touch('transactions', 'transaction_field_values');
}

async function save(ctx: UowCtx, ws: WorkspaceContext, plan: Plan, message: string, params: Record<string, unknown>): Promise<void> {
  if (plan.writes.length === 0) return;
  await writeValues(ctx, plan.writes);
  await syncVoucherWrites(ctx, ws, plan.writes);
  await ctx.audit.record(ctx.tx, {
    workspaceId: ws.workspace.id,
    action: 'edit',
    entityType: 'transaction',
    entityId: null,
    accountId: null,
    batchId: null,
    message,
    params: { count: plan.result.changed, sumMinor: plan.result.totalMinor, ...params },
    changes: plan.writes.map((w) => ({ entityId: w.id, path: `field:${w.fieldId}`, old: w.old, new: w.value })),
  });
}

/** Lo que se puso, con las palabras del libro: «Categoría: Luz». Vacío es «—». */
function describe(ws: WorkspaceContext, set: Wanted): string {
  const text = (v: FieldValue | null): string =>
    v === null ? '—' : v.type === 'list' ? (ws.options.get(v.optionId)?.label ?? '—') : v.type === 'bool' ? (v.value ? '✓' : '✗') : String(v.value);
  return Object.entries(set).map(([id, v]) => `${ws.fields.get(id)?.label ?? ''}: ${text(v)}`).join(' · ');
}

/** Una opción que se fusionó con otra ya no se usa: vale la que quedó. */
function followMerge(options: ReadonlyMap<Id, FieldOptionRecord>, value: FieldValue | null): FieldValue | null {
  if (value === null || value.type !== 'list') return value;
  let id = value.optionId;
  for (let hops = 0; hops < 20; hops++) {
    const next = options.get(id)?.merged_into_id;
    if (next === null || next === undefined) break;
    id = next;
  }
  return { type: 'list', optionId: id };
}

/** Valor de una línea del historial. Las fusiones guardan solo el id de la opción. */
function historyValue(json: string | null): FieldValue | null {
  const v = json === null ? null : (JSON.parse(json) as FieldValue | string | null);
  return typeof v === 'string' ? { type: 'list', optionId: v } : v;
}

// ── Servicio ─────────────────────────────────────────────────────────────────────────

export function createBulkService(deps: CoreDeps): BulkService {
  return {
    async reclassify(input) {
      const asked = normalizeValues(input.set);
      const plan = async (tx: SqlExecutor) => {
        const ws = await loadWorkspaceContext(tx, input.workspaceId);
        const set = canonicalVouchers(ws, asked);
        assertValues(ws, set);
        const units = await select(tx, deps, input.workspaceId, input.select);
        return { ws, set, plan: await planChange(tx, ws, units, () => set, { ...(input.include ? { include: input.include } : {}), checkApplies: true }) };
      };
      if (input.dryRun === true) return { value: (await readTx(deps, plan)).plan.result, warnings: [], auditActionId: null };
      return mutate(deps, input.workspaceId, 'bulk.reclassify', async (ctx) => {
        const { ws, set, plan: p } = await plan(ctx.tx);
        await save(ctx, ws, p, MESSAGE.set, { what: describe(ws, set) });
        return p.result;
      });
    },

    async revert(actionId) {
      const action = await deps.driver.get<{ workspace_id: Id | null; message: string; params: string | null }>(
        'SELECT workspace_id, message, params FROM audit_log WHERE id = ?',
        [actionId],
      );
      const workspaceId = action?.workspace_id ?? null;
      if (action === undefined || workspaceId === null || (action.message !== MESSAGE.set && action.message !== MESSAGE.revert)) {
        throw new DomainError('not_found', { entity: 'bulk', id: actionId });
      }
      const what = (JSON.parse(action.params ?? '{}') as { what?: unknown }).what;
      return mutate(deps, workspaceId, 'bulk.revert', async (ctx) => {
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        const lines = await ctx.tx.all<{ entity_id: Id; path: string; old_value: string | null; later: 0 | 1 }>(
          `SELECT m.entity_id, m.path, m.old_value, EXISTS (
             SELECT 1 FROM audit_log_changes c JOIN audit_chain k ON k.action_id = c.action_id
             WHERE c.entity_id = m.entity_id AND c.path = m.path AND k.scope = :ws
               AND k.pos > (SELECT pos FROM audit_chain WHERE action_id = :action)) AS later
           FROM audit_log_changes m WHERE m.action_id = :action ORDER BY m.ord`,
          { ws: workspaceId, action: actionId },
        );
        const before = new Map<Id, Record<Id, FieldValue | null>>();
        const later = new Set<Id>();
        for (const l of lines) {
          const wanted = before.get(l.entity_id) ?? {};
          before.set(l.entity_id, wanted);
          wanted[l.path.slice('field:'.length)] = followMerge(ws.options, historyValue(l.old_value));
          if (l.later) later.add(l.entity_id);
        }
        const units = await loadByIds(ctx.tx, workspaceId, [...before.keys()]);
        // Lo conciliado entra: su categoría ya se cambió con este mismo bloque.
        const p = await planChange(ctx.tx, ws, units, (r) => before.get(r.id) ?? {}, { include: ['reconciled'], touchedLater: (r) => later.has(r.id), checkApplies: false });
        await save(ctx, ws, p, MESSAGE.revert, { reverts: actionId, ...(typeof what === 'string' ? { what } : {}) });
        return p.result;
      });
    },

    async similar(transactionId, fieldId) {
      return readTx(deps, async (tx) => {
        const row = await tx.get<{ workspace_id: Id; kind: TxKind; description: string }>('SELECT workspace_id, kind, description FROM transactions WHERE id = ?', [transactionId]);
        if (row === undefined) throw new DomainError('not_found', { entity: 'transaction', id: transactionId });
        if (row.kind !== 'income' && row.kind !== 'expense') return null;
        const ws = await loadWorkspaceContext(tx, row.workspace_id);
        const contactField = [...ws.fields.values()].find((f) => f.role === 'contact' && f.id !== fieldId)?.id;
        const own = (await valuesOf(tx, [transactionId], [fieldId, ...(contactField ? [contactField] : [])])).get(transactionId) ?? {};
        const value = own[fieldId];
        if (value === undefined) return null;
        const last = await tx.get<{ old_value: string | null }>(
          `SELECT c.old_value FROM audit_log_changes c JOIN audit_log a ON a.id = c.action_id
           WHERE c.entity_id = ? AND c.path = ? ORDER BY a.at DESC, a.id DESC LIMIT 1`,
          [transactionId, `field:${fieldId}`],
        );
        const previous = historyValue(last?.old_value ?? null);

        const contact = contactField === undefined ? undefined : own[contactField];
        const base = { ws: row.workspace_id, kind: row.kind, id: transactionId };
        const same = "t.workspace_id = :ws AND t.status = 'active' AND t.kind = :kind AND t.id <> :id";
        const by = contact?.type === 'list' ? 'contact' : 'description';
        const description = normalizeSearch(row.description);
        const ids =
          contact?.type === 'list'
            ? await tx.all<{ id: Id; description: string }>(
                `SELECT t.id, t.description FROM transaction_field_values v CROSS JOIN transactions t ON t.id = v.transaction_id
                 WHERE v.field_id = :contact AND v.value_option_id = :option AND ${same}`,
                { ...base, contact: contactField!, option: contact.optionId },
              )
            : (
                await tx.all<{ id: Id; description: string }>(
                  `SELECT t.id, t.description FROM transactions t WHERE ${same} AND t.search_text LIKE :text ESCAPE '\\'`,
                  { ...base, text: `${escapeLike(description)}%` },
                )
              ).filter((r) => normalizeSearch(r.description) === description);
        const current = await valuesOf(tx, ids.map((r) => r.id), [fieldId]);
        const candidates = ids.map((r) => r.id).filter((id) => {
          const now = current.get(id)?.[fieldId] ?? null;
          return now === null || fieldValueEquals(now, previous);
        });
        if (candidates.length === 0) return null;
        const units = await loadByIds(tx, row.workspace_id, candidates);
        const { result, changedIds } = await planChange(tx, ws, units, () => ({ [fieldId]: value }), { checkApplies: true });
        if (changedIds.length === 0) return null;
        const label = contact?.type === 'list' ? (ws.options.get(contact.optionId)?.label ?? '') : row.description;
        return { by, label, ids: changedIds, totalMinor: result.totalMinor };
      });
    },
  };
}
