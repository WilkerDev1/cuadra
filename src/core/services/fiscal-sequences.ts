// Números de comprobante propios (ARCHITECTURE.md 3.16): los rangos que autorizó la DGII, por dónde van y cuántos quedan.
//
// El siguiente número no lo decide nadie dos veces: lo mueve `insertVouchers`, que es por donde pasa todo comprobante, lo
// ponga la factura o lo escriba la persona.
import { isIsoDate } from '../dates';
import { DomainError } from '../errors';
import { parseVoucher, VOUCHER_TYPES, type Voucher } from '../fiscal/voucher';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, selectColumns, type FiscalSequenceRecord } from '../sql/rows';
import type { EntityRef, Id, InvoiceKind, IsoDate } from '../types';
import type { UowCtx } from '../uow';

export interface FiscalSequence {
  /** 'B01', 'B04', 'E31'… */
  prefix: string;
  from: number;
  to: number;
  next: number;
  /** El siguiente, como se imprime. null si no queda ninguno. */
  nextNumber: string | null;
  remaining: number;
  expiresOn: IsoDate | null;
  closedAt: string | null;
  state: 'active' | 'expired' | 'exhausted' | 'closed';
}
export interface NewSequence {
  prefix: string;
  from: number;
  to: number;
  /** Por dónde va, si ya se usaron algunos en otro sitio. Por defecto, `from`. */
  next?: number;
  expiresOn?: IsoDate | null;
}

export const voucherNumber = (prefix: string, n: number): string => `${prefix}${String(n).padStart(prefix.startsWith('E') ? 10 : 8, '0')}`;
/** Su número lo pongo yo: lo que vendo y, comprando, a informales, gastos menores y pagos al exterior. */
export const isOwn = (side: string, v: Pick<Voucher, 'type'>): boolean => (side === 'issued') === (v.type.issuer === 'seller');

function toSequence(r: FiscalSequenceRecord, today: IsoDate): FiscalSequence {
  const [from, to, next] = [Number(r.from_number), Number(r.to_number), Number(r.next_number)];
  const state = r.closed_at !== null ? 'closed' : next > to ? 'exhausted' : r.expires_on !== null && r.expires_on < today ? 'expired' : 'active';
  return {
    prefix: r.prefix, from, to, next, nextNumber: state === 'active' ? voucherNumber(r.prefix, next) : null, remaining: state === 'active' ? to - next + 1 : 0,
    expiresOn: r.expires_on, closedAt: r.closed_at, state,
  };
}

export async function loadSequences(tx: Pick<SqlExecutor, 'all'>, workspaceId: Id, today: IsoDate): Promise<FiscalSequence[]> {
  const rows = await tx.all<FiscalSequenceRecord>(`SELECT ${selectColumns('fiscal_sequences')} FROM fiscal_sequences WHERE workspace_id = ? ORDER BY prefix, from_number`, [workspaceId]);
  return rows.map((r) => toSequence(r, today));
}

/** El comprobante que toca: nota de crédito, crédito fiscal a quien tiene RNC y consumo a los demás. */
export const usualPrefix = (kind: InvoiceKind, hasRnc: boolean): string | null => (kind === 'quote' ? null : kind === 'credit_note' ? 'B04' : hasRnc ? 'B01' : 'B02');

/**
 * El siguiente número libre de ese tipo entre los rangos del espacio, leídos a la fecha del documento. null: nunca se registró un rango suyo, y se factura sin número como siempre. Si los
 * hay y ninguno sirve ese día, `fiscal_sequence_unavailable`: quedarse callado dejaría una venta sin comprobante.
 */
export function nextVoucher(sequences: readonly FiscalSequence[], prefix: string): string | null {
  const own = sequences.filter((s) => s.prefix === prefix);
  if (own.length === 0) return null;
  const s = own.find((x) => x.state === 'active');
  if (s === undefined) throw new DomainError('fiscal_sequence_unavailable', { prefix, reason: own.some((x) => x.state === 'expired') ? 'expired' : 'exhausted' });
  return s.nextNumber;
}

/** Estos números ya están usados: el siguiente va detrás. Los de fuera de todo rango no mueven nada. */
export async function advanceSequences(ctx: Pick<UowCtx, 'tx' | 'clock' | 'touch'>, workspaceId: Id, used: ReadonlyArray<{ side: string; number: string | null }>): Promise<void> {
  const own = used.flatMap((u) => {
    const p = u.number === null ? null : parseVoucher(u.number);
    return p?.ok === true && isOwn(u.side, p.value) ? [{ prefix: p.value.value.slice(0, 3), n: p.value.sequence }] : [];
  });
  if (own.length === 0) return;
  const now = ctx.clock.now().toISOString();
  for (const s of await loadSequences(ctx.tx, workspaceId, '0000-00-00')) {
    const next = Math.max(s.next, ...own.filter((o) => o.prefix === s.prefix && o.n >= s.from && o.n <= s.to).map((o) => o.n + 1));
    if (next === s.next) continue;
    await ctx.tx.run('UPDATE fiscal_sequences SET next_number = ?, updated_at = ? WHERE workspace_id = ? AND prefix = ? AND from_number = ?', [next, now, workspaceId, s.prefix, s.from]);
    ctx.touch('fiscal_sequences');
  }
}

const bad = (reason: 'prefix' | 'range' | 'overlap' | 'date', more: Record<string, unknown> = {}) => new DomainError('fiscal_sequence_invalid', { reason, ...more });

export async function addSequence(ctx: UowCtx, workspaceId: Id, input: NewSequence): Promise<FiscalSequence> {
  const prefix = input.prefix.trim().toUpperCase();
  const type = VOUCHER_TYPES.get(prefix.slice(1));
  if (prefix.length !== 3 || type === undefined || type.series !== prefix[0]) throw bad('prefix', { prefix });
  const { from, to, expiresOn = null } = input;
  const max = prefix.startsWith('E') ? 9_999_999_999 : 99_999_999;
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > max) throw bad('range');
  if (expiresOn !== null && !isIsoDate(expiresOn)) throw bad('date');
  const today = ctx.clock.today();
  const others = (await loadSequences(ctx.tx, workspaceId, today)).filter((s) => s.prefix === prefix);
  if (others.some((s) => s.from <= to && from <= s.to)) throw bad('overlap');
  // Los que ya se dieron de ese rango antes de registrarlo.
  const last = await ctx.tx.get<{ n: number | null }>(
    `SELECT MAX(CAST(substr(number, 4) AS INTEGER)) AS n FROM vouchers WHERE workspace_id = ? AND side = ? AND substr(number, 1, 3) = ? AND CAST(substr(number, 4) AS INTEGER) BETWEEN ? AND ?`,
    [workspaceId, type.issuer === 'seller' ? 'issued' : 'received', prefix, from, to],
  );
  const next = Math.max(input.next ?? from, last?.n == null ? from : Number(last.n) + 1);
  if (!Number.isInteger(next) || next < from || next > to + 1) throw bad('range');
  const now = ctx.clock.now().toISOString();
  const row: FiscalSequenceRecord = { workspace_id: workspaceId, prefix, from_number: from, to_number: to, next_number: next, expires_on: expiresOn, closed_at: null, created_at: now, updated_at: now };
  await ctx.tx.run(insertSql('fiscal_sequences'), recordValues('fiscal_sequences', row));
  ctx.touch('fiscal_sequences');
  await ctx.audit.record(ctx.tx, {
    workspaceId, action: 'config', entityType: 'fiscal_sequence', entityId: workspaceId, accountId: null, batchId: null, message: 'audit.fiscal.sequence',
    params: { prefix, from: voucherNumber(prefix, from), to: voucherNumber(prefix, to) }, changes: [{ entityId: workspaceId, path: `sequence:${prefix}:${from}`, old: null, new: { from, to, next, expiresOn } }],
  });
  return toSequence(row, today);
}

export async function closeSequence(ctx: UowCtx, workspaceId: Id, prefix: string, from: number): Promise<FiscalSequence> {
  const r = await ctx.tx.get<FiscalSequenceRecord>(`SELECT ${selectColumns('fiscal_sequences')} FROM fiscal_sequences WHERE workspace_id = ? AND prefix = ? AND from_number = ?`, [workspaceId, prefix, from]);
  if (r === undefined) throw new DomainError('not_found', { entity: 'fiscal_sequence', id: `${prefix}:${from}` });
  if (r.closed_at !== null) return toSequence(r, ctx.clock.today());
  const now = ctx.clock.now().toISOString();
  await ctx.tx.run('UPDATE fiscal_sequences SET closed_at = ?, updated_at = ? WHERE workspace_id = ? AND prefix = ? AND from_number = ?', [now, now, workspaceId, prefix, from]);
  ctx.touch('fiscal_sequences');
  await ctx.audit.record(ctx.tx, {
    workspaceId, action: 'config', entityType: 'fiscal_sequence', entityId: workspaceId, accountId: null, batchId: null, message: 'audit.fiscal.sequence_close', params: { prefix },
    changes: [{ entityId: workspaceId, path: `sequence:${prefix}:${from}`, old: null, new: now }],
  });
  return toSequence({ ...r, closed_at: now }, ctx.clock.today());
}

export interface VoidedUnused {
  /** Cuántos se anularon. */
  count: number;
  /** Los del rango que no: ya respaldan algo, o ya estaban anulados. */
  used: Array<{ number: string; voided: boolean; ref: EntityRef | null }>;
}

/**
 * Números propios que no se usaron: se guardan como comprobantes anulados, que es lo que pide el 608. Los que ya existan no
 * se tocan.
 */
export async function voidUnused(ctx: UowCtx, workspaceId: Id, input: { from: string; to: string; date: IsoDate; code: number }, insert: (records: Array<{ number: string; side: 'received' | 'issued' }>) => Promise<void>): Promise<VoidedUnused> {
  const [a, b] = [parseVoucher(input.from), parseVoucher(input.to)];
  if (!a.ok || !b.ok || a.value.type.code !== b.value.type.code || a.value.type.series !== 'B') throw bad('prefix');
  const count = b.value.sequence - a.value.sequence + 1;
  if (count < 1 || count > 1000) throw bad('range', { max: 1000 });
  if (!isIsoDate(input.date)) throw bad('date');
  if (!Number.isInteger(input.code) || input.code < 1 || input.code > 10) throw new DomainError('invalid_amount', { field: 'code', amount: input.code });
  const prefix = a.value.value.slice(0, 3);
  const side = a.value.type.issuer === 'seller' ? 'issued' : 'received';
  const used = (await ctx.tx.all<{ number: string; voided: number; tx: Id | null; invoice: Id | null }>(
    `SELECT v.number, v.voided_at IS NOT NULL AS voided,
       (SELECT l.transaction_id FROM voucher_links l WHERE l.voucher_id = v.id AND l.transaction_id IS NOT NULL LIMIT 1) AS tx,
       (SELECT l.invoice_id FROM voucher_links l WHERE l.voucher_id = v.id AND l.invoice_id IS NOT NULL LIMIT 1) AS invoice
     FROM vouchers v WHERE v.workspace_id = ? AND v.side = ? AND v.number BETWEEN ? AND ? ORDER BY v.number, v.voided_at IS NOT NULL`,
    [workspaceId, side, a.value.value, b.value.value],
  )).map((r) => ({ number: r.number, voided: Number(r.voided) === 1, ref: r.invoice !== null ? { type: 'invoice' as const, id: r.invoice } : r.tx !== null ? { type: 'movement' as const, id: r.tx } : null }));
  const known = new Set(used.map((u) => u.number));
  const numbers = Array.from({ length: count }, (_, i) => voucherNumber(prefix, a.value.sequence + i)).filter((n) => !known.has(n));
  if (numbers.length > 0) await insert(numbers.map((number) => ({ number, side })));
  return { count: numbers.length, used: used.filter((u, i) => used.findIndex((x) => x.number === u.number) === i) };
}
