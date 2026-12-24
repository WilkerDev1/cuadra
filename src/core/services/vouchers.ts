// Comprobantes (ARCHITECTURE.md 3.14). El número de un movimiento se escribe en su campo y llega aquí solo
// (voucher-store.ts). Este servicio es para lo demás: decir que una compra no tiene comprobante, ponerlo a un cargo a
// crédito, corregir su fecha o el mes en que se informa, y que un mismo papel respalde varias cosas.
import { isIsoDate, monthRange } from '../dates';
import { SERVICE_DETAILS } from '../fiscal/do/exports/f609';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { DomainError } from '../errors';
import { Money } from '../money';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type VoucherRecord } from '../sql/rows';
import type { Direction, EntityRef, FieldValues, Id, Minor, Mutation, Voucher, VoucherExtra } from '../types';
import { mutate, readTx, type CoreDeps, type UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import type { TransactionsService } from './transactions';
import { assertMaxLength, MAX_NOTES_LENGTH } from './validation';
import { assertIssuedFree, extraJson, insertVouchers, requireVoucherNumber, sideOf, type VoucherDetails, type VoucherTarget } from './voucher-store';
import { requireWorkspace } from './workspaces';

type FieldChange = AuditRecordInput['changes'][number];

export interface Companion {
  target: VoucherTarget;
  ref: EntityRef;
  /** Concepto o, en un cargo, el nombre de la deuda. */
  label: string;
  date: string;
  amountMinor: Minor;
}
export interface Companions {
  voucherId: Id;
  items: Companion[];
  /** Algo de esto está en un periodo cerrado: ya no se separa. */
  closed: boolean;
}

export interface VouchersService {
  /** Los de un mes de informe, o los de algo concreto. */
  list(workspaceId: Id, opts: { reportMonth: string; side?: Voucher['side']; includeVoided?: boolean } | { target: VoucherTarget; includeVoided?: boolean }): Promise<Voucher[]>;
  get(id: Id): Promise<Voucher>;
  /** Pone el comprobante de algo ya anotado. `number: null` dice que no tiene (solo en lo que recibo). */
  attach(target: VoucherTarget, input: { number: string | null } & VoucherDetails): Promise<Mutation<Voucher>>;
  /** El mismo papel respalda otra cosa: la otra mitad del pago, la otra parte de una compra dividida. Varias, de una vez. */
  link(id: Id, target: VoucherTarget | readonly VoucherTarget[]): Promise<Mutation<Voucher>>;
  /** Lo separado recupera su propio comprobante. */
  unlink(id: Id, target: VoucherTarget | readonly VoucherTarget[]): Promise<Mutation<Voucher>>;
  /** Qué más respalda el comprobante recibido de un movimiento, fuera de las partes de su mismo recibo. null: nada. */
  companions(transactionId: Id): Promise<Companions | null>;
  /** Todo menos el número: el de un movimiento se corrige en su campo. */
  update(id: Id, patch: VoucherDetails): Promise<Mutation<Voucher>>;
  /** `code`: motivo del 608, en los que di yo. El de una factura se anula con ella. */
  void(id: Id, input: { reason: string; code?: number }): Promise<Mutation<Voucher>>;
}

const COLUMN_OF = {
  docDate: 'doc_date',
  reportMonth: 'report_month',
  contactId: 'contact_option_id',
  modifies: 'modifies',
  purchaseType: 'purchase_type',
  incomeType: 'income_type',
  goodsMinor: 'goods_minor',
  servicesMinor: 'services_minor',
  selectiveMinor: 'selective_minor',
  otherTaxesMinor: 'other_taxes_minor',
  tipMinor: 'tip_minor',
  vatToCostMinor: 'vat_to_cost_minor',
  source: 'source',
} as const satisfies Record<Exclude<keyof VoucherDetails, 'extra'>, keyof VoucherRecord>;
const MONEY = ['goodsMinor', 'servicesMinor', 'selectiveMinor', 'otherTaxesMinor', 'tipMinor', 'vatToCostMinor'] as const;

type Row = VoucherRecord & { links: string };

async function loadVouchers(tx: SqlExecutor, where: string, params: readonly (string | number | null)[]): Promise<Voucher[]> {
  const rows = await tx.all<Row>(
    `SELECT ${selectColumns('vouchers', 'v')},
       (SELECT json_group_array(json_object('transactionId', l.transaction_id, 'debtEntryId', l.debt_entry_id, 'invoiceId', l.invoice_id))
        FROM (SELECT * FROM voucher_links WHERE voucher_id = v.id ORDER BY created_at, id) l) AS links
     FROM vouchers v WHERE ${where} ORDER BY v.doc_date, v.number, v.id`,
    params,
  );
  return rows.map((r) => ({
    id: r.id,
    workspaceId: r.workspace_id,
    side: r.side as Voucher['side'],
    number: r.number,
    docDate: r.doc_date,
    reportMonth: r.report_month,
    contactId: r.contact_option_id,
    modifies: r.modifies,
    purchaseType: r.purchase_type,
    incomeType: r.income_type,
    goodsMinor: Number(r.goods_minor),
    servicesMinor: Number(r.services_minor),
    selectiveMinor: Number(r.selective_minor),
    otherTaxesMinor: Number(r.other_taxes_minor),
    tipMinor: Number(r.tip_minor),
    vatToCostMinor: Number(r.vat_to_cost_minor),
    extra: JSON.parse(r.details) as VoucherExtra,
    source: r.source,
    links: JSON.parse(r.links) as Voucher['links'],
    voidedAt: r.voided_at,
    voidCode: r.void_code,
    voidReason: r.void_reason,
    createdAt: r.created_at,
  }));
}

async function requireVoucher(tx: SqlExecutor, id: Id): Promise<Voucher> {
  const [v] = await loadVouchers(tx, 'v.id = ?', [id]);
  if (!v) throw new DomainError('not_found', { entity: 'voucher', id });
  return v;
}

const targetOf = (t: VoucherTarget): { column: 'transaction_id' | 'debt_entry_id' | 'invoice_id'; id: Id } =>
  'transactionId' in t ? { column: 'transaction_id', id: t.transactionId } : 'debtEntryId' in t ? { column: 'debt_entry_id', id: t.debtEntryId } : { column: 'invoice_id', id: t.invoiceId };

const targetFrom = (l: Voucher['links'][number]): VoucherTarget =>
  l.transactionId !== null ? { transactionId: l.transactionId } : l.debtEntryId !== null ? { debtEntryId: l.debtEntryId } : { invoiceId: l.invoiceId! };

interface TargetRow {
  workspaceId: Id;
  direction: Direction;
  date: string;
}

/** Qué es lo que se respalda. Lo anulado, una transferencia o un cobro sin sentido claro no llevan comprobante. */
async function requireTarget(tx: SqlExecutor, target: VoucherTarget): Promise<TargetRow> {
  const { column, id } = targetOf(target);
  const row =
    column === 'transaction_id'
      ? await tx.get<{ ws: string; out: number; date: string; ok: number }>(
          "SELECT workspace_id AS ws, direction = 'out' AS out, date, status = 'active' AND kind IN ('income', 'expense') AS ok FROM transactions WHERE id = ?", [id])
      : column === 'debt_entry_id'
        ? await tx.get<{ ws: string; out: number; date: string; ok: number }>(
            `SELECT d.workspace_id AS ws, (d.side = 'owe') = (e.kind = 'charge') AS out, e.date, e.voided_at IS NULL AND e.transaction_id IS NULL AS ok
             FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = ?`, [id])
        : await tx.get<{ ws: string; out: number; date: string; ok: number }>(
            "SELECT workspace_id AS ws, 0 AS out, issue_date AS date, status = 'issued' AND kind <> 'quote' AS ok FROM invoices WHERE id = ?", [id]);
  if (!row) throw new DomainError('not_found', { entity: column.slice(0, -3), id });
  if (Number(row.ok) !== 1) throw new DomainError('already_voided', { id });
  return { workspaceId: row.ws, direction: Number(row.out) === 1 ? 'out' : 'in', date: row.date };
}

const CODES = { paymentMethod: 7, isrType: 9 } as const;
const ONE_OF: Partial<Record<keyof VoucherExtra, readonly unknown[]>> = {
  withholdingBox: [39, 40, 42, 43, 44, 47],
  vatUse: ['exports', 'goods', 'services'],
  costReason: ['exempt', 'building', 'other'],
};
function assertExtra(extra: NonNullable<VoucherDetails['extra']>): void {
  const bad = (field: string, value: unknown) => new DomainError('invalid_amount', { field, amount: value });
  for (const [k, max] of Object.entries(CODES)) {
    const v = extra[k as keyof typeof CODES];
    if (v !== undefined && (!Number.isInteger(v) || v < 1 || v > max)) throw bad(k, v);
  }
  for (const [k, list] of Object.entries(ONE_OF)) {
    const v = extra[k as keyof VoucherExtra];
    if (v !== undefined && !list.includes(v)) throw bad(k, v);
  }
  if (extra.proportionalMinor !== undefined && !Money.isValidAmount(extra.proportionalMinor)) throw bad('proportionalMinor', extra.proportionalMinor);
  const f = extra.foreign;
  if (f === undefined) return;
  if (typeof f.country !== 'string' || !/^(\d{3})?$/.test(f.country)) throw bad('foreign.country', f.country);
  if (f.serviceDetail !== null && !SERVICE_DETAILS.has(f.serviceDetail)) throw bad('foreign.serviceDetail', f.serviceDetail);
  if (f.person !== undefined && f.person !== 'natural' && f.person !== 'company') throw bad('foreign.person', f.person);
  if (f.concept !== undefined && !['royalties', 'digital', 'other'].includes(f.concept)) throw bad('foreign.concept', f.concept);
}

function cleanDetails(d: VoucherDetails): VoucherDetails {
  const out: VoucherDetails = { ...d };
  if (d.docDate !== undefined && !isIsoDate(d.docDate)) throw new DomainError('invalid_date', { field: 'docDate' });
  if (d.reportMonth !== undefined && !isIsoDate(`${d.reportMonth}-01`)) throw new DomainError('invalid_date', { field: 'reportMonth' });
  for (const k of MONEY) if (d[k] !== undefined && !Money.isValidAmount(d[k])) throw new DomainError('invalid_amount', { field: k, amount: d[k] });
  for (const k of ['purchaseType', 'incomeType'] as const) {
    const v = d[k];
    if (v != null && (!Number.isInteger(v) || v < 1 || v > 99)) throw new DomainError('invalid_amount', { field: k, amount: v });
  }
  if (d.source !== undefined && !['typed', 'qr', 'xml'].includes(d.source)) throw new DomainError('invalid_amount', { field: 'source', amount: d.source });
  if (d.extra !== undefined) assertExtra(d.extra);
  if (d.modifies != null) out.modifies = d.modifies.trim() === '' ? null : requireVoucherNumber(d.modifies);
  return out;
}

export function createVouchersService(deps: CoreDeps, transactions: Pick<TransactionsService, 'get' | 'update'>): VouchersService {
  const record = (ctx: UowCtx, v: Pick<Voucher, 'id' | 'workspaceId'>, entry: Pick<AuditRecordInput, 'action' | 'message' | 'params' | 'changes'>) =>
    ctx.audit.record(ctx.tx, { workspaceId: v.workspaceId, entityType: 'voucher', entityId: v.id, accountId: null, batchId: null, ...entry });
  const labelOf = (v: Pick<Voucher, 'number'>) => ({ number: v.number ?? '' });

  async function assertContact(tx: SqlExecutor, workspaceId: Id, contactId: Id | null | undefined): Promise<void> {
    if (contactId == null) return;
    const r = await tx.get("SELECT 1 FROM field_options o JOIN fields f ON f.id = o.field_id WHERE o.id = ? AND f.workspace_id = ? AND f.role = 'contact'", [contactId, workspaceId]);
    if (!r) throw new DomainError('not_found', { entity: 'contact', id: contactId });
  }

  const addLink = (ctx: UowCtx, voucherId: Id, target: VoucherTarget, at: string) => {
    const { column, id } = targetOf(target);
    return ctx.tx.run(insertSql('voucher_links'), recordValues('voucher_links', {
      id: ctx.ids.next(), voucher_id: voucherId, transaction_id: null, debt_entry_id: null, invoice_id: null, created_at: at, [column]: id }));
  };
  const removeLink = async (ctx: UowCtx, voucherId: Id, target: VoucherTarget): Promise<number> => {
    const { column, id } = targetOf(target);
    return (await ctx.tx.run(`DELETE FROM voucher_links WHERE voucher_id = ? AND ${column} = ?`, [voucherId, id])).changes;
  };
  /** La copia propia que algo soltó al unirse a `v`. */
  async function twinOf(tx: SqlExecutor, v: Voucher, target: VoucherTarget): Promise<Voucher | null> {
    const { column, id } = targetOf(target);
    const found = await loadVouchers(
      tx,
      `v.id IN (SELECT voucher_id FROM voucher_links WHERE ${column} = ?) AND v.id <> ? AND v.voided_at IS NOT NULL AND v.void_code IS NULL AND v.void_reason IS NULL AND v.number = ? AND v.side = ?`,
      [id, v.id, v.number, v.side],
    );
    return found.toSorted((a, b) => b.voidedAt!.localeCompare(a.voidedAt!))[0] ?? null;
  }
  /** Los importes propios de una copia entran en la que se queda (`sign` 1) o salen de ella (-1), sin bajar de cero. */
  async function moveAmounts(ctx: UowCtx, id: Id, twin: Voucher, sign: 1 | -1, now: string): Promise<FieldChange[]> {
    const v = await requireVoucher(ctx.tx, id);
    const moved = (a: Minor, b: Minor) => Math.max(0, a + sign * b);
    const changes: FieldChange[] = MONEY.filter((k) => moved(v[k], twin[k]) !== v[k]).map((k) => ({ entityId: id, path: COLUMN_OF[k], old: v[k], new: moved(v[k], twin[k]) }));
    const { proportionalMinor = 0, ...extra } = v.extra;
    const proportional = moved(proportionalMinor, twin.extra.proportionalMinor ?? 0);
    const set: Array<[column: string, value: string | number]> = changes.map((c) => [c.path, c.new as number]);
    if (proportional !== proportionalMinor) {
      // En la fila va dentro de `details`; en el historial, con su nombre: el bloque entero no se puede decir en palabras.
      set.push(['details', extraJson(proportional === 0 ? extra : { ...extra, proportionalMinor: proportional })]);
      changes.push({ entityId: id, path: 'proportional_minor', old: proportionalMinor, new: proportional });
    }
    if (set.length > 0) await ctx.tx.run(`UPDATE vouchers SET ${set.map(([column]) => `${column} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...set.map(([, value]) => value), now, id]);
    return changes;
  }
  const revive = async (ctx: UowCtx, v: Voucher, twin: Voucher, now: string): Promise<FieldChange[]> => {
    await ctx.tx.run('UPDATE vouchers SET voided_at = NULL, updated_at = ? WHERE id = ?', [now, twin.id]);
    // Lo que entró junto se va junto.
    for (const l of twin.links) await removeLink(ctx, v.id, targetFrom(l));
    return moveAmounts(ctx, v.id, twin, -1, now);
  };
  /**
   * Lo que se separa no se queda sin su número: recupera su copia o, si el papel era suyo, los demás recuperan la de ellos.
   * Devuelve los importes que salen del papel.
   */
  async function giveBack(ctx: UowCtx, v: Voucher, target: VoucherTarget, now: string): Promise<FieldChange[]> {
    if (v.number === null || (await ofTarget(ctx.tx, target)).length > 0) return [];
    const own = await twinOf(ctx.tx, v, target);
    if (own !== null) return revive(ctx, v, own, now);
    const rest = (await requireVoucher(ctx.tx, v.id)).links.map(targetFrom);
    if (rest.length === 0) return [];
    const theirs = await twinOf(ctx.tx, v, rest[0]!);
    const covered = new Set(theirs?.links.map((l) => targetOf(targetFrom(l)).id));
    if (theirs !== null && rest.every((r) => covered.has(targetOf(r).id))) {
      const changes = await revive(ctx, v, theirs, now);
      await addLink(ctx, v.id, target, now);
      return changes;
    }
    // Sin copia a la que volver: la tiene quien lleva el número escrito, y un cargo, que no tiene dónde más guardarlo.
    const { column, id } = targetOf(target);
    if (column === 'invoice_id') return [];
    if (column === 'transaction_id' && !(await ctx.tx.get("SELECT 1 FROM transaction_field_values x JOIN fields f ON f.id = x.field_id AND f.role = 'reference' WHERE x.transaction_id = ? AND x.value_text = ?", [id, v.number]))) return [];
    const t = await requireTarget(ctx.tx, target);
    await insertVouchers(ctx, v.workspaceId, [{ side: v.side, number: v.number, docDate: t.date, target }], { shared: false });
    return [];
  }

  /** El campo donde se escribe el número de un movimiento, si el espacio lo tiene. */
  const referenceField = async (workspaceId: Id): Promise<Id | null> =>
    (await deps.driver.get<{ id: string }>(
      "SELECT id FROM fields WHERE workspace_id = ? AND role = 'reference' AND type = 'text' AND deactivated_at IS NULL ORDER BY sort_order, id LIMIT 1", [workspaceId]))?.id ?? null;
  const ofTarget = async (tx: SqlExecutor, target: VoucherTarget, includeVoided = false): Promise<Voucher[]> => {
    const { column, id } = targetOf(target);
    return loadVouchers(tx, `v.id IN (SELECT voucher_id FROM voucher_links WHERE ${column} = ?)${includeVoided ? '' : ' AND v.voided_at IS NULL'}`, [id]);
  };

  async function change(id: Id, reason: string, fn: (ctx: UowCtx, v: Voucher, now: string) => Promise<void>): Promise<Mutation<Voucher>> {
    const { workspaceId } = await requireVoucher(deps.driver, id);
    return mutate(deps, workspaceId, reason, async (ctx) => {
      const v = await requireVoucher(ctx.tx, id);
      if (v.voidedAt !== null) throw new DomainError('already_voided', { id });
      await fn(ctx, v, ctx.clock.now().toISOString());
      return requireVoucher(ctx.tx, id);
    });
  }

  const listOf = (t: VoucherTarget | readonly VoucherTarget[]): readonly VoucherTarget[] => (Array.isArray(t) ? t : [t as VoucherTarget]);

  /** Devuelve sus líneas del historial, o ninguna si ya estaba. */
  async function linkOne(ctx: UowCtx, id: Id, target: VoucherTarget, now: string): Promise<FieldChange[]> {
    const v = await requireVoucher(ctx.tx, id);
    const t = await requireTarget(ctx.tx, target);
    if (t.workspaceId !== v.workspaceId) throw new DomainError('workspace_mismatch', { id });
    if (sideOf(t.direction, v.number) !== v.side) throw new DomainError('debt_side_mismatch', { id });
    const current = await ofTarget(ctx.tx, target);
    if (current.some((x) => x.id === id)) return [];
    const holders = [target];
    const amounts: FieldChange[] = [];
    // Lo que tenía su propia copia del mismo papel la suelta, con todo lo que respaldaba: ahora comparten uno. La copia
    // se anula pero conserva sus enlaces y sus importes, que ahora son del que se queda, y al separar vuelve tal como estaba.
    for (const twin of current.filter((x) => x.number === v.number && x.source !== 'invoice')) {
      holders.push(...twin.links.map(targetFrom));
      await ctx.tx.run('UPDATE vouchers SET voided_at = ?, updated_at = ? WHERE id = ?', [now, now, twin.id]);
      amounts.push(...(await moveAmounts(ctx, id, twin, 1, now)));
    }
    const linked = new Set(v.links.map((l) => targetOf(targetFrom(l)).id));
    for (const holder of holders) {
      const { id: holderId } = targetOf(holder);
      if (linked.has(holderId)) continue;
      linked.add(holderId);
      await addLink(ctx, id, holder, now);
    }
    ctx.touch('vouchers', 'voucher_links');
    const { column, id: targetId } = targetOf(target);
    return [{ entityId: id, path: `link:${targetId}`, old: null, new: column }, ...amounts];
  }

  const service: VouchersService = {
    async list(workspaceId, opts) {
      return readTx(deps, async (tx) => {
        await requireWorkspace(tx, workspaceId);
        if ('target' in opts) return (await ofTarget(tx, opts.target, opts.includeVoided)).filter((v) => v.workspaceId === workspaceId);
        const side = opts.side === undefined ? '' : ' AND v.side = ?';
        return loadVouchers(tx, `v.workspace_id = ? AND v.report_month = ?${side}${opts.includeVoided ? '' : ' AND v.voided_at IS NULL'}`, [
          workspaceId, opts.reportMonth, ...(opts.side === undefined ? [] : [opts.side])]);
      });
    },

    get: (id) => readTx(deps, (tx) => requireVoucher(tx, id)),

    async attach(target, { number: text, ...rest }) {
      const details = cleanDetails(rest);
      const number = text === null ? null : requireVoucherNumber(text);
      const { workspaceId, date } = await requireTarget(deps.driver, target);
      // Antes de escribir nada: el número y los detalles se guardan por separado, y no puede quedar solo el número.
      await assertContact(deps.driver, workspaceId, details.contactId);
      const closed = await closedThrough(deps.driver, workspaceId);
      if (closed !== null) {
        const day = details.docDate ?? date;
        // Un papel de un mes ya cerrado se informa en el mes en que se anota, como dice el cierre.
        if (details.reportMonth === undefined && day <= closed) details.reportMonth = date.slice(0, 7);
        const month = details.reportMonth ?? day.slice(0, 7);
        assertOpenDates(closed, [month === day.slice(0, 7) ? day : monthRange(month).to]);
      }
      const field = number !== null && 'transactionId' in target ? await referenceField(workspaceId) : null;
      if (field !== null && 'transactionId' in target) {
        // El número se guarda donde la persona lo ve: el campo. Con él nace el comprobante, en la misma transacción.
        const values: FieldValues = { [field]: { type: 'text', value: number! } };
        const m = await transactions.update(target.transactionId, { values });
        const v = (await ofTarget(deps.driver, target)).find((x) => x.number === number)!;
        if (Object.keys(details).length === 0) return { ...m, value: v };
        const d = await service.update(v.id, details);
        return { ...d, warnings: [...m.warnings, ...d.warnings] };
      }
      return mutate(deps, workspaceId, 'vouchers.attach', async (ctx) => {
        const t = await requireTarget(ctx.tx, target);
        const side = sideOf(t.direction, number);
        if (number === null && side === 'issued') throw new DomainError('fiscal_number_invalid', { reason: 'empty' });
        const [current] = await ofTarget(ctx.tx, target);
        if (current) throw new DomainError('fiscal_number_used', { voucherId: current.id });
        if (number !== null && side === 'issued') await assertIssuedFree(ctx.tx, workspaceId, number);
        await assertContact(ctx.tx, workspaceId, details.contactId);
        const [id] = await insertVouchers(ctx, workspaceId, [{ ...details, docDate: details.docDate ?? t.date, side, number, target }]);
        const v = await requireVoucher(ctx.tx, id!);
        await record(ctx, v, {
          action: 'create',
          message: number === null ? 'audit.voucher.none' : 'audit.voucher.add',
          params: labelOf(v),
          changes: [{ entityId: v.id, path: '*', new: { side: v.side, number, docDate: v.docDate, reportMonth: v.reportMonth, ...details, ...target } }],
        });
        return v;
      });
    },

    link: (id, targets) =>
      change(id, 'vouchers.link', async (ctx, v, now) => {
        const changes: FieldChange[] = [];
        for (const target of listOf(targets)) changes.push(...(await linkOne(ctx, id, target, now)));
        if (changes.length > 0) await record(ctx, v, { action: 'edit', message: 'audit.voucher.link', params: labelOf(v), changes });
      }),

    unlink: (id, targets) =>
      change(id, 'vouchers.unlink', async (ctx, before, now) => {
        const changes: FieldChange[] = [];
        for (const target of listOf(targets)) {
          const { column, id: targetId } = targetOf(target);
          if (before.source === 'invoice' && column === 'invoice_id') throw new DomainError('invoice_issued', { id });
          if ((await removeLink(ctx, id, target)) === 0) continue;
          const amounts = await giveBack(ctx, before, target, now);
          changes.push({ entityId: id, path: `link:${targetId}`, old: column, new: null }, ...amounts);
        }
        if (changes.length === 0) return;
        ctx.touch('vouchers', 'voucher_links');
        await record(ctx, before, { action: 'edit', message: 'audit.voucher.unlink', params: labelOf(before), changes });
      }),

    companions: (transactionId) =>
      readTx(deps, async (tx) => {
        const [v] = await ofTarget(tx, { transactionId });
        if (!v || v.side !== 'received' || v.links.length < 2) return null;
        const rows = await tx.all<{ entry: Id | null; debt: Id | null; id: Id; label: string; date: string; amount: number }>(
          `SELECT NULL AS entry, NULL AS debt, t.id AS id, t.description AS label, t.date AS date, t.amount_minor AS amount FROM voucher_links l JOIN transactions t ON t.id = l.transaction_id AND t.status = 'active'
             WHERE l.voucher_id = :v AND t.id <> :t
               AND NOT EXISTS (SELECT 1 FROM transaction_groups a JOIN transaction_groups b ON b.group_id = a.group_id WHERE a.transaction_id = t.id AND b.transaction_id = :t)
           UNION ALL
           SELECT e.id, d.id, e.id, COALESCE(NULLIF(e.note, ''), d.name), e.date, e.amount_minor FROM voucher_links l JOIN debt_entries e ON e.id = l.debt_entry_id AND e.voided_at IS NULL JOIN debts d ON d.id = e.debt_id
             WHERE l.voucher_id = :v
           ORDER BY date, id`,
          { v: v.id, t: transactionId },
        );
        if (rows.length === 0) return null;
        const closed = await closedThrough(tx, v.workspaceId);
        return {
          voucherId: v.id,
          closed: closed !== null && (v.docDate <= closed || rows.some((r) => r.date <= closed)),
          items: rows.map((r): Companion => ({
            target: r.entry === null ? { transactionId: r.id } : { debtEntryId: r.entry },
            ref: r.debt === null ? { type: 'movement', id: r.id } : { type: 'debt', id: r.debt },
            label: r.label,
            date: r.date,
            amountMinor: Number(r.amount),
          })),
        };
      }),

    update(id, patch) {
      const details = cleanDetails(patch);
      return change(id, 'vouchers.update', async (ctx, v, now) => {
        await assertContact(ctx.tx, v.workspaceId, details.contactId);
        const next = { ...details };
        // El mes sigue a la fecha mientras nadie lo haya puesto aparte.
        if (next.docDate !== undefined && next.reportMonth === undefined && v.reportMonth === v.docDate.slice(0, 7)) next.reportMonth = next.docDate.slice(0, 7);
        const changes: Array<{ key: string; column: string; old: string | number | null; new: string | number | null }> = (Object.keys(COLUMN_OF) as Array<keyof typeof COLUMN_OF>)
          .filter((k) => next[k] !== undefined && next[k] !== v[k])
          .map((k) => ({ key: k, column: COLUMN_OF[k], old: v[k], new: next[k]! as string | number | null }));
        if (next.extra !== undefined) {
          const [old, now] = [extraJson(v.extra), extraJson({ ...v.extra, ...next.extra })];
          if (old !== now) changes.push({ key: 'extra', column: 'details', old, new: now });
        }
        if (changes.length === 0) return;
        if (v.source === 'invoice' && changes.some((c) => c.key === 'docDate' || c.key === 'source')) throw new DomainError('invoice_issued', { id });
        await ctx.tx.run(`UPDATE vouchers SET ${changes.map((c) => `${c.column} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...changes.map((c) => c.new), now, id]);
        ctx.touch('vouchers');
        await record(ctx, v, { action: 'edit', message: 'audit.voucher.edit', params: labelOf(v), changes: changes.map((c) => ({ entityId: id, path: c.column, old: c.old, new: c.new })) });
      });
    },

    void(id, input) {
      const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
      if (reason === '') return Promise.reject(new DomainError('reason_required'));
      assertMaxLength(reason, MAX_NOTES_LENGTH, 'notes');
      return change(id, 'vouchers.void', async (ctx, v, now) => {
        if (v.source === 'invoice') throw new DomainError('invoice_issued', { id });
        await ctx.tx.run('UPDATE vouchers SET voided_at = ?, void_code = ?, void_reason = ?, updated_at = ? WHERE id = ?', [now, input.code ?? null, reason, now, id]);
        ctx.touch('vouchers');
        await record(ctx, v, { action: 'void', message: 'audit.voucher.void', params: { ...labelOf(v), reason }, changes: [{ entityId: id, path: 'voided_at', old: null, new: now }] });
      });
    },
  };
  return service;
}
