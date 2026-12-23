// Lectura y escritura de deudas que comparten deudas, fijos y la guarda de vínculos (movement-guard.ts). Interno: la
// interfaz usa el servicio (debts.ts).
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type DebtRecord } from '../sql/rows';
import type { Debt, DebtEntry, DebtSide, DebtSummary, Id, IsoDate, Minor } from '../types';
import type { UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { localDay, marks, requireSchedule, skipIdleDates } from './schedule-store';

// Alias fijos en todas las consultas: d = debts, e = debt_entries, t = transactions (LEFT JOIN).
export const COUNTS = `(e.voided_at IS NULL AND (e.transaction_id IS NULL OR (t.status = 'active'
  AND t.direction = CASE WHEN (d.side = 'owe') = (e.kind = 'charge') THEN 'in' ELSE 'out' END)))`;
export const AMOUNT = `(CASE WHEN t.id IS NULL THEN e.amount_minor WHEN e.amount_minor IS NULL THEN t.amount_minor
  ELSE MIN(e.amount_minor, t.amount_minor) END)`;

type DebtRow = DebtRecord & { charged: number | null; paid: number | null; last_date: string | null; schedule_ids: string };

export async function loadDebts(
  tx: SqlExecutor,
  where: { workspaceId: Id; includeSettled: boolean; side?: DebtSide } | { ids: readonly Id[] },
): Promise<DebtSummary[]> {
  const conds: string[] = [];
  const params: string[] = [];
  if ('ids' in where) {
    conds.push(`d.id IN (${marks(where.ids.length)})`);
    params.push(...where.ids);
  } else {
    conds.push('d.workspace_id = ?');
    params.push(where.workspaceId);
    if (!where.includeSettled) conds.push('d.settled_at IS NULL');
    if (where.side !== undefined) {
      conds.push('d.side = ?');
      params.push(where.side);
    }
  }
  const rows = await tx.all<DebtRow>(
    `SELECT ${selectColumns('debts', 'd')},
       SUM(CASE WHEN e.kind = 'charge' AND ${COUNTS} THEN ${AMOUNT} END) AS charged,
       SUM(CASE WHEN e.kind = 'payment' AND ${COUNTS} THEN ${AMOUNT} END) AS paid,
       MAX(CASE WHEN ${COUNTS} THEN COALESCE(t.date, e.date) END) AS last_date,
       (SELECT json_group_array(s.id) FROM (SELECT id FROM schedules WHERE debt_id = d.id AND ended_at IS NULL ORDER BY created_at, id) s) AS schedule_ids
     FROM debts d
     LEFT JOIN debt_entries e ON e.debt_id = d.id
     LEFT JOIN transactions t ON t.id = e.transaction_id
     WHERE ${conds.join(' AND ')}
     GROUP BY d.id
     ORDER BY d.settled_at IS NOT NULL, d.due_date IS NULL, d.due_date, d.name COLLATE NOCASE, d.id`,
    params,
  );
  return rows.map((r) => {
    const chargedMinor = Number(r.charged ?? 0);
    const paidMinor = Number(r.paid ?? 0);
    return {
      ...toDebt(r),
      chargedMinor,
      paidMinor,
      balanceMinor: Money.sub(chargedMinor, paidMinor),
      lastEntryDate: r.last_date,
      scheduleIds: JSON.parse(r.schedule_ids) as Id[],
    };
  });
}

function toDebt(r: DebtRecord): Debt {
  return {
    id: r.id,
    workspaceId: r.workspace_id,
    side: r.side as DebtSide,
    name: r.name,
    notes: r.notes,
    dueDate: r.due_date,
    settledAt: r.settled_at,
    settledAs: r.settled_as as Debt['settledAs'],
    contactId: r.contact_option_id,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export async function requireDebt(tx: SqlExecutor, id: Id): Promise<DebtSummary> {
  const [debt] = await loadDebts(tx, { ids: [id] });
  if (!debt) throw new DomainError('not_found', { entity: 'debt', id });
  return debt;
}

export interface NewDebtEntry {
  debtId: Id;
  kind: DebtEntry['kind'];
  /** null: lo que diga el movimiento. */
  amountMinor: Minor | null;
  date: IsoDate;
  note: string;
  transactionId: Id | null;
  /** Solo sin movimiento: con él, la categoría es la suya. */
  categoryOptionId?: Id | null;
}

/** Inserta líneas ya validadas dentro de la transacción de quien llama. Devuelve sus líneas de historial. */
export async function insertDebtEntries(ctx: UowCtx, entries: readonly NewDebtEntry[]): Promise<{ ids: Id[]; changes: AuditRecordInput['changes'] }> {
  if (entries.length === 0) return { ids: [], changes: [] };
  const at = ctx.clock.now().toISOString();
  const records = entries.map((e) => ({
    id: ctx.ids.next(),
    debt_id: e.debtId,
    kind: e.kind,
    amount_minor: e.amountMinor,
    date: e.date,
    note: e.note,
    transaction_id: e.transactionId,
    voided_at: null,
    created_at: at,
    category_option_id: e.categoryOptionId ?? null,
  }));
  await ctx.tx.runMany(insertSql('debt_entries'), records.map((r) => recordValues('debt_entries', r)));
  ctx.touch('debt_entries');
  return {
    ids: records.map((r) => r.id),
    changes: entries.map((e, i) => ({
      entityId: e.debtId,
      path: `entry:${records[i]!.id}`,
      new: {
        kind: e.kind,
        amountMinor: e.amountMinor,
        date: e.date,
        note: e.note,
        transactionId: e.transactionId,
        ...(e.categoryOptionId ? { categoryOptionId: e.categoryOptionId } : {}),
      },
    })),
  };
}

/** Avisa si con lo que se acaba de abonar la deuda quedó por debajo de cero. */
export function warnOverpaid(ctx: UowCtx, debt: DebtSummary): void {
  if (debt.balanceMinor < 0) ctx.warn({ code: 'debt_overpaid', debtId: debt.id, balanceMinor: debt.balanceMinor });
}

/**
 * Abre otra vez una deuda cerrada y pone en marcha los fijos que terminó ese cierre. Sin historial: devuelve sus
 * líneas para la acción de quien llama (reabrir a mano, o anular el pago que la había saldado).
 */
export async function reopenDebt(ctx: UowCtx, debt: DebtSummary): Promise<{ scheduleIds: Id[]; changes: AuditRecordInput['changes'] }> {
  if (debt.settledAt === null) throw new DomainError('debt_not_settled', { debtId: debt.id });
  const now = ctx.clock.now().toISOString();
  await ctx.tx.run('UPDATE debts SET settled_at = NULL, settled_as = NULL, updated_at = ? WHERE id = ?', [now, debt.id]);
  ctx.touch('debts');
  const ended = await ctx.tx.all<{ id: string }>('SELECT id FROM schedules WHERE debt_id = ? AND ended_at = ? ORDER BY created_at, id', [
    debt.id,
    debt.settledAt,
  ]);
  for (const { id: scheduleId } of ended) {
    await ctx.tx.run('UPDATE schedules SET ended_at = NULL, updated_at = ? WHERE id = ?', [now, scheduleId]);
    ctx.touch('schedules');
    // Como al reanudar una pausa: lo que cayó con la deuda cerrada no se reclama ahora.
    await skipIdleDates(ctx, await requireSchedule(ctx.tx, scheduleId), localDay(debt.settledAt), ctx.clock.today());
  }
  return {
    scheduleIds: ended.map((s) => s.id),
    changes: [
      { entityId: debt.id, path: 'settled_as', old: debt.settledAs, new: null },
      ...ended.map((s) => ({ entityId: s.id, path: 'ended_at', old: debt.settledAt, new: null })),
    ],
  };
}
