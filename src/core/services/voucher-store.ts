// Comprobantes por dentro (ARCHITECTURE.md 3.14): cómo se guarda qué documento respalda qué.
//
// La persona ve un solo campo, «Comprobante» (el de papel `reference`). Lo que escribe ahí, si tiene forma de NCF,
// queda también en `vouchers`, enlazado con su movimiento y escrito en la misma transacción: el campo y la tabla no
// pueden decir números distintos. La tabla añade lo que el campo no sabe (su fecha, el mes en que se informa, qué
// corrige) y permite que un documento respalde varias cosas: mitad efectivo y mitad tarjeta, un cargo o una factura.
//
// Lo que se puede deducir no se copia: el contacto y el tipo de gasto salen de lo enlazado mientras nadie los cambie.
import { DomainError } from '../errors';
import { parseVoucher } from '../fiscal/voucher';
import type { SqlExecutor } from '../ports';
import { insertSql, recordValues, type VoucherLinkRecord, type VoucherRecord } from '../sql/rows';
import type { FieldValues, Id, IsoDate, Minor, Transaction } from '../types';
import type { UowCtx } from '../uow';
import type { WorkspaceContext } from './validation';

export type VoucherTarget = { transactionId: Id } | { debtEntryId: Id } | { invoiceId: Id };

export interface VoucherDetails {
  /** Fecha del papel. Por defecto, la de lo que respalda. */
  docDate?: IsoDate;
  /** Mes en que se informa ('YYYY-MM'). Por defecto, el de su fecha; puede ser uno posterior. */
  reportMonth?: string;
  contactId?: Id | null;
  /** El NCF que corrige una nota de crédito o de débito. */
  modifies?: string | null;
  purchaseType?: number | null;
  incomeType?: number | null;
  goodsMinor?: Minor;
  servicesMinor?: Minor;
  selectiveMinor?: Minor;
  otherTaxesMinor?: Minor;
  tipMinor?: Minor;
  /** ITBIS que no se puede adelantar y pasa a ser costo. */
  vatToCostMinor?: Minor;
}

export interface NewVoucher extends VoucherDetails {
  side: 'received' | 'issued';
  /** Ya normalizado. null: la persona dijo que no tiene. */
  number: string | null;
  docDate: IsoDate;
  source?: string;
  target: VoucherTarget;
}

type Uow = Pick<UowCtx, 'tx' | 'clock' | 'ids' | 'touch'>;

const linkRecord = (ctx: Uow, voucherId: Id, target: VoucherTarget, at: string): VoucherLinkRecord => ({
  id: ctx.ids.next(),
  voucher_id: voucherId,
  transaction_id: 'transactionId' in target ? target.transactionId : null,
  debt_entry_id: 'debtEntryId' in target ? target.debtEntryId : null,
  invoice_id: 'invoiceId' in target ? target.invoiceId : null,
  created_at: at,
});

export function voucherRecord(ctx: Uow, workspaceId: Id, v: NewVoucher, at: string): VoucherRecord {
  return {
    id: ctx.ids.next(),
    workspace_id: workspaceId,
    side: v.side,
    number: v.number,
    doc_date: v.docDate,
    report_month: v.reportMonth ?? v.docDate.slice(0, 7),
    contact_option_id: v.contactId ?? null,
    modifies: v.modifies ?? null,
    purchase_type: v.purchaseType ?? null,
    income_type: v.incomeType ?? null,
    goods_minor: v.goodsMinor ?? 0,
    services_minor: v.servicesMinor ?? 0,
    selective_minor: v.selectiveMinor ?? 0,
    other_taxes_minor: v.otherTaxesMinor ?? 0,
    tip_minor: v.tipMinor ?? 0,
    vat_to_cost_minor: v.vatToCostMinor ?? 0,
    source: v.source ?? 'typed',
    voided_at: null,
    void_code: null,
    void_reason: null,
    created_at: at,
    updated_at: at,
  };
}

/**
 * Anota comprobantes ya validados y sus enlaces. Un número propio que ya existe no se repite: se enlaza con el que hay
 * (dos cobros de la misma factura). Los recibidos sí pueden repetirse, y de eso se avisa. Devuelve el id de cada uno.
 */
export async function insertVouchers(ctx: Uow, workspaceId: Id, items: readonly NewVoucher[]): Promise<Id[]> {
  if (items.length === 0) return [];
  const at = ctx.clock.now().toISOString();
  const issued = [...new Set(items.flatMap((v) => (v.side === 'issued' && v.number !== null ? [v.number] : [])))];
  const known = new Map<string, Id>();
  if (issued.length > 0) {
    const rows = await ctx.tx.all<{ id: string; number: string }>(
      "SELECT id, number FROM vouchers WHERE workspace_id = ? AND side = 'issued' AND voided_at IS NULL AND number IN (SELECT value FROM json_each(?))",
      [workspaceId, JSON.stringify(issued)],
    );
    for (const r of rows) known.set(r.number, r.id);
  }
  const records: VoucherRecord[] = [];
  const links: VoucherLinkRecord[] = [];
  const ids = items.map((v) => {
    const own = v.side === 'issued' && v.number !== null ? known.get(v.number) : undefined;
    let id = own;
    if (id === undefined) {
      const record = voucherRecord(ctx, workspaceId, v, at);
      records.push(record);
      id = record.id;
      if (v.side === 'issued' && v.number !== null) known.set(v.number, id);
    }
    links.push(linkRecord(ctx, id, v.target, at));
    return id;
  });
  if (records.length > 0) await ctx.tx.runMany(insertSql('vouchers'), records.map((r) => recordValues('vouchers', r)));
  await ctx.tx.runMany(insertSql('voucher_links'), links.map((r) => recordValues('voucher_links', r)));
  ctx.touch('vouchers', 'voucher_links');
  return ids;
}

/** Se deshizo lo que respaldaban: el papel que no respalda nada más se anula y su número queda libre. */
export async function releaseVouchers(ctx: Uow, target: VoucherTarget, void_: { code?: number | null; reason?: string | null } = {}): Promise<void> {
  const [column, id] = 'transactionId' in target ? ['transaction_id', target.transactionId] : 'debtEntryId' in target ? ['debt_entry_id', target.debtEntryId] : ['invoice_id', target.invoiceId];
  const now = ctx.clock.now().toISOString();
  const { changes } = await ctx.tx.run(
    `UPDATE vouchers SET voided_at = ?, void_code = ?, void_reason = ?, updated_at = ?
     WHERE voided_at IS NULL AND id IN (SELECT l.voucher_id FROM voucher_links l WHERE l.${column} = ?)
       AND NOT EXISTS (SELECT 1 FROM voucher_links o WHERE o.voucher_id = vouchers.id AND o.${column} IS NOT ?)`,
    [now, void_.code ?? null, void_.reason ?? null, now, id, id],
  );
  if (changes > 0) ctx.touch('vouchers');
}

// ── El campo «Comprobante» de un movimiento ──────────────────────────────────────────

/** El NCF que lleva escrito un movimiento, si lo es. */
export function writtenVoucher(ws: Pick<WorkspaceContext, 'fields'>, t: { kind: string; values: FieldValues }): string | null {
  if (t.kind !== 'income' && t.kind !== 'expense') return null;
  for (const [fieldId, v] of Object.entries(t.values)) {
    if (v.type !== 'text' || ws.fields.get(fieldId)?.role !== 'reference') continue;
    const parsed = parseVoucher(v.value);
    if (parsed.ok) return parsed.value.value;
  }
  return null;
}

/** Los comprobantes de unos movimientos recién anotados. */
export function vouchersOf(ws: WorkspaceContext, rows: ReadonlyArray<Pick<Transaction, 'id' | 'kind' | 'direction' | 'date' | 'values'>>): NewVoucher[] {
  return rows.flatMap((t) => {
    const number = writtenVoucher(ws, t);
    return number === null ? [] : [{ side: t.direction === 'in' ? 'issued' : 'received', number, docDate: t.date, target: { transactionId: t.id } } satisfies NewVoucher];
  });
}

type Linked = { id: string; side: string; number: string | null; doc_date: string; report_month: string; source: string; links: number };

/** Cambió un movimiento: su comprobante lo sigue. Sin NCF antes ni después no va a la base. */
export async function syncMovementVoucher(ctx: Uow, ws: WorkspaceContext, before: Transaction, after: Transaction): Promise<void> {
  const old = writtenVoucher(ws, before);
  const next = writtenVoucher(ws, after);
  const moved = before.date !== after.date;
  if (old === null && next === null) return;
  if (old === next && !moved && before.direction === after.direction) return;
  const now = ctx.clock.now().toISOString();
  const side = after.direction === 'in' ? 'issued' : 'received';
  const linked = await ctx.tx.all<Linked>(
    `SELECT v.id, v.side, v.number, v.doc_date, v.report_month, v.source, (SELECT COUNT(*) FROM voucher_links x WHERE x.voucher_id = v.id) AS links
     FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id WHERE l.transaction_id = ? AND v.voided_at IS NULL ORDER BY v.created_at, v.id`,
    [after.id],
  );
  const current = linked.find((v) => v.number === old);
  // El papel solo de este movimiento cambia con él. El que respalda más cosas (o es de una factura) se queda como está.
  const mine = current !== undefined && Number(current.links) === 1 && current.source !== 'invoice';
  if (mine && next !== null && current.side === side) {
    const taken =
      side === 'issued' && next !== old
        ? await ctx.tx.get<{ id: string }>("SELECT id FROM vouchers WHERE workspace_id = ? AND side = 'issued' AND number = ? AND voided_at IS NULL", [after.workspaceId, next])
        : undefined;
    if (taken === undefined) {
      const follows = moved && current.doc_date === before.date;
      const docDate = follows ? after.date : current.doc_date;
      const month = follows && current.report_month === before.date.slice(0, 7) ? after.date.slice(0, 7) : current.report_month;
      await ctx.tx.run('UPDATE vouchers SET number = ?, doc_date = ?, report_month = ?, updated_at = ? WHERE id = ?', [next, docDate, month, now, current.id]);
      ctx.touch('vouchers');
      return;
    }
  }
  // Solo cambió la fecha, y el papel es compartido, se anuló aparte o viene de antes de que hubiera tabla: no se toca.
  if (old === next && (current === undefined || current.side === side)) return;
  if (current !== undefined) {
    await ctx.tx.run('DELETE FROM voucher_links WHERE voucher_id = ? AND transaction_id = ?', [current.id, after.id]);
    if (mine) await ctx.tx.run('UPDATE vouchers SET voided_at = ?, updated_at = ? WHERE id = ?', [now, now, current.id]);
    ctx.touch('vouchers', 'voucher_links');
  }
  if (next !== null) await insertVouchers(ctx, after.workspaceId, vouchersOf(ws, [after]));
}

// ── Validación de lo que se escribe aparte del campo ─────────────────────────────────

/** Un número escrito para un cargo, una factura o un comprobante suelto. Aquí sí tiene que ser un NCF. */
export function requireVoucherNumber(text: string): string {
  const parsed = parseVoucher(text);
  if (!parsed.ok) throw new DomainError('fiscal_number_invalid', { reason: parsed.error.reason, suggestion: parsed.error.suggestion });
  return parsed.value.value;
}

/** ¿Ya di ese número? Los propios se usan una vez. */
export async function assertIssuedFree(tx: SqlExecutor, workspaceId: Id, number: string, except: Id | null = null): Promise<void> {
  const used = await tx.get<{ id: string; transaction_id: string | null; invoice_id: string | null }>(
    `SELECT v.id, l.transaction_id, l.invoice_id FROM vouchers v LEFT JOIN voucher_links l ON l.voucher_id = v.id
     WHERE v.workspace_id = ? AND v.side = 'issued' AND v.voided_at IS NULL AND v.number = ? AND v.id IS NOT ?
     ORDER BY l.invoice_id IS NULL, l.id LIMIT 1`,
    [workspaceId, number, except],
  );
  if (used) throw new DomainError('fiscal_number_used', { voucherId: used.id, transactionId: used.transaction_id, invoiceId: used.invoice_id });
}
