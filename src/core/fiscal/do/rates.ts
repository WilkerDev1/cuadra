// Tasas y topes que la ley cambia, cada uno con sus fechas y su fuente. Cuando sale una ley no se toca ninguna cuenta:
// se cierra el tramo vigente (`to`) y se añade otro. docs/FISCAL.md lo explica paso a paso.
//
// Lo que no se averiguó no está: `rateOn` devuelve null antes del primer tramo. Lo que no se pudo confirmar lleva
// `confirmed: false`, y quien lo enseña lo dice.
import { addDays, addMonths, isIsoDate } from '../../dates';
import { applyRate } from './rounding';
import type { BasisPoints, Dated, IsoDate, Minor } from './types';

const LAW_30_26 = '2026-07-01'; // Aviso 10-26 de la DGII: entrada en vigor de los recargos y retenciones
const TRANSFERS = '2026-07-03';
/** Primer mes de los formatos de la Norma 07-18. De antes no se investigó, así que no se afirma nada. */
const FLOOR = '2018-05-01';

type Row<T> = [value: T, from: IsoDate, source: string, confirmed?: false];

/** Cada fila cierra la anterior la víspera: los tramos no se pueden pisar. */
function dated<T>(...rows: Row<T>[]): readonly Dated<T>[] {
  return rows.map(([value, from, source, confirmed = true], i) => {
    const next = rows[i + 1];
    return { from, to: next ? addDays(next[1], -1) : null, value, source, confirmed };
  });
}

export type RateKey =
  | 'itbis_general'
  | 'itbis_reduced'
  | 'itbis_zero'
  | 'isr_rent' // alquileres a personas físicas
  | 'isr_fees' // honorarios, comisiones y servicios de personas físicas
  | 'isr_technical' // servicios no personales: limpieza, plomería, albañilería…
  | 'isr_other' // rentas no previstas
  | 'isr_state' // pagos del Estado
  | 'isr_dividends'
  | 'isr_interest_natural'
  | 'isr_interest_company'
  | 'isr_phone_games'
  | 'isr_cattle'
  | 'isr_abroad'
  | 'isr_abroad_interest'
  | 'isr_abroad_royalties'
  | 'isr_abroad_digital' // licencias de software, publicidad en línea, uso o almacenamiento de datos
  | 'vat_withheld_30'
  | 'vat_withheld_100'
  | 'vat_withheld_cards' // sobre el total cobrado con tarjeta, no sobre el ITBIS
  | 'transfer_tax'
  | 'late_surcharge_first'
  | 'late_surcharge_next'
  | 'late_interest'
  | 'legal_tip';

const ART_309 = 'Código Tributario, art. 309 (texto anterior a la Ley 30-26)';
const ART_17 = 'Ley 30-26, art. 17, y Aviso 10-26 de la DGII';

export const RATES: Readonly<Record<RateKey, readonly Dated<BasisPoints>[]>> = {
  itbis_general: dated([1800, '2013-01-01', 'Ley 253-12, art. 23; Revista ITBIS de la DGII, julio de 2026']),
  itbis_reduced: dated([1600, '2016-01-01', 'Código Tributario, art. 343, párr. III; Revista ITBIS de la DGII, julio de 2026']),
  itbis_zero: dated([0, '2013-01-01', 'Código Tributario, art. 342: exportaciones']),

  isr_rent: dated([1000, FLOOR, ART_309], [1500, LAW_30_26, `${ART_17}: párr. a`]),
  isr_fees: dated([1000, FLOOR, ART_309], [1500, LAW_30_26, `${ART_17}: párr. b`]),
  isr_technical: dated(
    [200, FLOOR, 'Reglamento 139-98, art. 70: 10 % sobre una renta presunta del 20 %'],
    [300, LAW_30_26, 'Reglamento 139-98, art. 70, con el 15 % de la Ley 30-26; folleto de retenciones de la DGII, diciembre de 2026'],
  ),
  isr_other: dated([1000, FLOOR, ART_309], [1500, LAW_30_26, `${ART_17}: lit. f`]),
  isr_state: dated([500, FLOOR, 'Código Tributario, art. 309, lit. e']),
  isr_dividends: dated([1000, FLOOR, 'Código Tributario, art. 308']),
  isr_interest_natural: dated([1000, FLOOR, 'Código Tributario, art. 306 bis']),
  isr_interest_company: dated([100, '2019-07-01', 'Norma General 07-2019; folleto de retenciones de la DGII, diciembre de 2026', false]),
  isr_phone_games: dated([500, FLOOR, 'Norma General 08-2011; folleto de retenciones de la DGII, diciembre de 2026', false]),
  isr_cattle: dated([100, '2025-06-01', 'Norma General 04-2025; instructivo del 606']),
  isr_abroad: dated([2700, FLOOR, 'Código Tributario, arts. 297 y 305']),
  isr_abroad_interest: dated([1000, FLOOR, 'Código Tributario, art. 306, y formulario IR-17 de 2026 (casillas 6 y 8). El 5 % es solo el de la Ley 57-2007']),
  isr_abroad_royalties: dated([2700, FLOOR, 'Código Tributario, arts. 297 y 305'], [1500, LAW_30_26, 'Ley 30-26, art. 21, y Aviso 10-26 de la DGII']),
  isr_abroad_digital: dated([2700, FLOOR, 'Código Tributario, arts. 297 y 305'], [1500, LAW_30_26, 'Ley 30-26, art. 22, y Aviso 10-26 de la DGII']),

  vat_withheld_30: dated([3000, FLOOR, 'Norma General 02-05']),
  vat_withheld_100: dated([10_000, FLOOR, 'Reglamento 293-11, art. 25, y normas generales por caso']),
  vat_withheld_cards: dated([200, '2023-01-01', 'Norma General 06-23; folleto de retenciones de la DGII, diciembre de 2026: 2 % de lo cobrado con tarjeta']),

  transfer_tax: dated(
    [15, FLOOR, 'Código Tributario, art. 382 (Ley 495-06, art. 27)'],
    [20, TRANSFERS, 'Ley 30-26, art. 40, y Aviso 10-26 de la DGII'],
  ),

  late_surcharge_first: dated([1000, '2000-12-27', 'Código Tributario, art. 252 (Ley 147-00)'], [300, LAW_30_26, 'Ley 30-26 y Aviso 10-26 de la DGII']),
  late_surcharge_next: dated([400, '2000-12-27', 'Código Tributario, art. 252 (Ley 147-00)'], [300, LAW_30_26, 'Ley 30-26 y Aviso 10-26 de la DGII']),
  late_interest: dated(
    [110, FLOOR, 'DGII, Guías 9 y 12 (2026) e instructivos del IT-1: 1.10 % por mes o fracción'],
    [110, '2027-01-01', 'La DGII revisa la tasa en enero de 2027 (Aviso 10-26). Se repite la de 2026 hasta saberla', false],
  ),

  legal_tip: dated([1000, FLOOR, 'Código de Trabajo, art. 228']),
};

export type LimitKey =
  | 'consumer_detail' // factura de consumo que ya va con nombre en el 607
  | 'rst_income_cap'
  | 'rst_purchases_cap';

const RST_NEXT = 'Tope de 2026. El de 2027 y los de la Ley 30-26 (art. 25) esperan publicación o reglamento';
export const LIMITS: Readonly<Record<LimitKey, readonly Dated<Minor>[]>> = {
  consumer_detail: dated([5_000_000, FLOOR, 'Norma General 07-18, art. 4'], [25_000_000, '2018-07-01', 'Norma General 10-18']),
  rst_income_cap: dated([1_206_818_109, '2026-01-01', 'Resolución DDG-AR1-2026-00001 de la DGII'], [1_206_818_109, '2027-01-01', RST_NEXT, false]),
  rst_purchases_cap: dated([5_548_589_009, '2026-01-01', 'Resolución DDG-AR1-2026-00001 de la DGII'], [5_548_589_009, '2027-01-01', RST_NEXT, false]),
};

export const inForce = (row: Pick<Dated<unknown>, 'from' | 'to'>, date: IsoDate): boolean => row.from <= date && (row.to === null || date <= row.to);

export function datedOn<T>(rows: readonly Dated<T>[], date: IsoDate): Dated<T> | null {
  if (!isIsoDate(date)) throw new RangeError(`fecha inválida: ${String(date)}`);
  return rows.find((row) => inForce(row, date)) ?? null;
}

/** La tasa vigente ese día, con su fuente. Manda la fecha del movimiento, no la de hoy. null: no se sabe. */
export const rateOn = (key: RateKey, date: IsoDate): Dated<BasisPoints> | null => datedOn(RATES[key], date);
export const limitOn = (key: LimitKey, date: IsoDate): Dated<Minor> | null => datedOn(LIMITS[key], date);

// ── Impuesto a cheques y transferencias ─────────────────────────────────────────────────

export type TransferKind =
  | 'third_party' // a la cuenta de otra persona, en el mismo banco o en otro
  | 'check'
  | 'own_accounts'
  | 'cash_withdrawal'
  | 'credit_card_purchase'
  | 'social_security'
  | 'pension_fund'
  | 'state_taxes'
  | 'central_bank';

export interface TransferTax {
  amountMinor: Minor;
  rateBp: BasisPoints;
  reason: 'taxed' | 'exempt' | 'unknown';
  source: string;
  confirmed: boolean;
}

export function transferTax(t: { kind: TransferKind; amountMinor: Minor; date: IsoDate }): TransferTax {
  const rate = rateOn('transfer_tax', t.date);
  if (rate === null) return { amountMinor: 0, rateBp: 0, reason: 'unknown', source: '', confirmed: false };
  if (t.kind === 'third_party' || t.kind === 'check') {
    return { amountMinor: applyRate(t.amountMinor, rate.value), rateBp: rate.value, reason: 'taxed', source: rate.source, confirmed: rate.confirmed };
  }
  // La exención entre cuentas de la misma persona la escribió la Ley 30-26. Antes solo se nombraba «la cuenta de tercero».
  const confirmed = t.kind !== 'own_accounts' || t.date >= TRANSFERS;
  return { amountMinor: 0, rateBp: 0, reason: 'exempt', source: rate.source, confirmed };
}

// ── Propina legal ───────────────────────────────────────────────────────────────────────

export interface LegalTip {
  amountMinor: Minor;
  rateBp: BasisPoints;
  /** Es del personal: entra como dinero de terceros, no como venta. */
  owner: 'staff';
  /** Reglamento 293-11, art. 9: no forma parte de la base del ITBIS. */
  inVatBase: false;
  source: string;
  confirmed: boolean;
}

/** `baseMinor`: el consumo sin ITBIS. La ley fija el 10 % pero no sobre qué monto, así que nunca sale confirmado. */
export function legalTip(baseMinor: Minor, date: IsoDate): LegalTip | null {
  const rate = rateOn('legal_tip', date);
  if (rate === null) return null;
  return { amountMinor: applyRate(baseMinor, rate.value), rateBp: rate.value, owner: 'staff', inVatBase: false, source: rate.source, confirmed: false };
}

// ── Recargos por mora ───────────────────────────────────────────────────────────────────

export interface LateCharges {
  /** Meses o fracciones desde el vencimiento. */
  months: number;
  surchargeMinor: Minor;
  /** null: de alguno de esos meses no se conoce la tasa. */
  interestMinor: Minor | null;
  sources: string[];
  confirmed: boolean;
}

/**
 * Lo que se suma a un impuesto pagado tarde: recargo e interés por mes o fracción, contados desde el vencimiento.
 * El recargo lo decide el día en que venció: una deuda vieja sigue con el 10 % y 4 % aunque se pague hoy, y las de
 * julio de 2026 en adelante llevan 3 % al mes hasta el 100 % del impuesto (DGII, Guías 9 y 12). La DGII escribe «a
 * partir de julio» y «anteriores a junio»: lo que venció en junio de 2026 sale sin confirmar.
 */
export function lateCharges(taxMinor: Minor, dueDate: IsoDate, paidOn: IsoDate): LateCharges {
  const first = rateOn('late_surcharge_first', dueDate);
  const next = rateOn('late_surcharge_next', dueDate);
  if (first === null || next === null) throw new RangeError(`sin regla de recargo para ${dueDate}`);
  let months = 0;
  let interestBp: number | null = 0;
  let confirmed = first.confirmed && next.confirmed && !dueDate.startsWith('2026-06');
  const sources = new Set<string>();
  while (addMonths(dueDate, months) < paidOn) {
    const interest = rateOn('late_interest', addDays(addMonths(dueDate, months), 1));
    interestBp = interest === null || interestBp === null ? null : interestBp + interest.value;
    confirmed &&= interest?.confirmed === true;
    sources.add(first.source);
    if (interest !== null) sources.add(interest.source);
    months += 1;
  }
  if (months === 0) return { months, surchargeMinor: 0, interestMinor: 0, sources: [], confirmed: true };
  const surchargeBp = first.value + next.value * (months - 1);
  return {
    months,
    surchargeMinor: applyRate(taxMinor, dueDate >= LAW_30_26 ? Math.min(surchargeBp, 10_000) : surchargeBp),
    interestMinor: interestBp === null ? null : applyRate(taxMinor, interestBp),
    sources: [...sources],
    confirmed,
  };
}
