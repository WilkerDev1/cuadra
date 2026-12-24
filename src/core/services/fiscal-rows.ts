// Del libro a las filas que piden los formatos (ARCHITECTURE.md 3.16). Una fila por comprobante, tal como estaba al
// terminar el mes: con lo pagado hasta ese día y lo retenido en él. Las reglas de cada formato están en fiscal/do.
//
// Lo que Impuestos cuenta y ningún formato admite (una compra sin comprobante, por ejemplo) no se esconde: sale en
// `outside`, y con ello las dos cifras se explican una con otra.
import { monthRange } from '../dates';
import type { Collected, CollectionMethod } from '../fiscal/do/exports/f607';
import type { VoidedRow } from '../fiscal/do/exports/f608';
import type { ForeignPaymentRow } from '../fiscal/do/exports/f609';
import { ir17Box, type WithheldEntry } from '../fiscal/do/sheets/ir17';
import type { It1Input, It1Purchase, It1Sale, SaleTreatment } from '../fiscal/do/sheets/it1';
import { mulDiv } from '../fiscal/do/rounding';
import { abroadBox, abroadConcept } from '../fiscal/do/withholding';
import type { FiscalProfile } from '../fiscal/do/types';
import { isLateNote } from '../fiscal/do/vat-credit';
import { parseVoucher, type Voucher as ReadVoucher } from '../fiscal/voucher';
import type { SqlExecutor } from '../ports';
import { shareOut } from '../split';
import { isVatWithholding } from '../tax-math';
import type { AccountType, EntityRef, Id, IsoDate, Minor, Tax } from '../types';
import { loadLedgers, type DebtLedger } from './debt-store';
import { localDay } from './schedule-store';
import { readWsSetting } from './settings';
import { loadTaxDocuments, loadTaxes, reportMonthOf, type TaxDocument, type TaxVoucher } from './taxes';

/** Por qué algo que cuenta en Impuestos no puede ir en el IT-1. */
export type OutsideReason =
  | 'no_voucher' // compra con ITBIS y sin comprobante válido
  | 'not_deductible' // consumo: ese comprobante no va al 606
  | 'proportional' // la parte del ITBIS que el coeficiente no deja adelantar
  | 'withheld_no_voucher' // se retuvo ITBIS a una compra sin comprobante
  | 'rounding'; // la hoja calcula sobre el total y cada factura, por su lado
export interface Outside {
  reason: OutsideReason;
  /** Lo que Impuestos adelanta (o retiene) y la hoja no; en `rounding`, lo que la hoja cobra de más. */
  amountMinor: Minor;
  ref: EntityRef | null;
}

/** Un comprobante con todo lo que respalda. */
export interface VoucherGroup {
  id: Id;
  docs: TaxDocument[];
  voucher: TaxVoucher | null;
  read: ReadVoucher | null;
  ref: EntityRef;
}

export interface FiscalRows {
  month: string;
  taxes: ReadonlyMap<Id, Tax>;
  /** Todo lo que tiene que ver con el mes, para `positionOf`. */
  documents: TaxDocument[];
  /** Lo que se informa en el mes. */
  groups: VoucherGroup[];
  /** Eso y lo de otros meses que se pagó o se retuvo en este. */
  all: VoucherGroup[];
  purchases: It1Purchase[];
  sales: It1Sale[];
  /** Pagos al exterior con comprobante propio. */
  foreign: ForeignPaymentRow[];
  voided: VoidedRow[];
  isr: WithheldEntry[];
  /** Lo que se anotó que retuvo la tarjeta este mes (casilla 27 del Anexo A). null: no se ha contestado. */
  cardWithheldMinor: Minor | null;
  /** ITBIS que me retuvieron en ventas sin comprobante propio (liquidaciones de tarjetas, por ejemplo). */
  withheld: Array<NonNullable<It1Input['withheld']>[number]>;
  otherPositive: Array<NonNullable<It1Input['otherPositive']>[number]>;
  otherNegative: Array<NonNullable<It1Input['otherNegative']>[number]>;
  outside: Outside[];
  /** Qué abrir para cada fila. */
  refs: Map<Id, EntityRef>;
}

/** Un pago aplicado a una compra o una venta a crédito. */
interface Applied {
  date: IsoDate;
  amountMinor: Minor;
  transactionId: Id | null;
  vatWithheldMinor: Minor;
  isrWithheldMinor: Minor;
  isrKey: string | null;
}

export const refOf = (d: Pick<TaxDocument, 'source' | 'id' | 'debtId'>): EntityRef =>
  d.source === 'transaction' ? { type: 'movement', id: d.id } : d.source === 'debt_entry' ? { type: 'debt', id: d.debtId! } : { type: 'invoice', id: d.id };

const isTax = (taxes: ReadonlyMap<Id, Tax>, kind: 'vat' | 'vat_withheld' | 'isr') => (id: Id): boolean => {
  const t = taxes.get(id);
  if (t === undefined) return false;
  return kind === 'vat' ? t.kind === 'vat' : t.kind === 'withholding' && isVatWithholding(t) === (kind === 'vat_withheld');
};

/** Un abono no es otra compra, salvo que traiga un ITBIS que el cargo no contó. */
const isRow = (d: TaxDocument, vat: (id: Id) => boolean): boolean => d.paysDebtId === null || (!d.alreadyTaxed && d.breakdown.lines.some((l) => vat(l.taxId)));

export function groupByVoucher(documents: readonly TaxDocument[], taxes: ReadonlyMap<Id, Tax>): VoucherGroup[] {
  const vat = isTax(taxes, 'vat');
  const out = new Map<string, VoucherGroup>();
  for (const d of documents) {
    if (!isRow(d, vat)) continue;
    const id = d.voucher?.id ?? d.id;
    const known = out.get(id);
    if (known !== undefined) {
      known.docs.push(d);
      continue;
    }
    const read = d.voucher?.number == null ? null : parseVoucher(d.voucher.number);
    out.set(id, { id, docs: [d], voucher: d.voucher, read: read?.ok === true ? read.value : null, ref: refOf(d) });
  }
  return [...out.values()];
}

// ── Forma de pago ────────────────────────────────────────────────────────────────────

/** Código del 606. Primero lo que dice el campo; si no, la cuenta. */
const BY_OPTION: Readonly<Record<string, number>> = { efectivo: 1, cheque: 2, transferencia: 2, deposito: 2, tarjeta: 3, tarjeta_credito: 3, tarjeta_debito: 3, pago_movil: 2, debito_automatico: 2, credito: 4, permuta: 5 };
const BY_ACCOUNT: Partial<Record<AccountType, number>> = { cash: 1, bank: 2, savings: 2, wallet: 2, card: 3 };
const COLLECTED: Readonly<Record<number, CollectionMethod>> = { 1: 'cash', 2: 'transfer', 3: 'card', 5: 'barter' };

async function paymentMethods(tx: SqlExecutor, workspaceId: Id, ids: readonly Id[]): Promise<Map<Id, number>> {
  if (ids.length === 0) return new Map();
  const rows = await tx.all<{ id: Id; type: AccountType; key: string | null }>(
    `SELECT t.id, a.type, (SELECT o.key FROM transaction_field_values v JOIN field_options o ON o.id = v.value_option_id JOIN fields f ON f.id = v.field_id AND f.role = 'payment_method'
       WHERE v.transaction_id = t.id LIMIT 1) AS key
     FROM json_each(?) j CROSS JOIN transactions t ON t.id = j.value JOIN accounts a ON a.id = t.account_id WHERE t.workspace_id = ?`,
    [JSON.stringify(ids), workspaceId],
  );
  return new Map(rows.flatMap((r) => {
    const code = BY_OPTION[r.key ?? ''] ?? BY_ACCOUNT[r.type];
    return code === undefined ? [] : [[r.id, code] as const];
  }));
}

// ── Reglas de una fila ───────────────────────────────────────────────────────────────

/** Tipos de gasto que son bienes. Los demás se proponen como servicios. */
const GOODS: ReadonlySet<number> = new Set([4, 9, 10]);
/** En estos la columna del suplidor lleva el RNC propio. */
const SELF: ReadonlySet<string> = new Set(['13', '43', '17', '47']);
const ABROAD: ReadonlySet<string> = new Set(['17', '47']);
const REDUCED_BP = 1600;

/** Tipo de retención del 606 según la tasa que se usó. La del 10 o el 15 % sirve para alquileres y para honorarios: lo dice el gasto. */
const isrTypeOf = (key: string | null, expenseType: number | null): number => (/^ret_isr_[23]$/.test(key ?? '') ? 4 : /^ret_isr_1[05]$/.test(key ?? '') ? (expenseType === 3 ? 1 : 2) : 3);

/**
 * Casilla del IT-1 donde va lo retenido. Con todo el ITBIS, a la misma persona se le pone lo que ya se dijo de ella
 * (`known`); sin eso, a una cédula la de personas físicas, y con un RNC puede ser vigilancia, RST o una ONG: null, y se pregunta.
 */
function vatBoxOf(type: string, full: boolean, kind: string | undefined, known: number | undefined): number | null {
  if (type === '11' || type === '41') return 47;
  if (!full) return 43;
  return known ?? (kind === 'cedula' ? 39 : null);
}

/** La casilla que se dijo de cada contacto en su comprobante más reciente: se pregunta una vez y no en cada compra. */
async function boxesByContact(tx: SqlExecutor, workspaceId: Id): Promise<Map<Id, number>> {
  const rows = await tx.all<{ contact: Id; box: number }>(
    `SELECT COALESCE(o.merged_into_id, o.id) AS contact, json_extract(v.details, '$.withholdingBox') AS box
     FROM vouchers v JOIN field_options o ON o.id = COALESCE(v.contact_option_id,
       (SELECT x.value_option_id FROM voucher_links l JOIN transaction_field_values x ON x.transaction_id = l.transaction_id JOIN fields f ON f.id = x.field_id AND f.role = 'contact' WHERE l.voucher_id = v.id LIMIT 1),
       (SELECT d.contact_option_id FROM voucher_links l JOIN debt_entries e ON e.id = l.debt_entry_id JOIN debts d ON d.id = e.debt_id WHERE l.voucher_id = v.id LIMIT 1))
     WHERE v.workspace_id = ? AND v.side = 'received' AND v.voided_at IS NULL AND json_extract(v.details, '$.withholdingBox') IS NOT NULL
     ORDER BY v.doc_date, v.updated_at, v.id`,
    [workspaceId],
  );
  return new Map(rows.map((r) => [r.contact, Number(r.box)]));
}

const sum = (list: readonly Minor[]): Minor => list.reduce((a, b) => a + b, 0);

export async function loadFiscalRows(tx: SqlExecutor, workspaceId: Id, month: string, profile: FiscalProfile | null): Promise<FiscalRows> {
  const { from, to } = monthRange(month);
  const taxes = new Map((await loadTaxes(tx, workspaceId)).map((t) => [t.id, t]));
  const [vat, vatWithheld, isr] = [isTax(taxes, 'vat'), isTax(taxes, 'vat_withheld'), isTax(taxes, 'isr')];
  const documents = await loadTaxDocuments(tx, taxes, workspaceId, { month });
  const withheldBy = (d: TaxDocument, which: (id: Id) => boolean) => sum(d.breakdown.lines.filter((l) => which(l.taxId)).map((l) => l.amountMinor));
  const isrKeyOf = (d: TaxDocument): string | null => taxes.get(d.breakdown.lines.find((l) => isr(l.taxId))?.taxId ?? '')?.key ?? null;

  // ── Lo que se pagó de lo que se compró o vendió a crédito ──
  const entryOf = (d: TaxDocument): Id | null => (d.source === 'debt_entry' ? d.id : d.debtEntryId);
  const payers = documents.filter((d) => d.paysDebtId !== null && d.date >= from && d.date <= to && d.breakdown.withheldMinor > 0);
  const entryIds = documents.flatMap((d) => entryOf(d) ?? []);
  const debtIds = new Set<Id>([
    ...payers.map((d) => d.paysDebtId!),
    ...(entryIds.length === 0 ? [] : (await tx.all<{ id: Id }>('SELECT DISTINCT debt_id AS id FROM debt_entries WHERE id IN (SELECT value FROM json_each(?))', [JSON.stringify(entryIds)])).map((r) => r.id)),
  ]);
  const ledgers: Map<Id, DebtLedger> = debtIds.size === 0 ? new Map() : await loadLedgers(tx, { debtIds: [...debtIds] });
  const byTransaction = new Map(documents.filter((d) => d.source === 'transaction').map((d) => [d.id, d]));
  const applied = new Map<Id, Applied[]>();
  const covered = new Set<Id>(); // lo que cubrió un pago con retención: puede ser de otro mes
  const targets = new Map<Id, Id>(); // movimiento que retuvo → su primer cargo
  for (const ledger of ledgers.values()) {
    const invoiceOf = new Map(ledger.charges.map((c) => [c.id, c.invoiceId]));
    for (const p of ledger.payments) {
      if (p.date > to) continue;
      const mine = ledger.settlement.applications.filter((a) => a.paymentId === p.id && a.amountMinor > 0);
      if (mine.length === 0) continue;
      const doc = p.transactionId === null ? undefined : byTransaction.get(p.transactionId);
      // Solo cuenta lo retenido en el mes: lo de antes ya se declaró.
      const held = doc !== undefined && doc.date >= from && doc.date <= to ? doc : undefined;
      const parts = (total: Minor) => (total === 0 ? mine.map(() => 0) : shareOut(total, mine.map((a) => a.amountMinor)));
      const [v, i] = [parts(held === undefined ? 0 : withheldBy(held, vatWithheld)), parts(held === undefined ? 0 : withheldBy(held, isr))];
      mine.forEach((a, n) => {
        applied.set(a.chargeId, [...(applied.get(a.chargeId) ?? []), {
          date: p.date, amountMinor: a.amountMinor, transactionId: p.transactionId, vatWithheldMinor: v[n]!, isrWithheldMinor: i[n]!, isrKey: held === undefined ? null : isrKeyOf(held),
        }]);
        if (held !== undefined && held.breakdown.withheldMinor > 0) {
          covered.add(invoiceOf.get(a.chargeId) ?? a.chargeId);
          if (!targets.has(held.id)) targets.set(held.id, invoiceOf.get(a.chargeId) ?? a.chargeId);
        }
      });
    }
  }
  const have = new Set(documents.map((d) => d.id));
  const older = [...covered].filter((id) => !have.has(id));
  const earlier = older.length === 0 ? [] : await loadTaxDocuments(tx, taxes, workspaceId, { ids: older });

  const all = groupByVoucher([...documents, ...earlier], taxes);
  const groups = all.filter((g) => reportMonthOf(g.docs[0]!) === month);
  const docById = new Map([...documents, ...earlier].map((d) => [d.id, d]));
  const methods = await paymentMethods(tx, workspaceId, [
    ...all.flatMap((g) => g.docs.filter((d) => d.source === 'transaction').map((d) => d.id)),
    ...[...applied.values()].flatMap((list) => list.flatMap((p) => p.transactionId ?? [])),
  ]);

  const card = (await readWsSetting(tx, workspaceId, 'taxes.cardWithheld'))[month] ?? null;
  // Solo si algo del mes lleva ITBIS retenido: en los demás libros no hay nada que preguntar.
  const boxes = [...documents, ...earlier].some((d) => d.breakdown.lines.some((l) => vatWithheld(l.taxId))) ? await boxesByContact(tx, workspaceId) : new Map<Id, number>();
  const out: FiscalRows = {
    month, taxes, documents, groups, all, purchases: [], sales: [], foreign: [], voided: await voidedIn(tx, workspaceId, month), isr: [],
    cardWithheldMinor: card, withheld: card === null || card === 0 ? [] : [{ id: `card:${month}`, by: 'cards', amountMinor: card }], otherPositive: [], otherNegative: [], outside: [],
    refs: new Map(all.map((g) => [g.id, g.ref])),
  };

  // ── ISR retenido: cada pago, con o sin comprobante ──
  for (const d of documents) {
    if (d.direction !== 'out' || d.date < from || d.date > to) continue;
    const source = docById.get(targets.get(d.id) ?? '') ?? d;
    const type = source.voucher?.extra.isrType;
    const foreign = /^(?:B17|E47)/.test(source.voucher?.number ?? '');
    for (const l of d.breakdown.lines) {
      if (!isr(l.taxId) || l.amountMinor === 0) continue;
      const key = taxes.get(l.taxId)?.key ?? null;
      const code = type ?? isrTypeOf(key, source.voucher?.purchaseType ?? null);
      // El 27 % solo existe para las remesas al exterior, lleve o no comprobante.
      const box = foreign || key === 'ret_isr_27' ? abroadBox(abroadConcept(source.voucher?.extra.foreign), d.date) : (ir17Box(String(code).padStart(2, '0')) ?? 16);
      out.isr.push({ id: d.id, box, date: d.date, baseMinor: l.baseMinor, withheldMinor: d.sign * l.amountMinor });
      out.refs.set(d.id, refOf(d));
    }
  }

  for (const g of all) {
    const first = g.docs[0]!;
    const reported = reportMonthOf(first) === month;
    const vatLines = g.docs.flatMap((d) => (d.alreadyTaxed ? [] : d.breakdown.lines.filter((l) => vat(l.taxId))));
    const vatMinor = sum(vatLines.map((l) => l.amountMinor));
    const grossMinor = sum(g.docs.map((d) => d.breakdown.grossMinor));
    const extras = g.voucher === null ? 0 : g.voucher.selectiveMinor + g.voucher.otherTaxesMinor + g.voucher.tipMinor;
    const netMinor = Math.max(grossMinor - vatMinor - extras, 0);
    const credit = g.docs.flatMap((d) => (entryOf(d) === null ? [] : (applied.get(entryOf(d)!) ?? [])));
    const cash = g.docs.filter((d) => d.source === 'transaction' && d.date <= to);
    const cashHeld = (which: (id: Id) => boolean) => sum(cash.map((d) => withheldBy(d, which)));
    const common = {
      id: g.id, reportMonth: reportMonthOf(first), voucher: g.read?.value ?? '', modifies: g.voucher?.modifies ?? null, date: g.voucher?.docDate ?? first.date,
      vatMinor, selectiveMinor: g.voucher?.selectiveMinor ?? 0, otherTaxesMinor: g.voucher?.otherTaxesMinor ?? 0, tipMinor: g.voucher?.tipMinor ?? 0,
      vatWithheldMinor: cashHeld(vatWithheld) + sum(credit.map((p) => p.vatWithheldMinor)), isrWithheldMinor: cashHeld(isr) + sum(credit.map((p) => p.isrWithheldMinor)),
    };
    const held = common.vatWithheldMinor > 0 || common.isrWithheldMinor > 0;
    const heldOn = [...credit.filter((p) => p.vatWithheldMinor > 0 || p.isrWithheldMinor > 0).map((p) => p.date), ...cash.filter((d) => d.breakdown.withheldMinor > 0).map((d) => d.date)].sort().at(-1) ?? null;
    const note = first.sign === -1;
    if (first.direction === 'out') purchase();
    else sale();

    function purchase(): void {
      const costMinor = Math.min(g.voucher?.vatToCostMinor ?? 0, vatMinor);
      const type = g.read?.type;
      if (type === undefined || type.expense === 'no') {
        const left = first.sign * (vatMinor - costMinor);
        if (reported && left !== 0) out.outside.push({ reason: type === undefined ? 'no_voucher' : 'not_deductible', amountMinor: left, ref: g.ref });
        if (common.vatWithheldMinor > 0) out.outside.push({ reason: 'withheld_no_voucher', amountMinor: first.sign * common.vatWithheldMinor, ref: g.ref });
        return;
      }
      const v = g.voucher!;
      const entered = v.goodsMinor + v.servicesMinor;
      const servicesMinor = entered > 0 ? (entered === netMinor ? v.servicesMinor : mulDiv(netMinor, v.servicesMinor, entered)) : GOODS.has(v.purchaseType ?? 0) ? 0 : netMinor;
      const paid = sum(credit.map((p) => p.amountMinor)) >= sum(g.docs.filter((d) => entryOf(d) !== null).map((d) => d.breakdown.grossMinor));
      const paidOn = heldOn ?? (paid ? ([...credit.map((p) => p.date), ...cash.map((d) => d.date)].sort().at(-1) ?? null) : null);
      const used = new Set([...cash.map((d) => methods.get(d.id)), ...credit.map((p) => (p.transactionId === null ? 6 : methods.get(p.transactionId)))]);
      const method = paidOn === null ? 4 : used.size > 1 ? 7 : ([...used][0] ?? null);
      const isrKey = cash.map(isrKeyOf).find((k) => k !== null) ?? credit.find((p) => p.isrKey !== null)?.isrKey ?? null;
      const abroad = ABROAD.has(type.code);
      const full = common.vatWithheldMinor >= vatMinor;
      const supplier = SELF.has(type.code) ? (profile?.taxId ?? null) : (first.contact?.taxId ?? null);
      out.purchases.push({
        ...common, supplier, paidOn: paidOn !== null && paidOn < common.date ? common.date : paidOn, expenseType: v.purchaseType, servicesMinor, goodsMinor: netMinor - servicesMinor,
        vatProportionalMinor: Math.min(v.extra.proportionalMinor ?? 0, vatMinor - costMinor), vatToCostMinor: costMinor,
        isrType: common.isrWithheldMinor === 0 ? null : (v.extra.isrType ?? isrTypeOf(isrKey, v.purchaseType)),
        paymentMethod: v.extra.paymentMethod ?? (note ? 6 : method),
        use: v.extra.vatUse ?? (profile?.sells === 'services' ? 'services' : 'goods'), costReason: v.extra.costReason ?? 'other',
        withholdingBox: common.vatWithheldMinor === 0 ? null : (v.extra.withholdingBox ?? vatBoxOf(type.code, full, supplier?.kind, first.contact === null ? undefined : boxes.get(first.contact.id))),
        reduced: vatLines.some((l) => taxes.get(l.taxId)?.rateBp === REDUCED_BP),
      });
      if (abroad && paidOn !== null && paidOn >= from) {
        const base = sum(cash.flatMap((d) => d.breakdown.lines.filter((l) => isr(l.taxId)).map((l) => l.baseMinor)));
        out.foreign.push({
          id: g.id, name: first.contact?.legalName || first.contact?.name || '', person: v.extra.foreign?.person ?? 'company', taxId: first.contact?.taxId?.value ?? '',
          country: v.extra.foreign?.country ?? '', serviceDetail: v.extra.foreign?.serviceDetail ?? null, related: v.extra.foreign?.related ?? false, document: common.voucher, date: common.date,
          amountMinor: netMinor, withheldOn: common.isrWithheldMinor > 0 ? heldOn : null, presumedMinor: common.isrWithheldMinor > 0 ? base || netMinor : 0, isrWithheldMinor: common.isrWithheldMinor,
        });
      }
    }

    function sale(): void {
      const type = g.read?.type.code;
      const asset = g.voucher?.incomeType === 5;
      const treatments: Partial<Record<SaleTreatment, Minor>> = {};
      const put = (key: SaleTreatment, v: Minor) => {
        if (v !== 0) treatments[key] = (treatments[key] ?? 0) + v;
      };
      if (type === '14' || type === '44') put('exempt_buyer', netMinor);
      else if (type === '16' || type === '46') put(profile?.sells === 'services' ? 'export_services' : 'export_goods', netMinor);
      else {
        let left = netMinor;
        for (const l of vatLines) {
          const rate = taxes.get(l.taxId)?.rateBp ?? 0;
          if (rate === 0) continue;
          const base = Math.min(l.baseMinor, left);
          put(rate === REDUCED_BP ? 'reduced' : asset ? 'asset' : 'general', base);
          left -= base;
        }
        put('exempt', left);
      }
      if (type === undefined || g.read!.type.issuer !== 'seller') {
        if (common.vatWithheldMinor > 0 && heldOn?.startsWith(month) === true) out.withheld.push({ id: g.id, by: 'company', amountMinor: first.sign * common.vatWithheldMinor });
        if (!reported || vatLines.length === 0 || (note && isLateNote(first.originalDate, common.date))) return;
        for (const [treatment, amountMinor] of Object.entries(treatments) as Array<[SaleTreatment, Minor]>) (note ? out.otherNegative : out.otherPositive).push({ id: g.id, amountMinor, treatment });
        return;
      }
      const collected: Collected = {};
      const add = (method: CollectionMethod, v: Minor) => {
        if (v !== 0) collected[method] = (collected[method] ?? 0) + v;
      };
      for (const d of g.docs) {
        if (d.source === 'transaction') add(COLLECTED[methods.get(d.id) ?? 0] ?? 'other', d.breakdown.grossMinor);
        else {
          // De contado es lo que se cobró ese mismo día. El resto se vendió a crédito, se cobre cuando se cobre.
          let left = d.breakdown.grossMinor;
          for (const p of note ? [] : (applied.get(entryOf(d) ?? '') ?? [])) {
            if (p.date !== d.date || p.transactionId === null) continue;
            const part = Math.min(p.amountMinor, left);
            add(COLLECTED[methods.get(p.transactionId) ?? 0] ?? 'other', part);
            left -= part;
          }
          add('credit', left);
        }
      }
      out.sales.push({
        ...common, customer: first.contact?.taxId ?? null, incomeType: g.voucher!.incomeType ?? 1, baseMinor: netMinor, collected, withheldOn: held ? heldOn : null,
        treatments, withheldBy: !held ? null : type === '15' || type === '45' ? 'state' : 'company', modifiesDate: note ? first.originalDate : null,
      });
    }
  }
  return out;
}

/** Los propios de papel que se anularon en el mes. Los que solo se soltaron al corregir un movimiento no se anularon: su número sigue libre. */
async function voidedIn(tx: SqlExecutor, workspaceId: Id, month: string): Promise<VoidedRow[]> {
  const { from, to } = monthRange(month);
  const rows = await tx.all<{ id: Id; number: string; side: string; doc_date: IsoDate; voided_at: string; code: number | null; source: string }>(
    `SELECT id, number, side, doc_date, voided_at, void_code AS code, source FROM vouchers
     WHERE workspace_id = :ws AND voided_at > '' AND number LIKE 'B%' AND (void_code IS NOT NULL OR void_reason IS NOT NULL)
       AND ((voided_at >= date(:from, '-1 day') AND voided_at < date(:to, '+2 day')) OR (source = 'unused' AND report_month = :month)) ORDER BY +number, id`,
    { ws: workspaceId, from, to, month },
  );
  return rows.flatMap((r) => {
    const read = parseVoucher(r.number);
    const date = r.source === 'unused' ? r.doc_date : localDay(r.voided_at);
    if (!read.ok || (r.side === 'issued') !== (read.value.type.issuer === 'seller') || !date.startsWith(month)) return [];
    return [{ id: r.id, voucher: r.number, date, reason: r.code }];
  });
}
