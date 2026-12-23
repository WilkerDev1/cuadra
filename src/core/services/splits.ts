// Dividir (ARCHITECTURE.md 3.13): una compra que va a varias categorías. Son varios movimientos de la misma cuenta,
// fecha, tipo y concepto con el mismo grupo, y su suma es siempre la del recibo.
//
// - El original se conserva con su número y baja de monto; las demás partes nacen con los suyos. Nunca sale del grupo.
// - Juntar, o quitar una parte, no borra: la que sobra queda anulada con monto 0. Si se vuelve a mencionar, revive.
// - El monto del recibo solo cambia si se pide (`amountMinor`). Fecha, concepto, tipo, anular y restaurar son de la
//   compra entera y viven en transactions.ts; qué es un recibo para quien lee, en receipts.ts.
import { DomainError } from '../errors';
import { assertOpenDates } from '../integrity/period';
import type { SqlExecutor } from '../ports';
import { assertParts, shareOut } from '../split';
import { insertSql, recordValues } from '../sql/rows';
import type { FieldValues, Id, IsoDate, Minor, Mutation, Transaction, TxStatus } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import { diffTransaction, type AuditRecordInput } from './audit';
import {
  asLeg,
  auditParams,
  contributionOf,
  insertRows,
  livePartsOf,
  loadOne,
  snapshot,
  toTransactions,
  workspaceOfTransaction,
  writeEdits,
  type Loaded,
  type PendingRow,
  type SplitDraft,
  type SplitPartInput,
} from './transactions';
import {
  assertAmount,
  assertLeg,
  assertWorkspaceCapacity,
  computeWarnings,
  loadWorkspaceContext,
  normalizeValues,
  presentValues,
  resolveForeignAccounts,
  sumAmountsOrThrow,
  workspaceOfAccount,
  type WorkspaceContext,
} from './validation';

/** Una compra dividida, entera. */
export interface SplitReceipt {
  groupId: Id;
  workspaceId: Id;
  accountId: Id;
  kind: 'income' | 'expense';
  date: IsoDate;
  description: string;
  status: TxStatus;
  totalMinor: Minor;
  /** Por número: la primera es el movimiento original. */
  parts: Transaction[];
}

export interface SplitsService {
  /** Anota una compra ya dividida. Las notas del borrador quedan en la primera parte. */
  createSplit(draft: SplitDraft): Promise<Mutation<SplitReceipt>>;
  /**
   * Divide un movimiento o cambia el reparto de uno dividido (`id`: cualquiera de sus partes). `parts` es el reparto
   * completo: la que no se menciona se junta. `amountMinor` corrige además el total del recibo.
   */
  split(id: Id, input: { parts: readonly SplitPartInput[]; amountMinor?: Minor }): Promise<Mutation<SplitReceipt>>;
  /** Junta todo en el movimiento original, que recupera el monto entero. Si no estaba dividido, no hace nada. */
  unsplit(id: Id): Promise<Mutation<Transaction>>;
  /** El recibo al que pertenece un movimiento, o null si no está dividido. Con esto se deshace un split o un unsplit. */
  splitOf(id: Id): Promise<SplitReceipt | null>;
}

const receiptOf = (groupId: Id, live: Transaction[]): SplitReceipt => {
  const head = live[0]!;
  return {
    groupId,
    workspaceId: head.workspaceId,
    accountId: head.accountId,
    kind: head.kind as 'income' | 'expense',
    date: head.date,
    description: head.description,
    status: head.status,
    totalMinor: sumAmountsOrThrow(live.map((p) => p.amountMinor)),
    parts: live,
  };
};

function assertKind(kind: unknown): void {
  if (kind !== 'income' && kind !== 'expense') throw new DomainError('split_mismatch', { reason: 'kind', kind });
}

/**
 * Lo que impide repartir un movimiento por estar unido a otra cosa: el abono de una deuda y el cumplimiento de un fijo
 * son uno a uno, y una conciliación terminada queda fija. Un viaje. (Pensada para movement-guard.ts.)
 */
export async function assertCanSplit(tx: Pick<SqlExecutor, 'get'>, ids: readonly Id[]): Promise<void> {
  const link = await tx.get<{ debt: string | null; schedule: string | null; statement: string | null }>(
    `SELECT
       (SELECT e.debt_id FROM debt_entries e WHERE e.transaction_id IN (SELECT value FROM json_each(:ids)) AND e.voided_at IS NULL LIMIT 1) AS debt,
       (SELECT o.schedule_id FROM schedule_occurrences o WHERE o.transaction_id IN (SELECT value FROM json_each(:ids)) LIMIT 1) AS schedule,
       (SELECT i.statement_id FROM statement_items i JOIN statements s ON s.id = i.statement_id
         WHERE i.transaction_id IN (SELECT value FROM json_each(:ids)) AND s.status = 'done' LIMIT 1) AS statement`,
    { ids: JSON.stringify(ids) },
  );
  if (!link) return;
  if (link.debt !== null) throw new DomainError('split_mismatch', { reason: 'debt', debtId: link.debt });
  if (link.schedule !== null) throw new DomainError('split_mismatch', { reason: 'schedule', scheduleId: link.schedule });
  if (link.statement !== null) throw new DomainError('movement_reconciled', { statementId: link.statement });
}

const link = (ctx: UowCtx, groupId: Id, ids: readonly Id[]): Promise<unknown> => {
  const at = ctx.clock.now().toISOString();
  ctx.touch('transaction_groups');
  return ctx.tx.runMany(
    insertSql('transaction_groups'),
    ids.map((id) => recordValues('transaction_groups', { transaction_id: id, group_id: groupId, created_at: at })),
  );
};

const merged = (base: FieldValues, part: SplitPartInput): FieldValues => {
  const out = { ...base };
  for (const [fieldId, v] of Object.entries(normalizeValues(part.values))) {
    if (v === null) delete out[fieldId];
    else out[fieldId] = v;
  }
  return out;
};

const notesOf = (part: SplitPartInput, base: string): string => (part.notes === undefined ? base : (part.notes ?? '').trim());

/** Las marcas de una conciliación abierta: las partes comparten la línea del banco del original. */
async function carryStatement(ctx: UowCtx, headId: Id, born: readonly Id[], joined: readonly Id[]): Promise<void> {
  const mark = await ctx.tx.get<{ statement_id: string; line_id: string | null }>('SELECT statement_id, line_id FROM statement_items WHERE transaction_id = ?', [headId]);
  if (!mark) return;
  if (joined.length > 0) await ctx.tx.runMany('DELETE FROM statement_items WHERE transaction_id = ?', joined.map((id) => [id]));
  if (born.length > 0) {
    const at = ctx.clock.now().toISOString();
    await ctx.tx.runMany(
      insertSql('statement_items'),
      born.map((id) => recordValues('statement_items', { transaction_id: id, statement_id: mark.statement_id, line_id: mark.line_id, created_at: at })),
    );
  }
  if (joined.length + born.length > 0) ctx.touch('statement_items');
}

type TaxRow = { transaction_id: string; tax_id: string; base_minor: number; amount_minor: number };

/**
 * Los impuestos del recibo no cambian al repartirlo. Las partes cuyo monto no cambia conservan los suyos; lo demás se
 * reparte por monto entre las que cambian o nacen (si no hay ninguna, entre todas).
 */
async function carryTaxes(ctx: UowCtx, before: readonly Transaction[], live: readonly Transaction[]): Promise<AuditRecordInput['changes']> {
  const ids = [...new Set([...before, ...live].map((t) => t.id))];
  const rows = await ctx.tx.all<TaxRow>(
    'SELECT transaction_id, tax_id, base_minor, amount_minor FROM transaction_taxes WHERE transaction_id IN (SELECT value FROM json_each(?)) ORDER BY tax_id',
    [JSON.stringify(ids)],
  );
  if (rows.length === 0) return [];
  const had = new Map(before.map((t) => [t.id, t.amountMinor]));
  const changed = live.filter((t) => had.get(t.id) !== t.amountMinor);
  const receivers = changed.length > 0 ? changed : live;
  const kept = new Set(changed.length > 0 ? live.filter((t) => !changed.includes(t)).map((t) => t.id) : []);
  const weights = receivers.map((t) => t.amountMinor);
  const pooled = rows.filter((r) => !kept.has(r.transaction_id));
  const next = new Map<string, TaxRow>();
  for (const taxId of new Set(pooled.map((r) => r.tax_id))) {
    const own = pooled.filter((r) => r.tax_id === taxId);
    const base = sumAmountsOrThrow(own.map((r) => Number(r.base_minor)));
    const tax = sumAmountsOrThrow(own.map((r) => Number(r.amount_minor)));
    const amounts = shareOut(tax, weights);
    // Si el impuesto va dentro (base + impuesto = monto), en cada parte también; si no, la base se reparte aparte.
    const inside = base + tax === sumAmountsOrThrow(weights);
    const bases = inside ? weights.map((w, i) => w - amounts[i]!) : shareOut(base, weights);
    receivers.forEach((t, i) => {
      if (bases[i] === 0 && amounts[i] === 0) return;
      next.set(`${t.id}:${taxId}`, { transaction_id: t.id, tax_id: taxId, base_minor: bases[i]!, amount_minor: amounts[i]! });
    });
  }
  const old = new Map(pooled.map((r) => [`${r.transaction_id}:${r.tax_id}`, r]));
  const same = (a: TaxRow | undefined, b: TaxRow | undefined) => a?.base_minor === b?.base_minor && a?.amount_minor === b?.amount_minor;
  const keys = [...new Set([...old.keys(), ...next.keys()])].filter((k) => !same(old.get(k), next.get(k)));
  const gone = keys.flatMap((k) => (old.has(k) ? [old.get(k)!] : []));
  const added = keys.flatMap((k) => (next.has(k) ? [next.get(k)!] : []));
  if (gone.length > 0) await ctx.tx.runMany('DELETE FROM transaction_taxes WHERE transaction_id = ? AND tax_id = ?', gone.map((r) => [r.transaction_id, r.tax_id]));
  if (added.length > 0) await ctx.tx.runMany(insertSql('transaction_taxes'), added.map((r) => recordValues('transaction_taxes', r)));
  if (keys.length > 0) ctx.touch('transaction_taxes');
  const shown = (r: TaxRow | undefined) => (r === undefined ? null : { baseMinor: r.base_minor, amountMinor: r.amount_minor });
  return keys.map((k) => {
    const row = (next.get(k) ?? old.get(k))!;
    return { entityId: row.transaction_id, path: `tax:${row.tax_id}`, old: shown(old.get(k)), new: shown(next.get(k)) };
  });
}

/** Deja el recibo de `loaded` repartido como dicen `parts`. */
async function apply(ctx: UowCtx, ws: WorkspaceContext, loaded: Loaded, parts: readonly SplitPartInput[], totalMinor: Minor | undefined, joining: boolean): Promise<SplitReceipt> {
  const members = loaded.receipt?.members ?? [loaded.tx];
  const head = members[0]!;
  assertKind(head.kind);
  if (loaded.tx.status === 'voided' || head.status === 'voided') throw new DomainError('already_voided', { id: loaded.tx.id });
  const live = livePartsOf(members);
  const beforeMinor = sumAmountsOrThrow(live.map((m) => m.amountMinor));
  if (totalMinor !== undefined) assertAmount(totalMinor);
  const total = totalMinor ?? beforeMinor;
  assertParts(total, parts.map((p) => p.amountMinor), joining ? 1 : 2);
  assertOpenDates(ws.closedThrough, [head.date], { id: head.id });
  await assertCanSplit(ctx.tx, live.map((m) => m.id));

  // Quién ocupa cada parte: el que nombra; si no, el primero libre; si no queda, uno nuevo (null).
  const byId = new Map(members.map((m) => [m.id, m]));
  const seats = parts.map((p) => {
    if (p.id === undefined) return null;
    const member = byId.get(p.id);
    if (member === undefined || !byId.delete(p.id)) throw new DomainError('not_found', { entity: 'split_part', id: p.id });
    return member;
  });
  const free = live.filter((m) => byId.has(m.id));
  seats.forEach((s, i) => {
    if (s === null) seats[i] = free.shift() ?? null;
  });
  const contents = parts.map((p, i) => {
    const base = seats[i];
    return { amountMinor: p.amountMinor, notes: notesOf(p, base?.notes ?? ''), values: merged(base?.values ?? head.values, p), previous: base?.values ?? head.values, raw: normalizeValues(p.values) };
  });
  // El original nunca sale del recibo: si nadie lo nombra, la primera parte pasa a él.
  if (free[0]?.id === head.id) {
    free.shift();
    free.push(seats[0]!);
    seats[0] = head;
  }

  const now = ctx.clock.now().toISOString();
  const shared = { kind: head.kind, direction: head.direction, date: head.date, description: head.description };
  const afters: Array<{ before: Transaction; after: Transaction }> = [];
  const born: PendingRow[] = [];
  contents.forEach((c, i) => {
    const seat = seats[i];
    const text = { amountMinor: c.amountMinor, notes: c.notes, values: c.values };
    const leg = { ...shared, ...text, accountId: head.accountId };
    assertLeg(ws, leg, { isNew: false, previousValues: c.previous, rawValues: c.raw });
    if (seat) afters.push({ before: seat, after: { ...seat, ...shared, ...text, status: 'active', voidReason: null, voidedAt: null, updatedAt: now } });
    else born.push({ ...leg, id: ctx.ids.next(), transferGroupId: null, status: 'active', voidReason: null });
  });
  for (const m of free) {
    const voidReason = `Se juntó con el n.º ${head.seq}`;
    afters.push({ before: m, after: { ...m, amountMinor: 0, status: 'voided', voidReason, voidedAt: now, updatedAt: now } });
  }

  const groupId = loaded.receipt?.groupId ?? ctx.ids.next();
  const edits = afters.map((a) => ({ ...a, lines: diffTransaction(a.before, a.after) })).filter((a) => a.lines.length > 0);
  const kept = afters.filter((a) => a.after.status === 'active').map((a) => (edits.some((e) => e.before.id === a.before.id) ? a.after : a.before));
  if (edits.length === 0 && born.length === 0) return receiptOf(groupId, kept.sort((a, b) => a.seq - b.seq));

  await assertWorkspaceCapacity(ctx.tx, ws.workspace.id, total - beforeMinor);
  if (total !== beforeMinor) {
    const [warnings = []] = await computeWarnings(
      ctx.tx,
      [{ legs: [{ ...asLeg(head), amountMinor: total }], previous: live.flatMap(contributionOf), excludeIds: members.map((m) => m.id) }],
      { today: ctx.clock.today() },
    );
    for (const w of warnings) ctx.warn(w);
  }

  for (const e of edits) await writeEdits(ctx, e.before, e.after, now);
  const records = born.length === 0 ? [] : await insertRows(ctx, ws, born, head.batchId);
  const grouped = [...(loaded.receipt === null ? [head.id] : []), ...born.map((b) => b.id)];
  if (grouped.length > 0) await link(ctx, groupId, grouped);
  const result = [...kept, ...toTransactions(records, born)].sort((a, b) => a.seq - b.seq);

  const revived = afters.filter((a) => a.before.status === 'voided').map((a) => a.before.id);
  await carryStatement(ctx, head.id, [...born.map((b) => b.id), ...revived], free.map((m) => m.id));
  const taxLines = await carryTaxes(ctx, live, result);

  const verb = joining ? 'join' : live.length > 1 ? 'change' : 'split';
  await ctx.audit.record(ctx.tx, {
    workspaceId: ws.workspace.id,
    action: 'edit',
    entityType: 'split',
    entityId: groupId,
    accountId: head.accountId,
    batchId: head.batchId,
    message: `audit.split.${verb}`,
    params: auditParams(head, { amountMinor: total, parts: result.length, ...(total === beforeMinor ? {} : { previousMinor: beforeMinor }) }),
    changes: [
      ...edits.flatMap((e) => e.lines.map((l) => ({ entityId: e.before.id, ...l }))),
      ...records.map((r, i) => ({ entityId: r.id, path: '*', new: snapshot(r, born[i]!.values) })),
      ...taxLines,
    ],
  });
  return receiptOf(groupId, result);
}

export function createSplitsService(deps: CoreDeps): SplitsService {
  return {
    async createSplit(draft) {
      assertKind(draft.kind);
      const workspaceId = await workspaceOfAccount(deps.driver, draft.accountId);
      return mutate(deps, workspaceId, 'transactions.createSplit', async (ctx) => {
        assertAmount(draft.amountMinor);
        assertParts(draft.amountMinor, draft.parts.map((p) => p.amountMinor));
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        await resolveForeignAccounts(ctx.tx, ws, [draft.accountId]);
        const common = presentValues(normalizeValues(draft.values));
        const rows = draft.parts.map((p, i): PendingRow => ({
          id: ctx.ids.next(),
          accountId: draft.accountId,
          kind: draft.kind,
          direction: draft.kind === 'income' ? 'in' : 'out',
          amountMinor: p.amountMinor,
          date: draft.date,
          description: typeof draft.description === 'string' ? draft.description.trim() : '',
          notes: notesOf(p, i === 0 ? (draft.notes ?? '').trim() : ''),
          values: merged(common, p),
          transferGroupId: null,
          status: 'active',
          voidReason: null,
        }));
        for (const row of rows) assertLeg(ws, row, { isNew: true });
        await assertWorkspaceCapacity(ctx.tx, workspaceId, draft.amountMinor);
        const [warnings = []] = await computeWarnings(ctx.tx, [{ legs: [{ ...rows[0]!, amountMinor: draft.amountMinor }] }], { today: ctx.clock.today() });
        for (const w of warnings) ctx.warn(w);
        const records = await insertRows(ctx, ws, rows, null);
        const groupId = ctx.ids.next();
        await link(ctx, groupId, rows.map((r) => r.id));
        const parts = toTransactions(records, rows);
        await ctx.audit.record(ctx.tx, {
          workspaceId,
          action: 'create',
          entityType: 'split',
          entityId: groupId,
          accountId: draft.accountId,
          batchId: null,
          message: 'audit.split.create',
          params: auditParams(parts[0]!, { amountMinor: draft.amountMinor, parts: parts.length }),
          changes: records.map((r, i) => ({ entityId: r.id, path: '*', new: snapshot(r, rows[i]!.values) })),
        });
        return receiptOf(groupId, parts);
      });
    },

    async split(id, input) {
      const workspaceId = await workspaceOfTransaction(deps.driver, id);
      return mutate(deps, workspaceId, 'transactions.split', async (ctx) => {
        const loaded = await loadOne(ctx.tx, id);
        return apply(ctx, await loadWorkspaceContext(ctx.tx, workspaceId), loaded, input.parts, input.amountMinor, false);
      });
    },

    async unsplit(id) {
      const workspaceId = await workspaceOfTransaction(deps.driver, id);
      return mutate(deps, workspaceId, 'transactions.unsplit', async (ctx) => {
        const loaded = await loadOne(ctx.tx, id);
        const live = livePartsOf(loaded.receipt?.members ?? [loaded.tx]);
        if (live.length === 1) return live[0]!;
        const amountMinor = sumAmountsOrThrow(live.map((m) => m.amountMinor));
        const ws = await loadWorkspaceContext(ctx.tx, workspaceId);
        return (await apply(ctx, ws, loaded, [{ id: live[0]!.id, amountMinor }], undefined, true)).parts[0]!;
      });
    },

    async splitOf(id) {
      return readTx(deps, async (tx) => {
        const { receipt } = await loadOne(tx, id);
        const live = livePartsOf(receipt?.members ?? []);
        return receipt === null || live.length < 2 ? null : receiptOf(receipt.groupId, live);
      });
    },
  };
}
