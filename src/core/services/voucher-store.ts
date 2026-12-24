// Comprobantes por dentro (ARCHITECTURE.md 3.14): cómo se guarda qué documento respalda qué.
//
// La persona ve un solo campo, «Comprobante» (el de papel `reference`). Lo que escribe ahí, si tiene forma de NCF,
// queda también en `vouchers`, enlazado con su movimiento y escrito en la misma transacción: el campo y la tabla no
// pueden decir números distintos. La tabla añade lo que el campo no sabe (su fecha, el mes en que se informa, qué
// corrige) y permite que un documento respalde varias cosas: mitad efectivo y mitad tarjeta, un cargo o una factura.
//
// Lo que se puede deducir no se copia: el contacto y el tipo de gasto salen de lo enlazado mientras nadie los cambie.
import { DomainError } from '../errors';
import { isCreditNote, parseVoucher } from '../fiscal/voucher';
import { monthRange } from '../dates';
import { assertOpenDates, closedThrough } from '../integrity/period';
import { runSeries, type SqlExecutor } from '../ports';
import { insertSql, multiInsertSteps, recordValues, type VoucherLinkRecord, type VoucherRecord } from '../sql/rows';
import type { Direction, FieldValue, FieldValues, Id, IsoDate, Minor, Timestamp, Transaction, Voucher, VoucherExtra } from '../types';
import type { UowCtx } from '../uow';
import type { AuditRecordInput } from './audit';
import { advanceSequences } from './fiscal-sequences';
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
  /** Solo cambia lo que se dé; `undefined` en una clave la quita. */
  extra?: { [K in keyof VoucherExtra]?: VoucherExtra[K] | undefined };
  /** De dónde salió: lo escribió alguien, el QR o el XML. */
  source?: 'typed' | 'qr' | 'xml';
}

export interface NewVoucher extends Omit<VoucherDetails, 'source'> {
  side: 'received' | 'issued';
  /** Ya normalizado. null: la persona dijo que no tiene. */
  number: string | null;
  docDate: IsoDate;
  source?: string;
  /** Marca exacta del alta si difiere de `ctx.clock.now()` (para insertar lotes con distintas fechas de una vez). */
  at?: string;
  target: VoucherTarget;
}

type Uow = Pick<UowCtx, 'tx' | 'clock' | 'ids' | 'touch'>;

/** Una nota de crédito va al revés que el dinero: lo que me devuelve un proveedor entra, y la nota me la dio él. */
export const sideOf = (direction: Direction, number: string | null): Voucher['side'] =>
  (direction === 'in') === isCreditNote(number) ? 'received' : 'issued';

/** Siempre con las claves en el mismo orden: dos iguales se guardan igual. */
export function extraJson(extra: VoucherDetails['extra']): string {
  const entries = Object.entries(extra ?? {}).filter(([, v]) => v !== undefined && !(Array.isArray(v) && v.length === 0));
  return JSON.stringify(Object.fromEntries(entries.sort(([a], [b]) => (a < b ? -1 : 1))));
}

const linkRecord = (ctx: Uow, voucherId: Id, target: VoucherTarget, at: string): VoucherLinkRecord => ({
  id: ctx.ids.next(),
  voucher_id: voucherId,
  transaction_id: 'transactionId' in target ? target.transactionId : null,
  debt_entry_id: 'debtEntryId' in target ? target.debtEntryId : null,
  invoice_id: 'invoiceId' in target ? target.invoiceId : null,
  created_at: at,
});

export function voucherRecord(ctx: Uow, workspaceId: Id, v: Omit<NewVoucher, 'target'>, at: string): VoucherRecord {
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
    details: extraJson(v.extra),
  };
}

/**
 * Anota comprobantes ya validados y sus enlaces. Un número propio que ya existe no se repite: se enlaza con el que hay
 * (dos cobros de la misma factura). Los recibidos sí pueden repetirse, y de eso se avisa; con `shared` son las partes de
 * un mismo recibo, y a igual número, un solo papel. Devuelve el id de cada uno.
 */
export async function insertVouchers(ctx: Uow, workspaceId: Id, items: readonly NewVoucher[], opts: { shared?: boolean } = {}): Promise<Id[]> {
  if (items.length === 0) return [];
  const defaultAt = ctx.clock.now().toISOString();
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
    const at = v.at ?? defaultAt;
    const once = v.number !== null && (v.side === 'issued' || opts.shared === true) ? v.number : null;
    let id = once === null ? undefined : known.get(once);
    if (id === undefined) {
      const record = voucherRecord(ctx, workspaceId, v, at);
      records.push(record);
      id = record.id;
      if (once !== null) known.set(once, id);
    }
    links.push(linkRecord(ctx, id, v.target, at));
    return id;
  });
  const steps = [
    ...multiInsertSteps('vouchers', records.map((r) => recordValues('vouchers', r)), 200),
    ...multiInsertSteps('voucher_links', links.map((r) => recordValues('voucher_links', r)), 200),
  ];
  await runSeries(ctx.tx, steps);
  ctx.touch('vouchers', 'voucher_links');
  await advanceSequences(ctx, workspaceId, records);
  return ids;
}

/**
 * Se deshizo lo que respaldaban: el papel que no respalda nada más se anula y su número queda libre, y el que comparte con
 * otras cosas se queda con lo de ellas. Devuelve las líneas del historial.
 */
export async function releaseVouchers(ctx: Uow, target: VoucherTarget, void_: { code?: number | null; reason?: string | null } = {}): Promise<AuditRecordInput['changes']> {
  const [column, id] = 'transactionId' in target ? ['transaction_id', target.transactionId] : 'debtEntryId' in target ? ['debt_entry_id', target.debtEntryId] : ['invoice_id', target.invoiceId];
  const now = ctx.clock.now().toISOString();
  const { changes } = await ctx.tx.run(
    `UPDATE vouchers SET voided_at = ?, void_code = ?, void_reason = ?, updated_at = ?
     WHERE voided_at IS NULL AND id IN (SELECT l.voucher_id FROM voucher_links l WHERE l.${column} = ?)
       AND NOT EXISTS (SELECT 1 FROM voucher_links o WHERE o.voucher_id = vouchers.id AND o.${column} IS NOT ?)`,
    [now, void_.code ?? null, void_.reason ?? null, now, id, id],
  );
  if (changes > 0) ctx.touch('vouchers');
  return settleTargets(ctx, [id]);
}
/** La vuelta atrás de `releaseVouchers`: vuelve a valer lo que se anuló con ella (`at`), si nadie usó ya ese número. */
export async function unreleaseVouchers(ctx: Uow, workspaceId: Id, target: { debtEntryId: Id }, at: Timestamp): Promise<AuditRecordInput['changes']> {
  const gone = await ctx.tx.all<{ id: Id; side: string; number: string | null }>(
    `SELECT v.id, v.side, v.number FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id
     WHERE l.debt_entry_id = ? AND v.voided_at = ? AND v.void_code IS NULL AND v.void_reason IS NULL ORDER BY v.id`,
    [target.debtEntryId, at],
  );
  for (const v of gone) {
    if (v.side === 'issued' && v.number !== null) await assertIssuedFree(ctx.tx, workspaceId, v.number, v.id);
    await ctx.tx.run('UPDATE vouchers SET voided_at = NULL, updated_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), v.id]);
    ctx.touch('vouchers');
  }
  return settleTargets(ctx, [target.debtEntryId]);
}

// ── Un papel unido cuando algo de él está anulado ────────────────────────────────────
//
// Al unir, los importes de cada copia se suman en el papel que se queda, y la copia, anulada, conserva sus enlaces y los
// suyos: con eso se sabe qué puso cada cosa. Lo de algo anulado se aparta (`extra.aside`) y vuelve al restaurarlo. Es la
// misma cuenta que separar, sin deshacer la unión. Lo que enseña el papel es siempre lo de lo que sigue vivo.

const AMOUNT_COLUMNS = {
  goodsMinor: 'goods_minor',
  servicesMinor: 'services_minor',
  selectiveMinor: 'selective_minor',
  otherTaxesMinor: 'other_taxes_minor',
  tipMinor: 'tip_minor',
  vatToCostMinor: 'vat_to_cost_minor',
  // Este va en `details`; en el historial, con su nombre: el bloque entero no se puede decir en palabras.
  proportionalMinor: 'proportional_minor',
} as const;
type AmountKey = keyof typeof AMOUNT_COLUMNS;
export type VoucherAmounts = Record<AmountKey, Minor>;
const AMOUNTS = Object.keys(AMOUNT_COLUMNS) as AmountKey[];

const amounts = (of: (k: AmountKey) => Minor): VoucherAmounts => Object.fromEntries(AMOUNTS.map((k) => [k, of(k)])) as VoucherAmounts;
/** Los importes propios de un comprobante ya leído. */
export const amountsOf = (v: Pick<Voucher, Exclude<AmountKey, 'proportionalMinor'> | 'extra'>): VoucherAmounts =>
  amounts((k) => (k === 'proportionalMinor' ? (v.extra.proportionalMinor ?? 0) : v[k]));
const amountDiff = (voucherId: Id, a: VoucherAmounts, b: VoucherAmounts): AuditRecordInput['changes'] =>
  AMOUNTS.filter((k) => a[k] !== b[k]).map((k) => ({ entityId: voucherId, path: AMOUNT_COLUMNS[k], old: a[k], new: b[k] }));
/** Qué cambió en ellos, para el historial. */
export const amountLines = (before: Voucher, after: Voucher): AuditRecordInput['changes'] => amountDiff(after.id, amountsOf(before), amountsOf(after));

/** Lo que un comprobante respaldaba y respalda, para el historial. */
export function linkLines(voucherId: Id, before: readonly VoucherTarget[], after: readonly VoucherTarget[]): AuditRecordInput['changes'] {
  const of = (list: readonly VoucherTarget[]) => new Map(list.map((t) => COLUMN(t)).map(([column, id]) => [id, column]));
  const [was, is] = [of(before), of(after)];
  return [...new Set([...was.keys(), ...is.keys()])]
    .filter((id) => was.has(id) !== is.has(id))
    .map((id) => ({ entityId: voucherId, path: `link:${id}`, old: was.get(id) ?? null, new: is.get(id) ?? null }));
}

/** El día con el que un comprobante entra en lo cerrado, como lo mira la base (005, closed_voucher_*). */
export const paperDate = (docDate: IsoDate, reportMonth: string): IsoDate => (docDate.slice(0, 7) === reportMonth ? docDate : monthRange(reportMonth).to);

interface Paper {
  id: Id;
  workspaceId: Id;
  side: string;
  number: string;
  docDate: IsoDate;
  reportMonth: string;
  /** Lo que enseña. */
  shown: VoucherAmounts;
  /** Lo apartado por anulado. */
  aside: VoucherAmounts;
  extra: VoucherExtra;
  voidedAt: string | null;
  links: Array<{ target: Id; alive: boolean }>;
}

/** Si lo que enlaza la fila `l` de `voucher_links` sigue en el libro: lo anulado no cuenta. */
export const LIVE_LINK = `CASE WHEN l.transaction_id IS NOT NULL THEN EXISTS (SELECT 1 FROM transactions t WHERE t.id = l.transaction_id AND t.status = 'active')
  WHEN l.debt_entry_id IS NOT NULL THEN EXISTS (SELECT 1 FROM debt_entries e WHERE e.id = l.debt_entry_id AND e.voided_at IS NULL)
  ELSE EXISTS (SELECT 1 FROM invoices i WHERE i.id = l.invoice_id AND i.status = 'issued') END`;

async function papers(tx: Pick<SqlExecutor, 'all'>, where: string, params: ReadonlyArray<string | null>): Promise<Paper[]> {
  const rows = await tx.all<VoucherRecord & { links: string }>(
    `SELECT v.id, v.workspace_id, v.side, v.number, v.doc_date, v.report_month, v.goods_minor, v.services_minor, v.selective_minor,
       v.other_taxes_minor, v.tip_minor, v.vat_to_cost_minor, v.details, v.voided_at,
       (SELECT json_group_array(json_object('target', COALESCE(l.transaction_id, l.debt_entry_id, l.invoice_id), 'alive', ${LIVE_LINK}))
        FROM voucher_links l WHERE l.voucher_id = v.id) AS links
     FROM vouchers v WHERE ${where}`,
    [...params],
  );
  return rows.map((r) => {
    const { aside = {}, ...extra } = JSON.parse(r.details) as VoucherExtra;
    return {
      id: r.id, workspaceId: r.workspace_id, side: r.side, number: r.number!, docDate: r.doc_date, reportMonth: r.report_month, voidedAt: r.voided_at, extra,
      shown: amounts((k) => Number(k === 'proportionalMinor' ? (extra.proportionalMinor ?? 0) : r[AMOUNT_COLUMNS[k]])),
      aside: amounts((k) => aside[k] ?? 0),
      links: (JSON.parse(r.links) as Array<{ target: Id; alive: 0 | 1 }>).map((l) => ({ target: l.target, alive: l.alive === 1 })),
    };
  });
}

/** Las copias que soltó lo que se unió a este papel. */
const copiesOf = (tx: Pick<SqlExecutor, 'all'>, v: Paper): Promise<Paper[]> =>
  papers(tx, 'v.workspace_id = ? AND v.number = ? AND v.side = ? AND v.id <> ? AND v.voided_at IS NOT NULL AND v.void_code IS NULL AND v.void_reason IS NULL',
    [v.workspaceId, v.number, v.side, v.id]);

const full = (v: Paper): VoucherAmounts => amounts((k) => v.shown[k] + v.aside[k]);

/**
 * Cómo se reparte un papel entre las copias que lleva dentro (las más grandes: una copia puede llevar otras) y lo que era
 * suyo de antes de unir nada.
 */
function sharesOf(v: Paper, copies: readonly Paper[], inner: boolean): { top: Paper[]; own: Paper['links']; ownMinor: VoucherAmounts } {
  const mine = new Set(v.links.map((l) => l.target));
  const covers = (a: Paper, b: Paper) => b.links.every((l) => a.links.some((x) => x.target === l.target));
  const top: Paper[] = [];
  const within = copies.filter((c) => c.links.length > 0 && c.links.every((l) => mine.has(l.target)) && (!inner || c.links.length < v.links.length));
  for (const c of within.toSorted((a, b) => b.links.length - a.links.length || b.voidedAt!.localeCompare(a.voidedAt!))) {
    if (!top.some((t) => covers(t, c))) top.push(c);
  }
  const own = v.links.filter((l) => !top.some((c) => c.links.some((x) => x.target === l.target)));
  const whole = full(v);
  return { top, own, ownMinor: amounts((k) => Math.max(0, whole[k] - top.reduce((n, c) => n + full(c)[k], 0))) };
}

/** Lo de este papel que es de algo anulado. Sin nada unido no se aparta nada: es el papel de una sola cosa. */
function deadOf(v: Paper, copies: readonly Paper[], inner = false): VoucherAmounts {
  const { top, own, ownMinor } = sharesOf(v, copies, inner);
  if (!inner && top.length === 0) return amounts(() => 0);
  const dead = top.map((c) => deadOf(c, copies, true));
  const ownGone = own.length > 0 && own.every((l) => !l.alive);
  const whole = full(v);
  return amounts((k) => Math.min(whole[k], dead.reduce((n, d) => n + d[k], ownGone ? ownMinor[k] : 0)));
}

/** Escribe lo que enseña un papel y lo que se le aparta. Devuelve sus líneas del historial; con su mes cerrado, no. */
async function writePaper(ctx: Uow, v: Paper, shown: VoucherAmounts, aside: VoucherAmounts): Promise<AuditRecordInput['changes']> {
  if (AMOUNTS.every((k) => shown[k] === v.shown[k] && aside[k] === v.aside[k])) return [];
  assertOpenDates(await closedThrough(ctx.tx, v.workspaceId), [paperDate(v.docDate, v.reportMonth)], { voucherId: v.id });
  const { proportionalMinor: _was, ...rest } = v.extra;
  const set = Object.fromEntries(AMOUNTS.filter((k) => aside[k] !== 0).map((k) => [k, aside[k]]));
  const details = extraJson({ ...rest, proportionalMinor: shown.proportionalMinor || undefined, aside: Object.keys(set).length === 0 ? undefined : set });
  const columns = AMOUNTS.filter((k) => k !== 'proportionalMinor');
  await ctx.tx.run(
    `UPDATE vouchers SET ${columns.map((k) => `${AMOUNT_COLUMNS[k]} = ?`).join(', ')}, details = ?, updated_at = ? WHERE id = ?`,
    [...columns.map((k) => shown[k]), details, ctx.clock.now().toISOString(), v.id],
  );
  ctx.touch('vouchers');
  return AMOUNTS.filter((k) => shown[k] !== v.shown[k]).map((k) => ({ entityId: v.id, path: AMOUNT_COLUMNS[k], old: v.shown[k], new: shown[k] }));
}

const vigentes = (tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<Paper[]> =>
  papers(tx, 'v.id IN (SELECT value FROM json_each(?)) AND v.voided_at IS NULL AND v.number IS NOT NULL', [JSON.stringify(ids)]);

/** Pone cada papel como toca según lo que de él sigue vivo. Se puede repetir: sale lo mismo. */
export async function settleVouchers(ctx: Uow, ids: readonly Id[]): Promise<AuditRecordInput['changes']> {
  if (ids.length === 0) return [];
  const changes: AuditRecordInput['changes'] = [];
  for (const v of await vigentes(ctx.tx, ids)) {
    const dead = deadOf(v, await copiesOf(ctx.tx, v));
    const whole = full(v);
    changes.push(...(await writePaper(ctx, v, amounts((k) => whole[k] - dead[k]), dead)));
  }
  return changes;
}

/** Lo mismo, dicho por lo que respaldan. */
export async function settleTargets(ctx: Uow, targets: readonly Id[]): Promise<AuditRecordInput['changes']> {
  if (targets.length === 0) return [];
  const rows = await ctx.tx.all<{ id: Id }>(
    `SELECT DISTINCT l.voucher_id AS id FROM json_each(?) j CROSS JOIN voucher_links l
       ON l.transaction_id = j.value OR l.debt_entry_id = j.value OR l.invoice_id = j.value`,
    [JSON.stringify(targets)],
  );
  return settleVouchers(ctx, rows.map((r) => r.id));
}

/** Antes de unir o separar: el papel vuelve a enseñar todo, lo anulado también. Luego se llama a `settleVouchers`. */
export async function wholeVouchers(ctx: Uow, ids: readonly Id[]): Promise<void> {
  for (const v of await vigentes(ctx.tx, ids)) await writePaper(ctx, v, full(v), amounts(() => 0));
}

/** Entran en un papel los importes de una copia (`sign` 1) o salen de él (-1), sin bajar de cero. */
export async function shiftAmounts(ctx: Uow, voucherId: Id, delta: VoucherAmounts, sign: 1 | -1): Promise<void> {
  const [v] = await vigentes(ctx.tx, [voucherId]);
  if (v !== undefined) await writePaper(ctx, v, amounts((k) => Math.max(0, v.shown[k] + sign * delta[k])), v.aside);
}

// ── Separar ──────────────────────────────────────────────────────────────────────────

const COLUMN = (t: VoucherTarget): readonly [column: 'transaction_id' | 'debt_entry_id' | 'invoice_id', id: Id] =>
  'transactionId' in t ? ['transaction_id', t.transactionId] : 'debtEntryId' in t ? ['debt_entry_id', t.debtEntryId] : ['invoice_id', t.invoiceId];

const linkedTo = async (tx: Pick<SqlExecutor, 'all'>, voucherId: Id): Promise<VoucherTarget[]> =>
  (await tx.all<{ t: Id | null; e: Id | null; i: Id | null }>('SELECT transaction_id AS t, debt_entry_id AS e, invoice_id AS i FROM voucher_links WHERE voucher_id = ? ORDER BY created_at, id', [voucherId])).map(
    (l) => (l.t !== null ? { transactionId: l.t } : l.e !== null ? { debtEntryId: l.e } : { invoiceId: l.i! }),
  );

const unlinkRow = async (ctx: Uow, voucherId: Id, target: VoucherTarget): Promise<number> => {
  const [column, id] = COLUMN(target);
  return (await ctx.tx.run(`DELETE FROM voucher_links WHERE voucher_id = ? AND ${column} = ?`, [voucherId, id])).changes;
};

/** La copia propia que algo soltó al unirse a `v`: la última, si hubo varias. */
async function copyFor(tx: Pick<SqlExecutor, 'all'>, v: Paper, target: VoucherTarget): Promise<Paper | null> {
  const [, id] = COLUMN(target);
  const found = (await copiesOf(tx, v)).filter((c) => c.links.some((l) => l.target === id));
  return found.toSorted((a, b) => b.voidedAt!.localeCompare(a.voidedAt!))[0] ?? null;
}

/** La copia vuelve a ser un papel aparte, con lo que respaldaba y sus importes. */
async function revive(ctx: Uow, voucherId: Id, copy: Paper): Promise<void> {
  await ctx.tx.run('UPDATE vouchers SET voided_at = NULL, updated_at = ? WHERE id = ?', [ctx.clock.now().toISOString(), copy.id]);
  // Lo que entró junto se va junto.
  for (const t of await linkedTo(ctx.tx, copy.id)) await unlinkRow(ctx, voucherId, t);
  await shiftAmounts(ctx, voucherId, full(copy), -1);
}

/** El día de lo que se separa, esté anulado o no. */
async function dateOf(tx: Pick<SqlExecutor, 'get'>, target: VoucherTarget): Promise<IsoDate> {
  const [column, id] = COLUMN(target);
  const table = column === 'transaction_id' ? 'transactions' : column === 'debt_entry_id' ? 'debt_entries' : 'invoices';
  return (await tx.get<{ d: IsoDate }>(`SELECT ${column === 'invoice_id' ? 'issue_date' : 'date'} AS d FROM ${table} WHERE id = ?`, [id]))!.d;
}

/**
 * Saca algo de un papel. Lo que se separa no se queda sin su número: recupera su copia o, si el papel era suyo, los demás
 * recuperan la de ellos. `written`: ya se sabe que lo llevaba escrito. `restore`: es la vuelta atrás de un enlace, así que
 * recupera su copia si la tenía y no se inventa ninguna. false: no lo respaldaba. Con el papel entero (`wholeVouchers`) y
 * antes de `settleVouchers`.
 */
export async function detach(ctx: Uow, voucherId: Id, target: VoucherTarget, opts: { written?: boolean; restore?: boolean } = {}): Promise<boolean> {
  const [v] = await vigentes(ctx.tx, [voucherId]);
  if ((await unlinkRow(ctx, voucherId, target)) === 0) return false;
  if (v === undefined) return true; // dijo que no tiene: no hay número ni importes que devolver
  const [column, id] = COLUMN(target);
  const holds = await ctx.tx.get(`SELECT 1 FROM voucher_links l JOIN vouchers o ON o.id = l.voucher_id AND o.voided_at IS NULL WHERE l.${column} = ?`, [id]);
  if (holds !== undefined) return true;
  const own = await copyFor(ctx.tx, v, target);
  if (own !== null) {
    await revive(ctx, v.id, own);
    return true;
  }
  if (opts.restore === true) return true;
  const rest = await linkedTo(ctx.tx, v.id);
  if (rest.length === 0) return true;
  // Un anulado sin copia no cuenta: es como estaba antes de cambiar de cuenta lo que ahora se separa.
  const copied = new Set((await copiesOf(ctx.tx, v)).flatMap((c) => c.links.map((l) => l.target)));
  const gone = new Set(v.links.filter((l) => !l.alive && !copied.has(l.target)).map((l) => l.target));
  const others = rest.filter((r) => !gone.has(COLUMN(r)[1]));
  const theirs = others.length === 0 ? null : await copyFor(ctx.tx, v, others[0]!);
  const covered = new Set(theirs?.links.map((l) => l.target));
  if (theirs !== null && others.every((r) => covered.has(COLUMN(r)[1]))) {
    await revive(ctx, v.id, theirs);
    await ctx.tx.run(insertSql('voucher_links'), recordValues('voucher_links', linkRecord(ctx, v.id, target, ctx.clock.now().toISOString())));
    return true;
  }
  // Sin copia a la que volver: la tiene quien lleva el número escrito, y un cargo, que no tiene dónde más guardarlo.
  if (column === 'invoice_id') return true;
  if (opts.written !== true && column === 'transaction_id' && !(await ctx.tx.get("SELECT 1 FROM transaction_field_values x JOIN fields f ON f.id = x.field_id AND f.role = 'reference' WHERE x.transaction_id = ? AND x.value_text = ?", [id, v.number]))) return true;
  // Si cada uno de los que quedan tiene lo suyo en su copia, lo demás era del que se va. Si no, no se sabe y se queda.
  const [left] = await vigentes(ctx.tx, [v.id]);
  const shares = sharesOf(left!, await copiesOf(ctx.tx, left!), false);
  const mine = shares.top.length > 0 && shares.own.every((l) => !l.alive) ? shares.ownMinor : null;
  const [made] = await insertVouchers(ctx, v.workspaceId, [{ side: v.side as Voucher['side'], number: v.number, docDate: await dateOf(ctx.tx, target), target }], { shared: false });
  if (mine !== null) {
    await shiftAmounts(ctx, v.id, mine, -1);
    await shiftAmounts(ctx, made!, mine, 1);
  }
  return true;
}

/**
 * A lo que está por cambiar de número (o por quedarse sin él) y comparte un papel unido se le separa primero: se lleva
 * lo suyo, como al separar a mano. Devuelve las líneas del historial: con ellas, deshacer lo vuelve a unir.
 */
async function leaveJoined(ctx: Uow, linked: readonly LinkedVoucher[], keeps: (id: Id, v: LinkedVoucher) => boolean): Promise<AuditRecordInput['changes']> {
  const changes: AuditRecordInput['changes'] = [];
  for (const v of linked) {
    const leaving = [...v.members].filter((id) => !keeps(id, v));
    if (leaving.length === 0) continue;
    const [paper] = await vigentes(ctx.tx, [v.id]);
    if (paper === undefined || sharesOf(paper, await copiesOf(ctx.tx, paper), false).top.length === 0) continue;
    const held = await linkedTo(ctx.tx, v.id);
    await wholeVouchers(ctx, [v.id]);
    for (const id of leaving) await detach(ctx, v.id, { transactionId: id }, { written: true });
    await settleVouchers(ctx, [v.id]);
    await settleTargets(ctx, leaving);
    const [left] = await vigentes(ctx.tx, [v.id]);
    changes.push(...linkLines(v.id, held, await linkedTo(ctx.tx, v.id)), ...amountDiff(v.id, paper.shown, left!.shown));
  }
  return changes;
}

// ── El campo «Comprobante» de un movimiento ──────────────────────────────────────────

/** Un NCF bien escrito se guarda siempre igual («b01-123» → «B0100000123»): así se busca y se compara. */
export function canonicalVouchers<V extends FieldValue | null>(ctx: WorkspaceContext, values: Readonly<Record<Id, V>>): Record<Id, V> {
  const out: Record<Id, V> = { ...values };
  for (const [fieldId, v] of Object.entries(out)) {
    if (v?.type !== 'text' || ctx.fields.get(fieldId)?.role !== 'reference') continue;
    const parsed = parseVoucher(v.value);
    if (parsed.ok) out[fieldId] = { ...v, value: parsed.value.value };
  }
  return out;
}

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
    return number === null ? [] : [{ side: sideOf(t.direction, number), number, docDate: t.date, target: { transactionId: t.id } } satisfies NewVoucher];
  });
}

/** Lo que hace falta de un movimiento para seguirle el papel. */
type Holder = Pick<Transaction, 'id' | 'workspaceId' | 'kind' | 'direction' | 'date' | 'values'>;

interface LinkedVoucher {
  id: Id;
  side: string;
  number: string | null;
  docDate: IsoDate;
  reportMonth: string;
  source: string;
  /** Cuántas cosas vigentes respalda en total, también fuera de estos movimientos. */
  links: number;
  /** Cuáles de estos movimientos. */
  members: Set<Id>;
}

async function linkedVouchers(tx: Pick<SqlExecutor, 'all'>, ids: readonly Id[]): Promise<LinkedVoucher[]> {
  const rows = await tx.all<{ id: string; side: string; number: string | null; doc_date: string; report_month: string; source: string; links: number; transaction_id: string }>(
    `SELECT v.id, v.side, v.number, v.doc_date, v.report_month, v.source, l.transaction_id,
       (SELECT COUNT(*) FROM voucher_links x LEFT JOIN transactions o ON o.id = x.transaction_id
         WHERE x.voucher_id = v.id AND (o.id IS NULL OR o.status = 'active' OR o.id IN (SELECT value FROM json_each(?1)))) AS links
     FROM voucher_links l JOIN vouchers v ON v.id = l.voucher_id
     WHERE l.transaction_id IN (SELECT value FROM json_each(?1)) AND v.voided_at IS NULL ORDER BY v.created_at, v.id`,
    [JSON.stringify(ids)],
  );
  const out = new Map<Id, LinkedVoucher>();
  for (const r of rows) {
    const known = out.get(r.id);
    if (known) known.members.add(r.transaction_id);
    else {
      const v = { id: r.id, side: r.side, number: r.number, docDate: r.doc_date, reportMonth: r.report_month, source: r.source, links: Number(r.links) };
      out.set(r.id, { ...v, members: new Set([r.transaction_id]) });
    }
  }
  return [...out.values()];
}

/** Vuelve el comprobante que se anuló al juntar estas partes, si su número sigue libre. */
async function reviveVoucher(ctx: Uow, workspaceId: Id, side: Voucher['side'], number: string, ids: readonly Id[], now: string): Promise<boolean> {
  const { changes } = await ctx.tx.run(
    `UPDATE vouchers SET voided_at = NULL, updated_at = ?1 WHERE id = (
       SELECT v.id FROM vouchers v JOIN voucher_links l ON l.voucher_id = v.id
       WHERE v.workspace_id = ?2 AND v.side = ?3 AND v.number = ?4 AND v.voided_at IS NOT NULL AND v.void_code IS NULL AND v.void_reason IS NULL
         AND l.transaction_id IN (SELECT value FROM json_each(?5))
         AND (v.side = 'received' OR NOT EXISTS (SELECT 1 FROM vouchers o WHERE o.workspace_id = ?2 AND o.side = 'issued' AND o.number = ?4 AND o.voided_at IS NULL))
       ORDER BY v.voided_at DESC, v.id LIMIT 1)`,
    [now, workspaceId, side, number, JSON.stringify(ids)],
  );
  if (changes > 0) ctx.touch('vouchers');
  return changes > 0;
}

/**
 * Cambió un movimiento, o un recibo entero (sus partes comparten papel): el comprobante lo sigue. `befores` y `afters`
 * son los de antes y los de después; una parte puede haber nacido o haberse juntado. Sin NCF antes ni después no va a
 * la base.
 *
 * Solo se mueve lo que nació del campo: un comprobante que se anuló o se enlazó aparte se queda como está.
 */
export async function syncVouchers(ctx: Uow, ws: WorkspaceContext, befores: readonly Holder[], afters: readonly Holder[]): Promise<AuditRecordInput['changes']> {
  const before = befores[0]!;
  const after = afters[0]!;
  const old = new Map(befores.map((t) => [t.id, writtenVoucher(ws, t)]));
  const next = new Map(afters.map((t) => [t.id, writtenVoucher(ws, t)]));
  const olds = new Set([...old.values()].filter((n) => n !== null));
  const news = new Set([...next.values()].filter((n) => n !== null));
  if (olds.size === 0 && news.size === 0) return [];
  const moved = before.date !== after.date;
  const turned = before.direction !== after.direction;
  const ids = [...new Set([...old.keys(), ...next.keys()])];
  if (!moved && !turned && ids.every((id) => old.has(id) && next.has(id) && old.get(id) === next.get(id))) return [];

  const now = ctx.clock.now().toISOString();
  const held = async () => (await linkedVouchers(ctx.tx, ids)).filter((v) => v.number !== null && olds.has(v.number));
  let linked = await held();
  const keeps = (id: Id, v: LinkedVoucher) => next.get(id) === v.number && !turned;
  const separated = await leaveJoined(ctx, linked, keeps);
  if (separated.length > 0) {
    ctx.touch('vouchers', 'voucher_links');
    linked = await held();
  }
  // El papel solo de este recibo cambia con él. El que respalda más cosas (o es de una factura) se queda como está.
  const mine = (v: LinkedVoucher) => v.links === v.members.size && v.source !== 'invoice';
  const write = async (v: LinkedVoucher, number: string) => {
    const follows = moved && v.docDate === before.date;
    const docDate = follows ? after.date : v.docDate;
    const reportMonth = follows && v.reportMonth === before.date.slice(0, 7) ? after.date.slice(0, 7) : v.reportMonth;
    if (number === v.number && docDate === v.docDate && reportMonth === v.reportMonth) return;
    await ctx.tx.run('UPDATE vouchers SET number = ?, doc_date = ?, report_month = ?, updated_at = ? WHERE id = ?', [number, docDate, reportMonth, now, v.id]);
    if (number !== v.number) await advanceSequences(ctx, after.workspaceId, [{ side: v.side, number }]);
    ctx.touch('vouchers');
  };

  /** Qué movimientos de aquí le quedan a cada comprobante. Los que no salen aquí se sueltan. */
  const holders = new Map<Id, Set<Id>>();
  for (const number of news) {
    const side = sideOf(after.direction, number);
    const own = afters.filter((t) => next.get(t.id) === number);
    let v = linked.find((x) => x.number === number && x.side === side);
    if (v !== undefined) {
      if (mine(v)) await write(v, number);
    } else if (olds.has(number) && !turned) {
      continue; // se anuló aparte o viene de antes de que hubiera tabla
    } else {
      const renamed = linked.find((x) => x.side === side && mine(x) && !news.has(x.number!) && !holders.has(x.id));
      const taken =
        renamed !== undefined && side === 'issued'
          ? await ctx.tx.get<{ id: string }>("SELECT id FROM vouchers WHERE workspace_id = ? AND side = 'issued' AND number = ? AND voided_at IS NULL", [after.workspaceId, number])
          : undefined;
      if (renamed === undefined || taken !== undefined) {
        // La parte que se juntó y vuelve a repartirse recupera su papel, con lo que se le había anotado.
        if (!(await reviveVoucher(ctx, after.workspaceId, side, number, own.map((t) => t.id), now))) {
          await insertVouchers(ctx, after.workspaceId, vouchersOf(ws, own), { shared: true });
        }
        continue;
      }
      await write(renamed, number);
      v = renamed;
    }
    holders.set(v.id, new Set(own.map((t) => t.id)));
    const missing = own.filter((t) => !v.members.has(t.id));
    if (missing.length > 0) {
      await ctx.tx.runMany(insertSql('voucher_links'), missing.map((t) => recordValues('voucher_links', linkRecord(ctx, v.id, { transactionId: t.id }, now))));
      ctx.touch('voucher_links');
    }
  }
  for (const v of linked) {
    const stays = holders.get(v.id) ?? new Set<Id>();
    const gone = [...v.members].filter((id) => !stays.has(id));
    if (gone.length === 0) continue;
    const voided = stays.size === 0 && mine(v);
    // El papel que se anula porque su parte se juntó conserva el enlace, como la copia anulada de vouchers.ts: es como se
    // encuentra si la parte vuelve. Lo que sigue a la vista se suelta, para que no parezca que aún tiene comprobante.
    const unlinked = voided ? gone.filter((id) => next.has(id)) : gone;
    await ctx.tx.runMany('DELETE FROM voucher_links WHERE voucher_id = ? AND transaction_id = ?', unlinked.map((id) => [v.id, id]));
    if (voided) await ctx.tx.run('UPDATE vouchers SET voided_at = ?, updated_at = ? WHERE id = ?', [now, now, v.id]);
    ctx.touch('vouchers', 'voucher_links');
  }
  return separated;
}

/** Lo mismo cuando el campo cambió en muchos movimientos a la vez (bulk.ts). No va a la base si no era el del comprobante. */
export async function syncVoucherWrites(
  ctx: Uow,
  ws: WorkspaceContext,
  writes: ReadonlyArray<{ id: Id; fieldId: Id; old: FieldValue | null; value: FieldValue | null }>,
): Promise<AuditRecordInput['changes']> {
  const mine = writes.filter((w) => ws.fields.get(w.fieldId)?.role === 'reference');
  if (mine.length === 0) return [];
  const rows = await ctx.tx.all<{ id: Id; kind: Transaction['kind']; direction: Transaction['direction']; date: IsoDate; receipt: Id }>(
    `SELECT t.id, t.kind, t.direction, t.date, COALESCE((SELECT g.group_id FROM transaction_groups g WHERE g.transaction_id = t.id), t.id) AS receipt
     FROM transactions t WHERE t.id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...new Set(mine.map((w) => w.id))])],
  );
  const receipts = new Map<Id, typeof rows>();
  for (const r of rows) receipts.set(r.receipt, [...(receipts.get(r.receipt) ?? []), r]);
  const values = (id: Id, pick: 'old' | 'value'): FieldValues =>
    Object.fromEntries(mine.flatMap((w): Array<[Id, FieldValue]> => (w.id === id && w[pick] !== null ? [[w.fieldId, w[pick]]] : [])));
  const changes: AuditRecordInput['changes'] = [];
  for (const parts of receipts.values()) {
    const as = (pick: 'old' | 'value'): Holder[] => parts.map((t) => ({ ...t, workspaceId: ws.workspace.id, values: values(t.id, pick) }));
    changes.push(...(await syncVouchers(ctx, ws, as('old'), as('value'))));
  }
  return changes;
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
