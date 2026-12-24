// Lectura y escritura de deudas que comparten deudas, fijos y la guarda de vínculos (movement-guard.ts). Interno: la
// interfaz usa el servicio (debts.ts).
import { DomainError } from '../errors';
import { debtCleared, invoicePaid } from '../facts';
import { planLinks, settleLedger, type LedgerCharge, type LedgerPayment, type Settlement } from '../invoice-math';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type DebtRecord } from '../sql/rows';
import type { Debt, DebtEntry, DebtSide, DebtSummary, Id, IsoDate, Minor, TaxAmount } from '../types';
import type { UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { loadContact, sameContactSql } from './contact-store';
import type { DebtTotals } from './debts';
import { localDay, marks, requireSchedule, skipIdleDates } from './schedule-store';

// Alias fijos en todas las consultas: d = debts, e = debt_entries, t = transactions (LEFT JOIN).
export const COUNTS = `(e.voided_at IS NULL AND (e.transaction_id IS NULL OR (t.status = 'active'
  AND t.direction = CASE WHEN (d.side = 'owe') = (e.kind = 'charge') THEN 'in' ELSE 'out' END)))`;
/** Lo retenido en un pago: no pasó por la cuenta y también salda. */
export const WITHHELD = `COALESCE((SELECT SUM(x.amount_minor) FROM transaction_taxes x JOIN taxes k ON k.id = x.tax_id
  WHERE x.transaction_id = t.id AND k.kind = 'withholding'), 0)`;
export const AMOUNT = `(CASE WHEN t.id IS NULL THEN e.amount_minor WHEN e.amount_minor IS NULL THEN t.amount_minor + ${WITHHELD}
  ELSE MIN(e.amount_minor, t.amount_minor + ${WITHHELD}) END)`;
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

/** Una deuda por dentro: cada cargo activo, cada abono y a qué fue. */
export interface DebtLedger {
  debtId: Id;
  side: DebtSide;
  name: string;
  /** El que manda si se fundió en otro. */
  contactId: Id | null;
  settledAs: Debt['settledAs'];
  settledAt: Debt['settledAt'];
  charges: Array<LedgerCharge & { dueDate: IsoDate | null; note: string; invoiceNumber: number | null; /** El préstamo que salió de una cuenta. null: fiado o facturado. */ transactionId: Id | null }>;
  payments: Array<LedgerPayment & { transactionId: Id | null; note: string; creditNote: { id: Id; number: number | null } | null }>;
  settlement: Settlement;
}

/** Lo que falta de una libreta y, de eso, lo vencido. Cada factura con su fecha; lo demás, con la de la deuda. */
export interface DebtDues {
  pendingMinor: Minor;
  overdueMinor: Minor;
  /** Lo que vence antes de lo que falta; si ya pasó, desde cuándo se espera. */
  nextDueDate: IsoDate | null;
}
/** La única definición de «vencido»: por persona, por deuda y en los totales. */
export function duesOf(l: DebtLedger | undefined, today: IsoDate): DebtDues {
  const out: DebtDues = { pendingMinor: 0, overdueMinor: 0, nextDueDate: null };
  for (const c of l?.charges ?? []) {
    const left = l!.settlement.pending.get(c.id) ?? 0;
    if (left === 0) continue;
    out.pendingMinor = Money.add(out.pendingMinor, left);
    if (c.dueDate === null) continue;
    if (c.dueDate < today) out.overdueMinor = Money.add(out.overdueMinor, left);
    if (out.nextDueDate === null || c.dueDate < out.nextDueDate) out.nextDueDate = c.dueDate;
  }
  return out;
}

/** Una deuda como se enseña: con lo que ya venció y lo próximo que vence. Cerrada, nada. */
export interface DebtStatus extends DebtSummary {
  overdueMinor: Minor;
  nextDueDate: IsoDate | null;
}
/** Abiertas primero, por lo que vence antes; luego las cerradas. `open`: las libretas abiertas, si quien llama ya las trajo. */
export async function loadDebtStatus(tx: SqlExecutor, where: Parameters<typeof loadDebts>[1], today: IsoDate, open?: ReadonlyMap<Id, DebtLedger>): Promise<DebtStatus[]> {
  const debts = await loadDebts(tx, where);
  const ledgers = open ?? await loadLedgers(tx, 'ids' in where ? { debtIds: where.ids } : { workspaceId: where.workspaceId }, { open: true, ...('ids' in where || where.side === undefined ? {} : { side: where.side }) });
  const rank = (d: DebtStatus): string => (d.settledAt !== null ? '~~' : (d.nextDueDate ?? '~'));
  return debts
    .map((d): DebtStatus => {
      const { overdueMinor, nextDueDate } = duesOf(ledgers.get(d.id), today);
      return { ...d, overdueMinor, nextDueDate };
    })
    .sort((a, b) => (rank(a) < rank(b) ? -1 : rank(a) > rank(b) ? 1 : 0));
}

/** El reparto de unas deudas, en una consulta. Con `withInvoices`, solo las que tienen alguna factura emitida; con `open`, las que siguen abiertas. */
export async function loadLedgers(
  tx: SqlExecutor,
  where: { workspaceId: Id } | { debtIds: readonly Id[] },
  opts: { withInvoices?: boolean; open?: boolean; side?: DebtSide } = {},
): Promise<Map<Id, DebtLedger>> {
  const rows = await tx.all<{
    debt_id: Id; side: string; name: string; contact: Id | null; settled_as: string | null; settled_at: string | null; debt_due: IsoDate | null; id: Id; kind: string; amount: number; date: IsoDate;
    created_at: string; note: string; transaction_id: Id | null; invoice_id: Id | null; invoice_number: number | null; due_date: IsoDate | null; links: string;
  }>(
    `SELECT d.id AS debt_id, d.side, d.name, COALESCE((SELECT o.merged_into_id FROM field_options o WHERE o.id = d.contact_option_id), d.contact_option_id) AS contact, d.settled_as, d.settled_at, d.due_date AS debt_due, e.id, e.kind, ${AMOUNT} AS amount,
       COALESCE(t.date, e.date) AS date, e.created_at, e.note, e.transaction_id, i.id AS invoice_id, i.number AS invoice_number, i.due_date,
       (SELECT json_group_array(json_object('invoiceId', p.invoice_id, 'amountMinor', p.amount_minor)) FROM invoice_payments p WHERE p.debt_entry_id = e.id) AS links
     FROM debts d JOIN debt_entries e ON e.debt_id = d.id LEFT JOIN transactions t ON t.id = e.transaction_id
     LEFT JOIN invoices i ON i.debt_entry_id = e.id
     WHERE ${'workspaceId' in where ? 'd.workspace_id = :ws' : 'd.id IN (SELECT value FROM json_each(:ids))'} AND ${COUNTS}
       ${opts.open === true ? 'AND d.settled_at IS NULL' : ''} ${opts.side === undefined ? '' : 'AND d.side = :side'}
       ${opts.withInvoices === true ? "AND d.id IN (SELECT x.debt_id FROM invoices n JOIN debt_entries x ON x.id = n.debt_entry_id WHERE n.workspace_id = d.workspace_id AND n.status = 'issued')" : ''}
     ORDER BY d.id, date, e.created_at, e.id`,
    { ...('workspaceId' in where ? { ws: where.workspaceId } : { ids: JSON.stringify(where.debtIds) }), ...(opts.side === undefined ? {} : { side: opts.side }) },
  );
  const out = new Map<Id, DebtLedger>();
  for (const r of rows) {
    let l = out.get(r.debt_id);
    if (l === undefined) {
      l = { debtId: r.debt_id, side: r.side as DebtSide, name: r.name, contactId: r.contact, settledAs: r.settled_as as Debt['settledAs'], settledAt: r.settled_at, charges: [], payments: [], settlement: { applications: [], pending: new Map(), creditMinor: 0 } };
      out.set(r.debt_id, l);
    }
    const common = { id: r.id, date: r.date, createdAt: r.created_at, amountMinor: Number(r.amount) };
    if (r.kind === 'charge') l.charges.push({ ...common, invoiceId: r.invoice_id, invoiceNumber: r.invoice_number === null ? null : Number(r.invoice_number), dueDate: r.invoice_id === null ? r.debt_due : r.due_date, note: r.note, transactionId: r.transaction_id });
    else l.payments.push({ ...common, links: JSON.parse(r.links) as LedgerPayment['links'], transactionId: r.transaction_id, note: r.note, creditNote: r.invoice_id === null ? null : { id: r.invoice_id, number: r.invoice_number === null ? null : Number(r.invoice_number) } });
  }
  for (const l of out.values()) l.settlement = settleLedger(l.charges, l.payments);
  return out;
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
  /** Solo en cargos sin movimiento. */
  taxes?: readonly TaxAmount[];
  /** En un abono: a qué facturas va primero, y cuánto como mucho a cada una. Lo que sobre, a lo más viejo. */
  invoices?: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }>;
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
  const taxes = entries.flatMap((e, i) => (e.taxes ?? []).map((x) => ({ debt_entry_id: records[i]!.id, tax_id: x.taxId, base_minor: x.baseMinor, amount_minor: x.amountMinor })));
  if (taxes.length > 0) {
    await ctx.tx.runMany(insertSql('debt_entry_taxes'), taxes.map((x) => recordValues('debt_entry_taxes', x)));
    ctx.touch('debt_entry_taxes');
  }
  const links = await linkPayments(ctx, entries.flatMap((e, i) => (e.kind === 'payment' ? [{ id: records[i]!.id, debtId: e.debtId, invoices: e.invoices ?? [] }] : [])), at);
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
        ...(e.taxes && e.taxes.length > 0 ? { taxes: e.taxes } : {}),
        ...(links.has(records[i]!.id) ? { invoices: links.get(records[i]!.id) } : {}),
      },
    })),
  };
}

/**
 * Deja escrito a qué facturas va cada abono nuevo: las pedidas y, con lo que sobre, las más viejas. Si no se guardara,
 * un fiado anotado mañana con fecha de ayer cambiaría qué factura quedó cobrada.
 */
async function linkPayments(
  ctx: UowCtx,
  payments: ReadonlyArray<{ id: Id; debtId: Id; invoices: ReadonlyArray<{ invoiceId: Id; amountMinor: Minor }> }>,
  at: string,
): Promise<Map<Id, Array<{ invoiceId: Id; amountMinor: Minor }>>> {
  const out = new Map<Id, Array<{ invoiceId: Id; amountMinor: Minor }>>();
  if (payments.length === 0) return out;
  const ledgers = await loadLedgers(ctx.tx, { debtIds: [...new Set(payments.map((p) => p.debtId))] }, { withInvoices: true });
  for (const [debtId, ledger] of ledgers) {
    const mine = payments.filter((p) => p.debtId === debtId);
    const known = ledger.payments.filter((p) => !mine.some((m) => m.id === p.id));
    const before = settleLedger(ledger.charges, known).pending;
    for (const m of mine) {
      const payment = ledger.payments.find((p) => p.id === m.id);
      if (payment === undefined) continue; // su movimiento no cuenta
      const planned = planLinks(ledger.charges, [...known, { ...payment, links: m.invoices }], m.id);
      known.push({ ...payment, links: planned });
      if (planned.length > 0) out.set(m.id, planned);
    }
    // Sin movimiento es una nota de crédito: la baja, pero nadie la pagó.
    if (!mine.some((m) => known.some((p) => p.id === m.id && p.transactionId !== null))) continue;
    const { pending } = settleLedger(ledger.charges, known);
    for (const c of ledger.charges) if (c.invoiceId !== null) ctx.fact(invoicePaid({ id: c.invoiceId, number: c.invoiceNumber }, before.get(c.id) ?? 0, pending.get(c.id) ?? 0));
  }
  const rows = [...out].flatMap(([id, links]) => links.map((l) => ({ invoice_id: l.invoiceId, debt_entry_id: id, amount_minor: l.amountMinor, created_at: at })));
  if (rows.length > 0) {
    await ctx.tx.runMany(insertSql('invoice_payments'), rows.map((r) => recordValues('invoice_payments', r)));
    ctx.touch('invoice_payments');
  }
  return out;
}

/** La ÚNICA cifra de «te deben» y «debes» (docs/ARCHITECTURE.md 3.14). */
export async function debtTotals(tx: SqlExecutor, workspaceId: Id, opts: { contactId?: Id } = {}): Promise<DebtTotals> {
  const rows = await tx.all<{ side: string; above: number; below: number }>(
    `SELECT side, SUM(MAX(b, 0)) AS above, SUM(MAX(-b, 0)) AS below FROM (
       SELECT d.side AS side, COALESCE(SUM(CASE WHEN ${COUNTS} THEN CASE e.kind WHEN 'charge' THEN 1 ELSE -1 END * ${AMOUNT} END), 0) AS b
       FROM debts d LEFT JOIN debt_entries e ON e.debt_id = d.id LEFT JOIN transactions t ON t.id = e.transaction_id
       WHERE d.workspace_id = :ws AND d.settled_at IS NULL${opts.contactId === undefined ? '' : ` AND d.contact_option_id IN ${sameContactSql('contact')}`}
       GROUP BY d.id
     ) GROUP BY side`,
    { ws: workspaceId, ...(opts.contactId === undefined ? {} : { contact: opts.contactId }) },
  );
  const of = (side: DebtSide) => rows.find((r) => r.side === side);
  return {
    owedMinor: Number(of('owed')?.above ?? 0),
    oweMinor: Number(of('owe')?.above ?? 0),
    owedCreditMinor: Number(of('owed')?.below ?? 0),
    oweCreditMinor: Number(of('owe')?.below ?? 0),
  };
}

/** Anota el hecho si con esto quedó en cero. Se nombra a la persona; sin ella, o si aún falta otra de ese lado, la deuda. */
export async function noteDebtCleared(ctx: UowCtx, after: DebtSummary, before: Pick<DebtSummary, 'balanceMinor' | 'paidMinor'>): Promise<void> {
  const fact = debtCleared(after, before, after);
  if (fact?.fact !== 'debt_cleared') return;
  const who = after.contactId === null ? null : await loadContact(ctx.tx, after.contactId);
  if (who === null) return ctx.fact(fact);
  const all = await debtTotals(ctx.tx, after.workspaceId, { contactId: who.id });
  const owed = after.side === 'owed';
  if ((owed ? all.owedMinor : all.oweMinor) > 0) return ctx.fact({ ...fact, rest: true });
  // Al nombrar a la persona, el saldo a favor puede venir de otra de sus cuentas.
  const credit = (owed ? all.owedCreditMinor : all.oweCreditMinor) > 0;
  ctx.fact({ ...fact, name: who.name, ...(credit ? { credit: true } : {}) });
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
