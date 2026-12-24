// Formato 606: compras de bienes y servicios. Norma General 07-18 (art. 3 y anexo A), instructivo de febrero de 2026 y
// herramienta de prevalidación de la DGII. Sale una línea por comprobante.
import { rateOn } from '../rates';
import { applyRate, applyRateHalfDown } from '../rounding';
import type { TaxIdValue } from '../../tax-id';
import type { IsoDate, Minor } from '../types';
import { amount, buildFiling, code2, day, modifiedType, monthOf, optional, repeatedBy, type Checker, type FilingFile, type FilingRequest } from './common';

export interface PurchaseRow {
  id: string;
  /** Mes en que se reporta ('AAAA-MM'). Nace de la fecha del comprobante. */
  reportMonth: string;
  /** Quien vendió. En gastos menores y pagos al exterior, el propio. */
  supplier: TaxIdValue | null;
  /** NCF o e-NCF ya normalizado. */
  voucher: string;
  modifies: string | null;
  date: IsoDate;
  /** null: a crédito, sin pagar. */
  paidOn: IsoDate | null;
  /** 1 a 11: qué se compró. */
  expenseType: number | null;
  servicesMinor: Minor;
  goodsMinor: Minor;
  vatMinor: Minor;
  vatWithheldMinor: Minor;
  /** ITBIS sujeto a proporcionalidad (art. 349). */
  vatProportionalMinor: Minor;
  vatToCostMinor: Minor;
  /** 1 a 9: tipo de retención de ISR. */
  isrType: number | null;
  isrWithheldMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  /** 1 a 7: cómo se pagó. */
  paymentMethod: number | null;
}

export interface PurchaseTotals {
  count: number;
  servicesMinor: Minor;
  goodsMinor: Minor;
  totalMinor: Minor;
  vatMinor: Minor;
  vatWithheldMinor: Minor;
  vatProportionalMinor: Minor;
  vatToCostMinor: Minor;
  vatCreditMinor: Minor;
  isrWithheldMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
}

const ALLOWED: ReadonlySet<string> = new Set(['01', '03', '04', '11', '13', '14', '15', '17', '31', '33', '34', '41', '43', '44', '45', '46', '47']);
const NOTES: ReadonlySet<string> = new Set(['03', '04', '33', '34']);
const SELF: ReadonlySet<string> = new Set(['13', '17', '43', '47']);
/** Qué puede corregir una nota: en papel, nada electrónico. */
const PAPER_NOTE_TARGETS: ReadonlySet<string> = new Set(['01', '11', '14', '15', '17']);
const E_NOTE_TARGETS: ReadonlySet<string> = new Set(['31', '33', '44', '45', '01', '03', '11', '14', '15', '17']);
const CREDIT_NOTES: ReadonlySet<string> = new Set(['04', '34']);
const PURCHASE_VOUCHERS: ReadonlySet<string> = new Set(['11', '41']);
const CREDIT_PURCHASE = 4;
const INSURANCE = 11;
const ABROAD_SINCE: IsoDate = '2019-04-01';

/** Tasa máxima de cada tipo de retención, y sobre qué. */
const ISR_CAP: Readonly<Record<number, { rate: Parameters<typeof rateOn>[0]; base: 'services' | 'goods' | 'total' }>> = {
  1: { rate: 'isr_rent', base: 'services' },
  2: { rate: 'isr_fees', base: 'services' },
  3: { rate: 'isr_other', base: 'services' },
  4: { rate: 'isr_technical', base: 'services' },
  5: { rate: 'isr_interest_company', base: 'services' },
  6: { rate: 'isr_interest_natural', base: 'services' },
  7: { rate: 'isr_state', base: 'total' },
  8: { rate: 'isr_phone_games', base: 'services' },
  9: { rate: 'isr_cattle', base: 'goods' },
};

/**
 * Lo retenido en un pago al exterior no va en el 606: se informa en el 609 y se paga con el IR-17. Ningún tipo de la
 * columna 17 admite el 27 %, así que la herramienta de la DGII rechazaría la línea.
 */
export const isrOf = (r: PurchaseRow): { type: number | null; minor: Minor } => (/^.(17|47)/.test(r.voucher) ? { type: null, minor: 0 } : { type: r.isrType, minor: r.isrWithheldMinor });
const total = (r: PurchaseRow): Minor => r.servicesMinor + r.goodsMinor;
/** ITBIS por adelantar: lo facturado menos lo que se llevó al costo. */
const credit = (r: PurchaseRow): Minor => r.vatMinor - r.vatToCostMinor;
const withheld = (r: PurchaseRow): boolean => r.vatWithheldMinor > 0 || isrOf(r).minor > 0;

/**
 * Las líneas del 606 de un mes. Una compra a crédito sale en su mes sin fecha de pago ni retención, como compra a
 * crédito. Si al pagarla se retuvo, el comprobante vuelve a salir en el mes del pago con su fecha original.
 */
export function purchasesFor<T extends PurchaseRow>(period: string, rows: readonly T[]): T[] {
  const out: T[] = [];
  for (const row of rows) {
    const paidLater = row.paidOn !== null && monthOf(row.paidOn) > period;
    if (row.reportMonth === period) {
      out.push(paidLater ? { ...row, paidOn: null, vatWithheldMinor: 0, isrType: null, isrWithheldMinor: 0, paymentMethod: CREDIT_PURCHASE } : row);
    } else if (row.reportMonth < period && row.paidOn !== null && monthOf(row.paidOn) === period && withheld(row)) out.push(row);
  }
  return out;
}

/** Pagado, con ITBIS y sin retención: en estos casos la herramienta pide 0.00 y no la casilla vacía. */
const writesZeroWithheld = (r: PurchaseRow): boolean =>
  r.vatWithheldMinor === 0 &&
  r.paidOn !== null &&
  r.vatMinor > 0 &&
  (PURCHASE_VOUCHERS.has(r.voucher.slice(1, 3)) || (monthOf(r.date) !== monthOf(r.paidOn) && r.servicesMinor > 0 && r.supplier?.kind === 'cedula'));

const columns = (r: PurchaseRow): string[] => [
  r.supplier?.value ?? '',
  r.supplier?.kind === 'cedula' ? '2' : '1',
  code2(r.expenseType),
  r.voucher,
  r.modifies ?? '',
  day(r.date),
  day(r.paidOn),
  optional(r.servicesMinor),
  optional(r.goodsMinor),
  amount(total(r)),
  optional(r.vatMinor),
  writesZeroWithheld(r) ? amount(0) : optional(r.vatWithheldMinor),
  optional(r.vatProportionalMinor),
  optional(r.vatToCostMinor),
  amount(credit(r)), // la plantilla la calcula siempre, aunque dé cero, y la herramienta la comprueba
  '', // ITBIS percibido: no habilitado
  code2(isrOf(r).type),
  optional(isrOf(r).minor),
  '', // ISR percibido: no habilitado
  optional(r.selectiveMinor),
  optional(r.otherTaxesMinor),
  optional(r.tipMinor),
  code2(r.paymentMethod),
];

function checkRow(r: PurchaseRow, c: Checker, request: FilingRequest<PurchaseRow>): void {
  const { taxpayer, period, today } = request;
  const type = c.voucher(r.voucher, 4, r.date, ALLOWED);
  const goodDate = c.date(r.date, 6, today);
  const goodPaid = r.paidOn === null || c.date(r.paidOn, 7, today);

  if (r.supplier === null || r.supplier.value === '') c.block('party_missing', 1);
  else if (r.supplier.kind !== 'rnc' && r.supplier.kind !== 'cedula') c.block('party_kind', 2, { kind: r.supplier.kind });
  else {
    c.party(r.supplier, 1);
    if (type !== null && SELF.has(type) && r.supplier.value !== taxpayer?.value) c.block('party_must_be_self', 1, { type });
    if (type === '11' && r.supplier.kind !== 'cedula') c.block('party_must_be_person', 1, { type });
  }

  c.codeIn(r.expenseType, 11, 3, 'expense_type_missing', 'expense_type_invalid');
  c.codeIn(r.paymentMethod, 7, 23, 'payment_method_missing', 'payment_method_invalid');

  if (type !== null && NOTES.has(type)) {
    const target = r.modifies === null || r.modifies === '' ? null : modifiedType(r.modifies);
    if (r.modifies === null || r.modifies === '') c.block('modifies_missing', 5, { type });
    else if (target === null) c.block('modifies_format', 5, { value: r.modifies });
    else if (!(type.startsWith('0') ? PAPER_NOTE_TARGETS : E_NOTE_TARGETS).has(target)) c.block('modifies_type', 5, { value: r.modifies, type, target });
  } else if (r.modifies !== null && r.modifies !== '') c.block('modifies_unexpected', 5, { value: r.modifies });

  // Mes: con pago y retención se admite un comprobante anterior; los seguros no se comprueban.
  if (goodDate && goodPaid) {
    const month = monthOf(r.date);
    if (month !== period && r.expenseType !== INSURANCE) {
      if (month > period) c.block('month_mismatch', 6, { value: r.date, period });
      else if (r.paidOn === null) c.warn('late_document', 6, { value: r.date, period });
      else {
        if (monthOf(r.paidOn) !== period) c.block('paid_month_mismatch', 7, { value: r.paidOn, period });
        if (!withheld(r)) c.block('late_document', 6, { value: r.date, period });
      }
    } else if (r.paidOn !== null && monthOf(r.paidOn) > period) c.warn('paid_month_mismatch', 7, { value: r.paidOn, period });
    if (r.paidOn !== null && r.paidOn < r.date) c.block('paid_before_document', 7, { value: r.paidOn, date: r.date });
  }

  const good = c.amounts([
    [8, r.servicesMinor],
    [9, r.goodsMinor],
    [11, r.vatMinor],
    [12, r.vatWithheldMinor],
    [13, r.vatProportionalMinor],
    [14, r.vatToCostMinor],
    [18, r.isrWithheldMinor],
    [20, r.selectiveMinor],
    [21, r.otherTaxesMinor],
    [22, r.tipMinor],
  ]);
  if (!good || !c.amounts([[10, total(r)]])) return;
  if (total(r) === 0) c.block('amount_missing', 10);

  // ITBIS
  if ((type === '13' || type === '43') && r.vatMinor > 0) c.block('vat_not_allowed', 11, { type });
  c.vat({ vatMinor: r.vatMinor, baseMinor: total(r), selectiveMinor: r.selectiveMinor, date: r.date, column: 11 });
  for (const [column, part] of [[12, r.vatWithheldMinor], [13, r.vatProportionalMinor], [14, r.vatToCostMinor]] as const) {
    if (part > r.vatMinor) c.block('vat_part_exceeds', column, { amount: part, vat: r.vatMinor });
  }
  if ((r.vatWithheldMinor > 0 || r.isrWithheldMinor > 0 || r.isrType !== null) && r.paidOn === null) c.block('payment_date_missing', 7);
  if (type === '17' || type === '47') {
    if (r.date < ABROAD_SINCE) c.block('voucher_too_old', 6, { value: r.voucher, since: ABROAD_SINCE });
    for (const [column, value] of [[12, r.vatWithheldMinor], [13, r.vatProportionalMinor], [14, r.vatToCostMinor], [20, r.selectiveMinor], [21, r.otherTaxesMinor], [22, r.tipMinor]] as const) {
      if (value > 0) c.block('amount_not_allowed', column, { amount: value, type });
    }
  }
  if (type !== null && PURCHASE_VOUCHERS.has(type) && r.vatMinor > 0 && r.paidOn !== null && r.vatWithheldMinor === 0) c.warn('vat_withheld_missing', 12, { type });

  if (type !== '17' && type !== '47') checkIsr(r, c, type, request);
  // Propina: hasta el 10 % del monto facturado.
  const tipCap = Math.floor(total(r) / 10);
  if (r.tipMinor > tipCap) c.block('tip_exceeds', 22, { amount: r.tipMinor, max: tipCap });
}

function checkIsr(r: PurchaseRow, c: Checker, type: string | null, { taxpayer, period }: FilingRequest<PurchaseRow>): void {
  if (r.isrType === null) {
    if (r.isrWithheldMinor > 0) c.block('isr_type_missing', 17);
    else if (taxpayer?.kind === 'rnc' && r.supplier?.kind === 'cedula' && r.servicesMinor > 0 && type !== null && !SELF.has(type)) {
      // Una sociedad que paga servicios a una persona física retiene. Sin pagar, solo se recuerda.
      if (r.paidOn === null) c.warn('isr_type_missing', 17);
      else c.block('isr_type_missing', 17);
    }
    return;
  }
  const cap = ISR_CAP[r.isrType];
  if (cap === undefined) {
    c.block('isr_type_invalid', 17, { value: r.isrType });
    return;
  }
  const base = cap.base === 'total' ? total(r) : cap.base === 'goods' ? r.goodsMinor : r.servicesMinor;
  if (r.isrWithheldMinor === 0) {
    // Proveedor del Estado con e-CF: puede ir sin monto.
    if (type === '45' && r.isrType === 7 && period > '2026-06') c.warn('isr_amount_missing', 18);
    else c.block('isr_amount_missing', 18);
  } else if (base === 0) c.block('amount_missing', cap.base === 'goods' ? 9 : cap.base === 'total' ? 10 : 8);
  else {
    // El tope lo decide el mes del archivo, no la fecha del comprobante. La herramienta redondea el medio centavo al
    // par y en coma flotante: justo ahí no se sabe si lo acepta.
    const rate = rateOn(cap.rate, `${period}-01`);
    const max = rate === null ? r.isrWithheldMinor : applyRateHalfDown(base, rate.value);
    const data = { amount: r.isrWithheldMinor, max, rateBp: rate?.value ?? null };
    if (rate !== null && r.isrWithheldMinor > applyRate(base, rate.value)) c.block('isr_exceeds_rate', 18, data);
    else if (r.isrWithheldMinor > max) c.warn('isr_rounding', 18, data);
  }
  if (r.isrType === 9 && (r.expenseType !== 2 || type === null || !PURCHASE_VOUCHERS.has(type) || r.goodsMinor === 0 || period < '2025-06')) c.block('cattle_rule', 17);
}

export function export606(request: FilingRequest<PurchaseRow>): FilingFile & { totals: PurchaseTotals } {
  const repeated = repeatedBy<PurchaseRow>((r) => `${r.supplier?.value ?? ''}|${r.voucher}`);
  const file = buildFiling('606', request, columns, (row, checker) => {
    checkRow(row, checker, request);
    repeated(row, checker, 4);
  });
  return { ...file, totals: totals606(request.rows, request.period) };
}

/**
 * Totales como los enseña la DGII: las notas de crédito restan, y un comprobante de otro mes solo suma lo retenido (su
 * monto ya se reportó). La hoja del IT-1 y la del IR-17 parten de aquí.
 */
export function totals606(rows: readonly PurchaseRow[], period: string): PurchaseTotals {
  const t: PurchaseTotals = {
    count: rows.length,
    servicesMinor: 0,
    goodsMinor: 0,
    totalMinor: 0,
    vatMinor: 0,
    vatWithheldMinor: 0,
    vatProportionalMinor: 0,
    vatToCostMinor: 0,
    vatCreditMinor: 0,
    isrWithheldMinor: 0,
    selectiveMinor: 0,
    otherTaxesMinor: 0,
    tipMinor: 0,
  };
  for (const r of rows) {
    const sign = CREDIT_NOTES.has(r.voucher.slice(1, 3)) ? -1 : 1;
    t.vatWithheldMinor += sign * r.vatWithheldMinor;
    t.isrWithheldMinor += sign * isrOf(r).minor;
    if (r.reportMonth !== period) continue;
    t.servicesMinor += sign * r.servicesMinor;
    t.goodsMinor += sign * r.goodsMinor;
    t.totalMinor += sign * total(r);
    t.vatMinor += sign * r.vatMinor;
    t.vatProportionalMinor += sign * r.vatProportionalMinor;
    t.vatToCostMinor += sign * r.vatToCostMinor;
    t.vatCreditMinor += sign * credit(r);
    t.selectiveMinor += sign * r.selectiveMinor;
    t.otherTaxesMinor += sign * r.otherTaxesMinor;
    t.tipMinor += sign * r.tipMinor;
  }
  return t;
}
