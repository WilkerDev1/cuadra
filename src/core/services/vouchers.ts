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
import { creditVoucherWarning } from './taxes';
import type { TransactionsService } from './transactions';
import { assertMaxLength, MAX_NOTES_LENGTH } from './validation';
import { amountLines, amountsOf, assertIssuedFree, detach, extraJson, insertVouchers, linkLines, paperDate, requireVoucherNumber, settleTargets, settleVouchers, shiftAmounts, sideOf, type VoucherDetails, type VoucherTarget, wholeVouchers } from './voucher-store';
import { requireWorkspace } from './workspaces';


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
  /**
   * El mismo papel respalda otra cosa: la otra mitad del pago, la otra parte de una compra dividida. Varias, de una vez, y
   * los importes propios de sus copias pasan a este. `restore`: es la vuelta atrás de una separación; vale lo anulado,
   * porque ya lo tenía.
   */
  link(id: Id, target: VoucherTarget | readonly VoucherTarget[], opts?: { restore?: boolean }): Promise<Mutation<Voucher>>;
  /**
   * Lo separado recupera su propio comprobante, con sus importes. `restore`: es la vuelta atrás de un enlace; cada cosa
   * recupera su copia si la tenía, y no se inventa ninguna.
   */
  unlink(id: Id, target: VoucherTarget | readonly VoucherTarget[], opts?: { restore?: boolean }): Promise<Mutation<Voucher>>;
  /** Qué más respalda el comprobante recibido de un movimiento, fuera de las partes de su mismo recibo. null: nada. */
  companions(transactionId: Id): Promise<Companions | null>;
  /** Todo menos el número: el de un movimiento se corrige en su campo. */
  update(id: Id, patch: VoucherDetails): Promise<Mutation<Voucher>>;
  /** `code`: motivo del 608, en los que di yo. El de una factura se anula con ella. */
  /**
   * Anularlo: el número queda gastado y va al 608. `release`: se deshace el haberlo puesto, así que el número queda libre y
   * aquello no queda con comprobante. Es de la vuelta atrás, no de una pantalla.
   */
  void(id: Id, input: { reason?: string; code?: number; release?: boolean }): Promise<Mutation<Voucher>>;
}

/** Lo que se puede corregir de un comprobante y su columna, que es como lo dice el historial. */
export const VOUCHER_COLUMNS = {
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
async function requireTarget(tx: SqlExecutor, target: VoucherTarget, voidedToo = false): Promise<TargetRow> {
  const { column, id } = targetOf(target);
  const row =
    column === 'transaction_id'
      ? await tx.get<{ ws: string; out: number; date: string; ok: number }>(
          `SELECT workspace_id AS ws, direction = 'out' AS out, date, ${voidedToo ? '1' : "status = 'active'"} AND kind IN ('income', 'expense') AS ok FROM transactions WHERE id = ?`, [id])
      : column === 'debt_entry_id'
        ? await tx.get<{ ws: string; out: number; date: string; ok: number }>(
            `SELECT d.workspace_id AS ws, (d.side = 'owe') = (e.kind = 'charge') AS out, e.date, ${voidedToo ? '1' : 'e.voided_at IS NULL'} AND e.transaction_id IS NULL AS ok
             FROM debt_entries e JOIN debts d ON d.id = e.debt_id WHERE e.id = ?`, [id])
        : await tx.get<{ ws: string; out: number; date: string; ok: number }>(
            `SELECT workspace_id AS ws, 0 AS out, issue_date AS date, ${voidedToo ? "status <> 'draft'" : "status = 'issued'"} AND kind <> 'quote' AS ok FROM invoices WHERE id = ?`, [id]);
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

export function cleanDetails(d: VoucherDetails): VoucherDetails {
  const out: VoucherDetails = { ...d };
  if (d.docDate !== undefined && !isIsoDate(d.docDate)) throw new DomainError('invalid_date', { field: 'docDate' });
  if (d.reportMonth !== undefined && !isIsoDate(`${d.reportMonth}-01`)) throw new DomainError('invalid_date', { field: 'reportMonth' });
  for (const k of MONEY) if (d[k] !== undefined && !Money.isValidAmount(d[k])) throw new DomainError('invalid_amount', { field: k, amount: d[k] });
  for (const k of ['purchaseType', 'incomeType'] as const) {
    const v = d[k];
    if (v != null && (!Number.isInteger(v) || v < 1 || v > 99)) throw new DomainError('invalid_amount', { field: k, amount: v });
  }
  if (d.source !== undefined && !['typed', 'qr', 'xml'].includes(d.source)) throw new DomainError('invalid_amount', { field: 'source', amount: d.source });
  if (d.extra !== undefined) {
    assertExtra(d.extra);
    // Lo apartado es cosa del núcleo: lo que venga de una pantalla abierta hace rato no lo pisa.
    const { aside: _aside, ...extra } = d.extra;
    out.extra = extra;
  }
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

  /** Las líneas del historial salen de lo que el comprobante tenía y tiene: también lo que entró o salió con lo pedido. */
  const linkChanges = (before: Voucher, after: Voucher) => linkLines(before.id, before.links.map(targetFrom), after.links.map(targetFrom));
  const holds = (v: Voucher, target: VoucherTarget) => v.links.some((l) => targetOf(targetFrom(l)).id === targetOf(target).id);

  async function linkOne(ctx: UowCtx, id: Id, target: VoucherTarget, now: string, restore: boolean): Promise<void> {
    const v = await requireVoucher(ctx.tx, id);
    const t = await requireTarget(ctx.tx, target, restore);
    if (t.workspaceId !== v.workspaceId) throw new DomainError('workspace_mismatch', { id });
    if (sideOf(t.direction, v.number) !== v.side) throw new DomainError('debt_side_mismatch', { id });
    const current = await ofTarget(ctx.tx, target);
    if (current.some((x) => x.id === id)) return;
    const holders = [target];
    // Lo que tenía su propia copia del mismo papel la suelta, con todo lo que respaldaba: ahora comparten uno. La copia
    // se anula pero conserva sus enlaces y sus importes, que ahora son del que se queda, y al separar vuelve tal como estaba.
    for (const twin of current.filter((x) => x.number === v.number && x.source !== 'invoice')) {
      await wholeVouchers(ctx, [twin.id]);
      const copy = await requireVoucher(ctx.tx, twin.id);
      holders.push(...copy.links.map(targetFrom));
      await ctx.tx.run('UPDATE vouchers SET voided_at = ?, updated_at = ? WHERE id = ?', [now, now, twin.id]);
      await shiftAmounts(ctx, id, amountsOf(copy), 1);
    }
    const linked = new Set(v.links.map((l) => targetOf(targetFrom(l)).id));
    for (const holder of holders) {
      const { id: holderId } = targetOf(holder);
      if (linked.has(holderId)) continue;
      linked.add(holderId);
      await addLink(ctx, id, holder, now);
    }
    ctx.touch('vouchers', 'voucher_links');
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
        if (number !== null && side === 'received' && 'debtEntryId' in target) {
          const line = await ctx.tx.get<{ debt: Id }>('SELECT debt_id AS debt FROM debt_entries WHERE id = ?', [target.debtEntryId]);
          const twice = await creditVoucherWarning(ctx.tx, workspaceId, line!.debt, target.debtEntryId, number);
          if (twice !== null) ctx.warn(twice);
        }
        await record(ctx, v, {
          action: 'create',
          message: number === null ? 'audit.voucher.none' : 'audit.voucher.add',
          params: labelOf(v),
          changes: [{ entityId: v.id, path: '*', new: { side: v.side, number, docDate: v.docDate, reportMonth: v.reportMonth, ...details, ...target } }],
        });
        return v;
      });
    },

    link: (id, targets, opts = {}) =>
      change(id, 'vouchers.link', async (ctx, before, now) => {
        const asked = listOf(targets);
        // Sin nada que enlazar no se toca el papel: escribir sin dejar historial no cabe en `compose`.
        if (asked.every((t) => holds(before, t))) return;
        await wholeVouchers(ctx, [id]);
        for (const target of asked) await linkOne(ctx, id, target, now, opts.restore === true);
        await settleVouchers(ctx, [id]);
        const after = await requireVoucher(ctx.tx, id);
        const changes = [...linkChanges(before, after), ...amountLines(before, after)];
        if (changes.length > 0) await record(ctx, before, { action: 'edit', message: 'audit.voucher.link', params: labelOf(before), changes });
      }),

    unlink: (id, targets, opts = {}) =>
      change(id, 'vouchers.unlink', async (ctx, before) => {
        const asked = listOf(targets);
        if (before.source === 'invoice' && asked.some((t) => targetOf(t).column === 'invoice_id')) throw new DomainError('invoice_issued', { id });
        if (!asked.some((t) => holds(before, t))) return;
        const gone = new Set<Id>();
        await wholeVouchers(ctx, [id]);
        for (const target of asked) if (await detach(ctx, id, target, { restore: opts.restore === true })) gone.add(targetOf(target).id);
        await settleVouchers(ctx, [id]);
        ctx.touch('vouchers', 'voucher_links');
        // Lo que salió con lo pedido (o en su lugar) también se vuelve a cuadrar en el papel al que fue.
        for (const l of linkChanges(before, await requireVoucher(ctx.tx, id))) if (l.new === null) gone.add(l.path.slice('link:'.length));
        await settleTargets(ctx, [...gone]);
        const after = await requireVoucher(ctx.tx, id);
        const changes = [...linkChanges(before, after), ...amountLines(before, after)];
        if (changes.length > 0) await record(ctx, before, { action: 'edit', message: 'audit.voucher.unlink', params: labelOf(before), changes });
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
        const changes: Array<{ key: string; column: string; old: string | number | null; new: string | number | null }> = (Object.keys(VOUCHER_COLUMNS) as Array<keyof typeof VOUCHER_COLUMNS>)
          .filter((k) => next[k] !== undefined && next[k] !== v[k])
          .map((k) => ({ key: k, column: VOUCHER_COLUMNS[k], old: v[k], new: next[k]! as string | number | null }));
        if (next.extra !== undefined) {
          const [old, now] = [extraJson(v.extra), extraJson({ ...v.extra, ...next.extra })];
          if (old !== now) changes.push({ key: 'extra', column: 'details', old, new: now });
        }
        if (changes.length === 0) return;
        // La proporcionalidad va dentro de `details`, que no se sabe decir: con línea propia se lee, y se ve si luego la mueve unir o separar.
        const share = [v.extra.proportionalMinor ?? 0, next.extra !== undefined && 'proportionalMinor' in next.extra ? (next.extra.proportionalMinor ?? 0) : (v.extra.proportionalMinor ?? 0)] as const;
        if (v.source === 'invoice' && changes.some((c) => c.key === 'docDate' || c.key === 'source')) throw new DomainError('invoice_issued', { id });
        await ctx.tx.run(`UPDATE vouchers SET ${changes.map((c) => `${c.column} = ?`).join(', ')}, updated_at = ? WHERE id = ?`, [...changes.map((c) => c.new), now, id]);
        ctx.touch('vouchers');
        await record(ctx, v, {
          action: 'edit',
          message: 'audit.voucher.edit',
          params: labelOf(v),
          changes: [
            ...changes.map((c) => ({ entityId: id, path: c.column, old: c.old, new: c.new })),
            ...(share[0] === share[1] ? [] : [{ entityId: id, path: 'proportional_minor', old: share[0], new: share[1] }]),
          ],
        });
      });
    },

    void(id, input) {
      if (input.code !== undefined && input.release !== true) return voidWith(id, input.code, input.reason);
      return annul(id, input);
    },
  };

  /** A uno que quedó anulado sin el motivo del 608, anularlo con `code` se lo pone, y nada más. */
  async function voidWith(id: Id, code: number, reason: string | undefined): Promise<Mutation<Voucher>> {
    const { workspaceId, voidedAt, voidReason, voidCode } = await requireVoucher(deps.driver, id);
    // Sin motivo ni código solo se soltó: su número sigue libre y no hay nada que completar.
    if (voidedAt === null || voidReason === null || voidCode !== null) return annul(id, { code, ...(reason === undefined ? {} : { reason }) });
    if (!Number.isInteger(code) || code < 1 || code > 10) throw new DomainError('invalid_amount', { field: 'code', amount: code });
    return mutate(deps, workspaceId, 'vouchers.void', async (ctx) => {
      const v = await requireVoucher(ctx.tx, id);
      const day = paperDate(v.docDate, v.reportMonth);
      assertOpenDates(await closedThrough(ctx.tx, workspaceId), [day], { voucherId: id, reason: 'paper', month: day.slice(0, 7) });
      await ctx.tx.run('UPDATE vouchers SET void_code = ?, updated_at = ? WHERE id = ?', [code, ctx.clock.now().toISOString(), id]);
      ctx.touch('vouchers');
      await record(ctx, v, { action: 'edit', message: 'audit.voucher.void_code', params: labelOf(v), changes: [{ entityId: id, path: 'void_code', old: null, new: code }] });
      return requireVoucher(ctx.tx, id);
    });
  }

  function annul(id: Id, input: { reason?: string; code?: number; release?: boolean }): Promise<Mutation<Voucher>> {
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (reason === '') return Promise.reject(new DomainError('reason_required'));
    assertMaxLength(reason, MAX_NOTES_LENGTH, 'notes');
    return change(id, 'vouchers.void', async (ctx, v, now) => {
      if (v.source === 'invoice') throw new DomainError('invoice_issued', { id });
      // Lo que ya entró en un mes cerrado está declarado: anularlo movería su IT-1.
      const day = paperDate(v.docDate, v.reportMonth);
      assertOpenDates(await closedThrough(ctx.tx, v.workspaceId), [day], { voucherId: id, reason: 'paper', month: day.slice(0, 7) });
      const release = input.release === true;
      await ctx.tx.run('UPDATE vouchers SET voided_at = ?, void_code = ?, void_reason = ?, updated_at = ? WHERE id = ?', [now, release ? null : (input.code ?? null), release ? null : reason, now, id]);
      if (release) await ctx.tx.run('DELETE FROM voucher_links WHERE voucher_id = ?', [id]);
      ctx.touch('vouchers', 'voucher_links');
      await record(ctx, v, { action: 'void', message: 'audit.voucher.void', params: { ...labelOf(v), reason }, changes: [{ entityId: id, path: 'voided_at', old: null, new: now }] });
    });
  }

  return service;
}
