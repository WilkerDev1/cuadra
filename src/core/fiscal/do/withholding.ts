// Quién retiene qué. Dice la tasa, sobre qué monto y qué norma la manda; y cuando no toca, por qué. Es una propuesta:
// quien paga puede cambiarla, porque la categoría de un gasto no siempre dice qué servicio fue.
//
// Fuentes: Código Tributario arts. 305 a 309, Ley 30-26, Reglamentos 139-98 y 293-11, Normas Generales 02-05, 07-07,
// 07-09, 01-11, 05-19 y 02-26, Decreto 265-19, y el folleto de retenciones de la DGII de diciembre de 2026.
import type { RateKey } from './rates';
import { rateOn } from './rates';
import { applyRate, applyRateHalfDown } from './rounding';
import type { BasisPoints, IsoDate, Minor, Party } from './types';

export type PaymentConcept =
  | 'goods'
  | 'professional' // honorarios y comisiones; entre sociedades, los servicios liberales de la Norma 02-05
  | 'technical' // servicios no personales: limpieza, plomería, fumigación, albañilería, reparaciones
  | 'other_service'
  | 'security' // seguridad o vigilancia
  | 'construction'
  | 'real_estate_rent'
  | 'equipment_rent' // equipos, maquinaria, vehículos, muebles para eventos
  | 'interest'
  | 'dividends'
  | 'royalties'
  | 'software_license'
  | 'online_ads'
  | 'data_storage';

export interface Payment {
  payer: Party;
  payee: Party;
  concept: PaymentConcept;
  /** Fecha del pago: decide la tasa. */
  date: IsoDate;
  /** Sin impuestos ni propina. */
  baseMinor: Minor;
  vatMinor: Minor;
  /** ¿La factura es un e-CF? */
  electronicVoucher?: boolean;
}

/** Por qué no se retiene. */
export type WithholdingReason =
  | 'payer_not_agent' // quien paga no está obligado a retener
  | 'payer_rst' // el RST no retiene ITBIS
  | 'payee_company' // a sociedades no se les retiene ISR por este concepto
  | 'goods' // la compra de bienes no lleva retención en este caso
  | 'no_vat' // no hay ITBIS que retener
  | 'electronic_issuer' // emisor electrónico con e-CF: Norma 02-26 en ITBIS, Decreto 587-24 en pagos del Estado
  | 'concept_not_covered'
  | 'unknown_date'; // no se conoce la tasa de esa fecha

export interface WithholdingLine {
  applies: boolean;
  /** Sobre qué se calcula: la base en ISR, el ITBIS facturado en ITBIS. */
  baseMinor: Minor;
  rateBp: BasisPoints;
  amountMinor: Minor;
  source: string;
  confirmed: boolean;
  /** null si se retiene. */
  reason: WithholdingReason | null;
  /** Dónde se declara y se paga. */
  form: 'ir17' | 'it1';
  /** Tipo de retención de la columna 17 del 606. */
  code606: string | null;
  /** Casilla de la sección A del IT-1 o del IR-17 vigente en esa fecha. */
  box: number | null;
}
export interface Withholding {
  isr: WithholdingLine;
  vat: WithholdingLine;
  /** Lo que recibe quien cobra: base + ITBIS − retenciones. */
  netMinor: Minor;
}

/** Qué se le pagó al de fuera, para el IR-17: las regalías y las licencias, publicidad y datos van en casillas propias. */
export type AbroadConcept = 'royalties' | 'digital' | 'other';
/** Sin contestarlo: en el 609 los detalles 81 a 84 son regalías e intangibles; lo demás no se adivina. */
export const abroadConcept = (foreign: { concept?: AbroadConcept | undefined; serviceDetail: number | null } | undefined): AbroadConcept =>
  foreign?.concept ?? (foreign?.serviceDetail != null && Math.trunc(foreign.serviceDetail / 10) === 8 ? 'royalties' : 'other');
/** Casilla del IR-17 de un pago al exterior. Regalías y licencias tienen casilla propia desde que tienen tasa propia. */
export const abroadBox = (concept: AbroadConcept, date: IsoDate): number => (date < '2026-07-01' || concept === 'other' ? 10 : concept === 'royalties' ? 22 : 23);

const NOTICE_AGENT = 'Código Tributario, art. 309; folleto de retenciones de la DGII, diciembre de 2026';
const NG_02_26 = '2026-09-16';
/** La Norma 02-26: a quien factura con e-CF no se le retiene lo de la 02-05 y sus modificaciones desde esa fecha. */
export const electronicExempts = (voucher: string, date: IsoDate): boolean => /^E(31|33|34)/.test(voucher) && date >= NG_02_26;

const isRst = (p: Party): boolean => p.regime === 'rst_income' || p.regime === 'rst_purchases';
/** Retiene ISR quien es sociedad, negocio de único dueño o entidad del Estado. */
const isIsrAgent = (p: Party): boolean => p.person === 'company' || p.soleProprietor === true || p.state === true;

const none = (form: 'ir17' | 'it1', reason: WithholdingReason, source: string, confirmed = true): WithholdingLine => ({
  applies: false,
  baseMinor: 0,
  rateBp: 0,
  amountMinor: 0,
  source,
  confirmed,
  reason,
  form,
  code606: null,
  box: null,
});

function charge(form: 'ir17' | 'it1', key: RateKey, base: Minor, date: IsoDate, more: { source?: string; confirmed?: boolean; code606?: string; box?: number }): WithholdingLine {
  const rate = rateOn(key, date);
  if (rate === null) return none(form, 'unknown_date', '', false);
  return {
    applies: true,
    baseMinor: base,
    rateBp: rate.value,
    amountMinor: form === 'ir17' ? applyRateHalfDown(base, rate.value) : applyRate(base, rate.value),
    source: more.source ?? rate.source,
    confirmed: rate.confirmed && more.confirmed !== false,
    reason: null,
    form,
    code606: more.code606 ?? null,
    box: more.box ?? null,
  };
}

function isrFor({ payer, payee, concept, date, baseMinor, electronicVoucher }: Payment): WithholdingLine {
  if (!isIsrAgent(payer)) return none('ir17', 'payer_not_agent', NOTICE_AGENT);
  const isr = (key: RateKey, box: number, code606?: string, confirmed = true) => charge('ir17', key, baseMinor, date, { box, confirmed, ...(code606 === undefined ? {} : { code606 }) });
  if (payee.abroad === true) {
    if (concept === 'royalties') return isr('isr_abroad_royalties', abroadBox('royalties', date));
    if (concept === 'software_license' || concept === 'online_ads' || concept === 'data_storage') return isr('isr_abroad_digital', abroadBox('digital', date));
    if (concept === 'dividends') return isr('isr_dividends', 5);
    if (concept === 'interest') return isr('isr_abroad_interest', payee.person === 'company' ? 6 : 8);
    return concept === 'goods' ? none('ir17', 'goods', 'Código Tributario, art. 305') : isr('isr_abroad', 10);
  }
  if (concept === 'dividends') return isr('isr_dividends', 5);
  // Al emisor electrónico autorizado que factura con e-CF, el Estado no le retiene el 5 %. Sin saber si lo está, se
  // propone y se avisa.
  const fromState = () =>
    electronicVoucher === true && payee.electronicIssuer === true
      ? none('ir17', 'electronic_issuer', 'Ley 32-23, art. 34, y Decreto 587-24, art. 44')
      : isr('isr_state', 12, '07', !(electronicVoucher === true && payee.electronicIssuer === undefined));
  if (payee.person === 'company') return payer.state === true ? fromState() : none('ir17', 'payee_company', NOTICE_AGENT);
  // El cuadro del RST en el folleto de la DGII sigue diciendo 10 %: se propone la tasa de la ley, sin darla por segura.
  const confirmed = !isRst(payee) && !isRst(payer);
  switch (concept) {
    case 'goods':
      return payer.state === true ? fromState() : none('ir17', 'goods', NOTICE_AGENT);
    case 'real_estate_rent':
    case 'equipment_rent':
      return isr('isr_rent', 1, '01', confirmed);
    case 'technical':
      return isr('isr_technical', 17, '04', confirmed);
    case 'construction':
      // El folleto nombra la albañilería al 3 %; si alcanza a todo contratista de obra no está claro.
      return isr('isr_technical', 17, '04', false);
    case 'interest':
      return isr('isr_interest_natural', 11, '06');
    case 'royalties':
      return isr('isr_other', 16, '03', confirmed);
    default:
      return isr('isr_fees', 2, '02', confirmed);
  }
}

function vatFor(p: Payment): WithholdingLine {
  const { payer, payee, concept, date, vatMinor } = p;
  if (vatMinor === 0) return none('it1', 'no_vat', 'Reglamento 293-11, art. 25');
  const vat = (key: 'vat_withheld_30' | 'vat_withheld_100', box: number, source: string, confirmed = true) => charge('it1', key, vatMinor, date, { box, source, confirmed });
  if (isRst(payer)) return none('it1', 'payer_rst', 'Folleto de retenciones de la DGII, diciembre de 2026: cuadro del RST');
  if (payee.registered === false) return vat('vat_withheld_100', 47, 'Norma General 05-19: comprobante de compras');
  if (isRst(payee)) return vat('vat_withheld_100', 44, 'Decreto 265-19, art. 9');

  if (payee.person === 'natural') {
    if (!isIsrAgent(payer)) return none('it1', 'payer_not_agent', 'Reglamento 293-11, art. 25');
    if (concept === 'goods') return none('it1', 'goods', 'Reglamento 293-11, art. 25');
    return vat('vat_withheld_100', 39, concept === 'construction' ? 'Norma General 07-07, art. 3' : 'Reglamento 293-11, art. 25');
  }

  // Entre sociedades: solo lo que nombra cada norma, y solo si quien paga es sociedad.
  if (concept === 'goods') return none('it1', 'goods', 'Normas Generales 02-05 y 07-09');
  if (payer.person !== 'company') return none('it1', 'payer_not_agent', 'Norma General 02-05: solo sociedades');
  if (payee.nonprofit === true) return vat('vat_withheld_100', 40, 'Norma General 01-11');
  if (concept === 'construction') {
    // La Norma 02-26 excluye las retenciones «de la 02-05 y sus modificaciones» y no nombra la 07-07.
    return vat('vat_withheld_30', 43, 'Norma General 07-07, art. 3', !(p.electronicVoucher === true && date >= NG_02_26));
  }
  const covered = concept === 'professional' || concept === 'equipment_rent' || concept === 'security';
  if (!covered) return none('it1', 'concept_not_covered', 'Normas Generales 02-05 y 07-09');
  const electronic = p.electronicVoucher === true && date >= NG_02_26;
  if (electronic && payee.electronicIssuer === true) return none('it1', 'electronic_issuer', 'Norma General 02-26');
  // Con e-CF y sin saber si quien cobra está autorizado, se propone retener y se pide el dato.
  const confirmed = !(electronic && payee.electronicIssuer === undefined);
  return concept === 'security' ? vat('vat_withheld_100', 42, 'Norma General 07-09', confirmed) : vat('vat_withheld_30', 43, 'Norma General 02-05', confirmed);
}

export function withholdingFor(p: Payment): Withholding {
  const isr = isrFor(p);
  const vat = vatFor(p);
  return { isr, vat, netMinor: p.baseMinor + p.vatMinor - isr.amountMinor - vat.amountMinor };
}
