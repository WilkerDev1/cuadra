// Formato 607: ventas de bienes y servicios. Norma General 07-18 (art. 4) modificada por la 10-18, instructivo de
// diciembre de 2025 y herramienta de prevalidación de la DGII. El consumo menor del tope no va en el archivo: va, con
// todo el demás consumo, en un resumen que se escribe a mano en la Oficina Virtual.
import type { TaxIdValue } from '../../tax-id';
import { limitOn } from '../rates';
import type { IsoDate, Minor } from '../types';
import { amount, buildFiling, day, modifiedType, monthOf, optional, repeatedBy, type Checker, type FilingFile, type FilingRequest } from './common';

/** En el orden de las columnas 17 a 23. */
export const COLLECTION_METHODS = ['cash', 'transfer', 'card', 'credit', 'gift', 'barter', 'other'] as const;
export type CollectionMethod = (typeof COLLECTION_METHODS)[number];
/** Cómo se vendió, con impuestos incluidos. */
export type Collected = Partial<Record<CollectionMethod, Minor>>;

export interface SaleRow {
  id: string;
  /** Mes en que se reporta ('AAAA-MM'). Nace de la fecha del comprobante. */
  reportMonth: string;
  /** null: consumidor final sin identificar. */
  customer: TaxIdValue | null;
  voucher: string;
  modifies: string | null;
  date: IsoDate;
  /** 1 a 6: operaciones, financieros, extraordinarios, arrendamientos, activo depreciable, otros. */
  incomeType: number | null;
  baseMinor: Minor;
  vatMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  collected: Collected;
  /** Cuándo le retuvieron. null: nadie retuvo. */
  withheldOn: IsoDate | null;
  vatWithheldMinor: Minor;
  isrWithheldMinor: Minor;
}

export interface SaleTotals {
  count: number;
  baseMinor: Minor;
  vatMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  vatWithheldMinor: Minor;
  isrWithheldMinor: Minor;
}

const ALLOWED: ReadonlySet<string> = new Set(['01', '02', '03', '04', '12', '14', '15', '16']);
const NOTE_TARGETS: ReadonlySet<string> = new Set(['01', '02', '12', '14', '15', '16']);
const CREDIT_NOTES: ReadonlySet<string> = new Set(['04', '34']);
/** El modificado exige comprador con RNC o cédula. */
const NEEDS_TAX_ID: ReadonlySet<string> = new Set(['01', '14', '15']);
/** Pasaporte u otro documento: consumo, exportaciones y las notas que los corrigen. */
const ADMITS_PASSPORT: ReadonlySet<string> = new Set(['02', '12', '16']);

const typeOf = (voucher: string): string => voucher.slice(1, 3);
const isElectronic = (voucher: string): boolean => voucher.startsWith('E');
const detailFrom = (date: IsoDate): Minor => limitOn('consumer_detail', date)?.value ?? 0;
/** Lo que pagó o debe quien compra: monto, impuestos y propina. */
export const saleTotal = (r: SaleRow): Minor => r.baseMinor + r.vatMinor + r.selectiveMinor + r.otherTaxesMinor + r.tipMinor;

/** Consumo que solo va en el resumen. El tope se mide sin impuestos, como lo comprueba la herramienta. */
const onlyInSummary = (r: SaleRow): boolean => typeOf(r.voucher) === '02' && r.baseMinor < detailFrom(r.date);

/**
 * Las líneas del 607 de un mes. Fuera quedan los e-CF (la DGII ya los tiene) y el consumo menor del tope. Si a quien
 * vende le retienen más tarde, la venta sale en su mes sin retención y vuelve a salir en el mes en que le retuvieron.
 */
export function salesFor(period: string, rows: readonly SaleRow[]): SaleRow[] {
  const out: SaleRow[] = [];
  for (const row of rows) {
    if (isElectronic(row.voucher) || onlyInSummary(row)) continue;
    const month = row.withheldOn === null ? null : monthOf(row.withheldOn);
    if (row.reportMonth === period) out.push(month !== null && month > period ? { ...row, withheldOn: null, vatWithheldMinor: 0, isrWithheldMinor: 0 } : row);
    else if (row.reportMonth < period && month === period) out.push(row);
  }
  return out;
}

const idKind = (id: TaxIdValue): '1' | '2' | '3' => (id.kind === 'rnc' ? '1' : id.kind === 'cedula' ? '2' : '3');

const columns = (r: SaleRow): string[] => [
  r.customer?.value ?? '',
  r.customer === null ? '' : idKind(r.customer),
  r.voucher,
  r.modifies ?? '',
  String(r.incomeType ?? ''),
  day(r.date),
  day(r.withheldOn),
  amount(r.baseMinor),
  optional(r.vatMinor),
  optional(r.vatWithheldMinor),
  '', // ITBIS percibido: la herramienta rechaza hasta el cero
  optional(r.isrWithheldMinor),
  '', // ISR percibido: igual
  optional(r.selectiveMinor),
  optional(r.otherTaxesMinor),
  optional(r.tipMinor),
  ...COLLECTION_METHODS.map((method) => optional(r.collected[method] ?? 0)),
];

function checkRow(r: SaleRow, c: Checker, { taxpayer, period, today }: FilingRequest<SaleRow>): void {
  const type = c.voucher(r.voucher, 3, r.date, ALLOWED);
  const goodDate = c.date(r.date, 6, today);
  const isNote = type === '03' || type === '04';
  const target = isNote && r.modifies !== null && r.modifies !== '' ? modifiedType(r.modifies) : null;
  const effective = isNote ? target : type;

  if (isNote) {
    if (r.modifies === null || r.modifies === '') c.block('modifies_missing', 4, { type });
    else if (target === null) c.block('modifies_format', 4, { value: r.modifies });
    else if (r.modifies.startsWith('E') || !NOTE_TARGETS.has(target)) c.block('modifies_type', 4, { value: r.modifies, type, target });
  } else if (r.modifies !== null && r.modifies !== '') c.block('modifies_unexpected', 4, { value: r.modifies });

  checkCustomer(r, c, { type, target, isNote, taxId: taxpayer?.value ?? '' });
  c.codeIn(r.incomeType, 6, 5, 'income_type_missing', 'income_type_invalid');

  const withheld = r.vatWithheldMinor > 0 || r.isrWithheldMinor > 0;
  if (r.withheldOn === null) {
    if (withheld) c.block('withheld_date_missing', 7);
    if (goodDate && monthOf(r.date) !== period) c.block(monthOf(r.date) > period ? 'month_mismatch' : 'late_document', 6, { value: r.date, period });
  } else if (c.date(r.withheldOn, 7, today)) {
    if (!withheld) c.block('withheld_date_unexpected', 7, { value: r.withheldOn });
    if (monthOf(r.withheldOn) !== period) c.block('withheld_month_mismatch', 7, { value: r.withheldOn, period });
    if (goodDate && monthOf(r.date) > period) c.block('month_mismatch', 6, { value: r.date, period });
    if (goodDate && r.withheldOn < r.date) c.warn('paid_before_document', 7, { value: r.withheldOn, date: r.date });
  }

  const good = c.amounts([
    [8, r.baseMinor],
    [9, r.vatMinor],
    [10, r.vatWithheldMinor],
    [12, r.isrWithheldMinor],
    [14, r.selectiveMinor],
    [15, r.otherTaxesMinor],
    [16, r.tipMinor],
    ...COLLECTION_METHODS.map((method, i) => [17 + i, r.collected[method] ?? 0] as const),
  ]);
  if (!good) return;
  if (r.baseMinor === 0) c.block('amount_missing', 8);
  if (type === '02' && goodDate) {
    const min = detailFrom(r.date);
    if (r.baseMinor < min) c.block('below_threshold', 8, { amount: r.baseMinor, min });
  }
  c.vat({ vatMinor: r.vatMinor, baseMinor: r.baseMinor, selectiveMinor: r.selectiveMinor, date: r.date, column: 9 });
  if (r.vatWithheldMinor > r.vatMinor) c.warn('vat_part_exceeds', 10, { amount: r.vatWithheldMinor, vat: r.vatMinor });
  if (effective === '16') {
    if (goodDate && r.date < '2019-04-01') c.block('voucher_too_old', 6, { value: r.voucher, since: '2019-04-01' });
    for (const [column, value] of [[10, r.vatWithheldMinor], [12, r.isrWithheldMinor], [14, r.selectiveMinor], [15, r.otherTaxesMinor], [16, r.tipMinor]] as const) {
      if (value > 0) c.block('amount_not_allowed', column, { amount: value, type: effective });
    }
  }
  // Las formas de venta suman la factura con impuestos (instructivo). La herramienta solo pide que haya alguna, salvo
  // en notas de crédito.
  const collected = COLLECTION_METHODS.reduce((sum, method) => sum + (r.collected[method] ?? 0), 0);
  if (collected !== saleTotal(r) && !(type === '04' && collected === 0)) c.block('total_mismatch', null, { collected, total: saleTotal(r) });
}

function checkCustomer(r: SaleRow, c: Checker, { type, target, isNote, taxId }: { type: string | null; target: string | null; isNote: boolean; taxId: string }): void {
  const id = r.customer;
  if (id === null || id.value === '') {
    // Una nota sobre consumo menor del tope no lleva comprador.
    if (!(isNote && target === '02' && r.baseMinor < detailFrom(r.date))) c.block('party_missing', 1, { type });
    return;
  }
  if (type === '12' && id.value !== taxId) c.block('party_must_be_self', 1, { type });
  if (id.kind === 'rnc' || id.kind === 'cedula') {
    c.party(id, 1);
    return;
  }
  if (isNote && target !== null && NEEDS_TAX_ID.has(target)) c.block('party_must_be_registered', 2, { target });
  else if (!ADMITS_PASSPORT.has((isNote ? target : type) ?? '') || type === '12') c.block('party_kind', 2, { kind: id.kind, type });
  if (/^0+$/.test(id.value) || !/^[0-9A-Za-z-]+$/.test(id.value)) c.block('party_format', 1, { value: id.value, reason: 'characters' });
  else if (id.value.length > 11) c.warn('party_format', 1, { value: id.value, reason: 'length' });
}

export function export607(request: FilingRequest<SaleRow>): FilingFile & { totals: SaleTotals } {
  const repeated = repeatedBy<SaleRow>((r) => `${r.customer?.value ?? ''}|${r.voucher}`);
  const file = buildFiling('607', request, columns, (row, checker) => {
    checkRow(row, checker, request);
    repeated(row, checker, 3);
  });
  return { ...file, totals: totals607(request.rows, request.period) };
}

/** Las notas de crédito restan, y lo que solo vuelve por la retención no suma su monto otra vez. */
export function totals607(rows: readonly SaleRow[], period: string): SaleTotals {
  const t: SaleTotals = { count: rows.length, baseMinor: 0, vatMinor: 0, selectiveMinor: 0, otherTaxesMinor: 0, tipMinor: 0, vatWithheldMinor: 0, isrWithheldMinor: 0 };
  for (const r of rows) {
    const sign = CREDIT_NOTES.has(typeOf(r.voucher)) ? -1 : 1;
    t.vatWithheldMinor += sign * r.vatWithheldMinor;
    t.isrWithheldMinor += sign * r.isrWithheldMinor;
    if (r.reportMonth !== period) continue;
    t.baseMinor += sign * r.baseMinor;
    t.vatMinor += sign * r.vatMinor;
    t.selectiveMinor += sign * r.selectiveMinor;
    t.otherTaxesMinor += sign * r.otherTaxesMinor;
    t.tipMinor += sign * r.tipMinor;
  }
  return t;
}

export interface ConsumerSummary {
  period: string;
  count: number;
  baseMinor: Minor;
  vatMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  collected: Record<CollectionMethod, Minor>;
  /** Suma con impuestos. La pantalla no la pide: sirve para comprobar que las formas de venta cuadran. */
  totalMinor: Minor;
  /** `id` de las facturas que lo forman. */
  ids: string[];
  /** Notas de crédito sobre consumo. No se restan: cómo tratarlas aquí no está confirmado. */
  creditNotes: { count: number; baseMinor: Minor; vatMinor: Minor; ids: string[] };
  /** Facturas que llegan al tope solo con impuestos: van aquí y no en el detalle, y el criterio no está escrito. */
  unclearIds: string[];
  confirmed: boolean;
}

/** Resumen general de facturas de consumo: todas las B02 del mes, también las que van en el detalle (Norma 10-18). */
export function consumerSummary(period: string, rows: readonly SaleRow[]): ConsumerSummary {
  const s: ConsumerSummary = {
    period,
    count: 0,
    baseMinor: 0,
    vatMinor: 0,
    selectiveMinor: 0,
    otherTaxesMinor: 0,
    tipMinor: 0,
    collected: { cash: 0, transfer: 0, card: 0, credit: 0, gift: 0, barter: 0, other: 0 },
    totalMinor: 0,
    ids: [],
    creditNotes: { count: 0, baseMinor: 0, vatMinor: 0, ids: [] },
    unclearIds: [],
    confirmed: true,
  };
  for (const r of rows) {
    if (r.reportMonth !== period || isElectronic(r.voucher)) continue;
    const type = typeOf(r.voucher);
    if (type === '04' && r.modifies !== null && modifiedType(r.modifies) === '02') {
      s.creditNotes.count += 1;
      s.creditNotes.baseMinor += r.baseMinor;
      s.creditNotes.vatMinor += r.vatMinor;
      s.creditNotes.ids.push(r.id);
    }
    if (type !== '02') continue;
    s.count += 1;
    s.baseMinor += r.baseMinor;
    s.vatMinor += r.vatMinor;
    s.selectiveMinor += r.selectiveMinor;
    s.otherTaxesMinor += r.otherTaxesMinor;
    s.tipMinor += r.tipMinor;
    s.totalMinor += saleTotal(r);
    s.ids.push(r.id);
    for (const method of COLLECTION_METHODS) s.collected[method] += r.collected[method] ?? 0;
    const min = detailFrom(r.date);
    if (r.baseMinor < min && saleTotal(r) >= min) s.unclearIds.push(r.id);
  }
  s.confirmed = s.creditNotes.count === 0 && s.unclearIds.length === 0;
  return s;
}
