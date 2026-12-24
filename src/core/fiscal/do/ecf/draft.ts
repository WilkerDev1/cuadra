// De un e-CF leído a un borrador de compra o de venta. Decide quién es el libro en ese comprobante y avisa de lo que hay
// que mirar. Nada se guarda sin que la persona lo confirme.
import { checkTaxId, type TaxIdValue } from '../../tax-id';
import { VOUCHER_TYPES, voucherKey, type VoucherSupport } from '../../voucher';
import type { Collected, CollectionMethod } from '../exports/f607';
import type { SaleTreatment } from '../sheets/it1';
import type { IsoDate, Minor } from '../types';
import { ecfVatExpected, type EcfDocument, type EcfIssue } from './document';

export type EcfWarning =
  | EcfIssue
  | 'own_unknown' // el libro no tiene RNC: no se sabe de qué lado está
  | 'buyer_other' // a nombre de otro
  | 'buyer_missing' // no dice a quién se le vendió
  | 'duplicate'
  | 'test' // de un ambiente de pruebas de la DGII: no vale
  | 'date_missing'
  | 'date_future'
  | 'sequence_expired'
  | 'issuer_digit'
  | 'no_credit' // consumo: su ITBIS no se adelanta
  | 'vat_unusual'
  | 'payments_mismatch'
  | 'foreign_currency';

export interface EcfContext {
  /** RNC o cédula del libro. */
  own: TaxIdValue | null;
  today: IsoDate;
  /** ¿Ya hay un comprobante vigente de ese emisor con ese número? */
  isKnown?: (issuer: TaxIdValue, voucher: string) => boolean;
}

interface DraftBase {
  /** Con quién fue: a quien se paga o quien paga. null si el documento no lo dice. */
  counterparty: { taxId: TaxIdValue | null; foreignId: string | null; name: string | null };
  voucher: string;
  modifies: string | null;
  modifiesDate: IsoDate | null;
  date: IsoDate | null;
  vatMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  tipMinor: Minor;
  vatWithheldMinor: Minor;
  isrWithheldMinor: Minor;
  totalMinor: Minor;
  description: string | null;
  estimated: EcfDocument['estimated'];
  warnings: EcfWarning[];
}
export interface PurchaseDraft extends DraftBase {
  direction: 'purchase';
  /** Lo que va en la columna 1 del 606: en gastos menores y pagos al exterior, el RNC propio. */
  supplier: TaxIdValue | null;
  servicesMinor: Minor;
  goodsMinor: Minor;
  /** El ITBIS que no da crédito se propone como costo. */
  vatToCostMinor: Minor;
  credit: VoucherSupport;
  /** Código del 606. null: no se sabe. */
  paymentMethod: number | null;
}
export interface SaleDraft extends DraftBase {
  direction: 'sale';
  incomeType: number | null;
  baseMinor: Minor;
  treatments: Partial<Record<SaleTreatment, Minor>>;
  collected: Collected;
}
export type EcfDraft = PurchaseDraft | SaleDraft;

/** Los emite quien compra. */
const BY_BUYER: ReadonlySet<string> = new Set(['41', '43', '47']);
/** Los que no llevan RNC del comprador en el formato. */
const WITHOUT_BUYER: ReadonlySet<string> = new Set(['43', '47']);
/** Forma de pago del e-CF → código del 606. Bonos y «otras» no tienen equivalente. */
const PAYMENT_606: Readonly<Record<number, number>> = { 1: 1, 2: 2, 3: 3, 4: 4, 6: 5, 7: 6 };
const COLLECTED: Readonly<Record<number, CollectionMethod>> = { 1: 'cash', 2: 'transfer', 3: 'card', 4: 'credit', 5: 'gift', 6: 'barter', 7: 'other', 8: 'other' };
const CREDIT_SALE = 2;
const TOLERANCE: Minor = 100;

const same = (a: TaxIdValue | null, b: TaxIdValue | null): boolean => a !== null && b !== null && a.value === b.value;

/** El papel sirve para un movimiento de ese tipo. Sin el RNC propio no se sabe de qué lado está y sirve para los dos. */
export const paperFits = (r: { kind: 'income' | 'expense'; draft: Pick<EcfDraft, 'warnings'> }, kind: 'income' | 'expense'): boolean =>
  r.kind === kind || r.draft.warnings.includes('own_unknown');

export function ecfDraft(d: EcfDocument, context: EcfContext): EcfDraft {
  const { own, today } = context;
  const issuedByMe = same(d.issuer, own);
  const warnings: EcfWarning[] = [...d.issues];
  const warn = (when: boolean, code: EcfWarning) => {
    if (when) warnings.push(code);
  };
  warn(own === null, 'own_unknown');
  warn(d.environment === 'test' || d.environment === 'certification', 'test');
  if (own !== null && !issuedByMe) {
    warn(d.buyer !== null && !same(d.buyer, own), 'buyer_other');
    warn(d.buyer === null, WITHOUT_BUYER.has(d.type) ? 'buyer_other' : 'buyer_missing');
  }
  warn(context.isKnown?.(d.issuer, d.voucher) === true, 'duplicate');
  warn(d.date === null, 'date_missing');
  warn(d.date !== null && d.date > today, 'date_future');
  warn(d.date !== null && d.sequenceUntil !== null && d.sequenceUntil < d.date, 'sequence_expired');
  warn(checkTaxId(d.issuer) === 'digit', 'issuer_digit');
  warn(d.detail !== 'link' && Math.abs(ecfVatExpected(d) - d.vatMinor) > TOLERANCE * Math.max(d.lines, 1), 'vat_unusual');
  warn(d.currency !== null, 'foreign_currency');

  const base = {
    voucher: d.voucher,
    modifies: d.reference === null ? null : voucherKey(d.reference.voucher),
    modifiesDate: d.reference?.date ?? null,
    date: d.date,
    vatMinor: d.vatMinor,
    selectiveMinor: d.selectiveMinor,
    otherTaxesMinor: d.otherTaxesMinor,
    tipMinor: d.tipMinor,
    vatWithheldMinor: d.vatWithheldMinor,
    isrWithheldMinor: d.isrWithheldMinor,
    totalMinor: d.totalMinor,
    description: d.firstItem,
    estimated: d.estimated,
    warnings,
  };
  const issuer = { taxId: d.issuer, foreignId: null, name: d.issuerName };
  const buyer = { taxId: d.buyer, foreignId: d.buyerForeignId, name: d.buyerName };

  // En un 41 que emitió otro a mi nombre, quien vendió soy yo.
  const soldByMe = d.type === '41' && !issuedByMe && same(d.buyer, own);
  if (soldByMe || (issuedByMe && !BY_BUYER.has(d.type))) {
    const collected = collectedOf(d);
    const sum = Object.values(collected).reduce((total, v) => total + v, 0);
    warn(sum !== 0 && Math.abs(sum - d.totalMinor) > TOLERANCE, 'payments_mismatch');
    return { ...base, direction: 'sale', counterparty: soldByMe ? issuer : buyer, incomeType: d.incomeType, baseMinor: d.servicesMinor + d.goodsMinor, treatments: treatmentsOf(d), collected };
  }

  const credit = VOUCHER_TYPES.get(d.type)?.credit ?? 'depends';
  warn(credit === 'no' && d.vatMinor > 0, 'no_credit');
  return {
    ...base,
    direction: 'purchase',
    counterparty: issuedByMe ? buyer : issuer,
    // Quien le compra a alguien sin registro emite un 41, y ahí el «comprador» del formato es quien vendió.
    supplier: d.type === '41' && issuedByMe ? d.buyer : d.issuer,
    servicesMinor: d.servicesMinor,
    goodsMinor: d.goodsMinor,
    vatToCostMinor: credit === 'no' ? d.vatMinor : 0,
    credit,
    paymentMethod: paymentOf(d),
  };
}

function paymentOf(d: EcfDocument): number | null {
  const codes = new Set(d.payments.map((p) => PAYMENT_606[p.code] ?? null));
  if (codes.size > 1) return 7; // mixto
  const [only] = codes;
  return only ?? (d.payments.length === 0 && d.paymentType === CREDIT_SALE ? 4 : null);
}

function collectedOf(d: EcfDocument): Collected {
  const out: Collected = {};
  for (const p of d.payments) {
    const method = COLLECTED[p.code] ?? 'other';
    out[method] = (out[method] ?? 0) + p.amountMinor;
  }
  if (d.payments.length === 0 && d.paymentType === CREDIT_SALE) out.credit = d.totalMinor;
  return out;
}

/** Cómo entra la venta en el IT-1. Exento a un régimen especial es «exenta por destino». */
function treatmentsOf(d: EcfDocument): Partial<Record<SaleTreatment, Minor>> {
  const out: Partial<Record<SaleTreatment, Minor>> = {};
  const add = (key: SaleTreatment, value: Minor) => {
    if (value !== 0) out[key] = (out[key] ?? 0) + value;
  };
  if (d.type === '46') {
    add('export_goods', d.goodsMinor);
    add('export_services', d.servicesMinor);
    return out;
  }
  add('general', d.taxedMinor.general);
  add('reduced', d.taxedMinor.reduced);
  // Tasa cero sin ser exportación: lo más cercano es exenta, y se ve en el reparto.
  add(d.type === '44' ? 'exempt_buyer' : 'exempt', d.taxedMinor.zero + d.exemptMinor);
  return out;
}
