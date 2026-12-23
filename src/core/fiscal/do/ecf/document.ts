// Un comprobante electrónico leído, venga del XML, del resumen de consumo o del enlace del QR.
//
// Fuentes: Formato de e-CF 1.0, Formato de resumen de factura de consumo 1.0, Informe técnico y XSD de la DGII.
import { isIsoDate } from '../../../dates';
import { err, ok, type Result } from '../../../result';
import type { TaxIdValue } from '../../tax-id';
import { parseVoucher } from '../../voucher';
import { MAX_FILE_AMOUNT } from '../exports/common';
import { applyRate, baseWithin, mulDiv } from '../rounding';
import type { IsoDate, Minor } from '../types';
import { child, childrenOf, parseXml, textOf, type XmlNode, type XmlProblem } from './xml';

/** xml: el comprobante entero. summary: el resumen de una factura de consumo. link: solo lo que trae el QR. */
export type EcfDetail = 'xml' | 'summary' | 'link';
export type EcfEnvironment = 'production' | 'test' | 'certification';

export interface EcfDocument {
  detail: EcfDetail;
  /** Del enlace. El XML no lo dice: null. */
  environment: EcfEnvironment | null;
  /** '31' a '47'. */
  type: string;
  voucher: string;
  issuer: TaxIdValue;
  issuerName: string | null;
  buyer: TaxIdValue | null;
  buyerForeignId: string | null;
  buyerName: string | null;
  /** null: el enlace de consumo menor no la trae. */
  date: IsoDate | null;
  /** Hasta cuándo vale la secuencia. */
  sequenceUntil: IsoDate | null;
  incomeType: number | null;
  /** 1 contado, 2 crédito, 3 gratuito. */
  paymentType: number | null;
  /** Códigos del e-CF, que no son los del 606. */
  payments: Array<{ code: number; amountMinor: Minor }>;
  /** Montos gravados al 18 %, al 16 % y a tasa cero. */
  taxedMinor: { general: Minor; reduced: Minor; zero: Minor };
  exemptMinor: Minor;
  vatMinor: Minor;
  tipMinor: Minor;
  selectiveMinor: Minor;
  otherTaxesMinor: Minor;
  totalMinor: Minor;
  /** Va en el papel y no es parte del comprobante. Puede ser negativo. */
  nonBillableMinor: Minor;
  vatWithheldMinor: Minor;
  isrWithheldMinor: Minor;
  servicesMinor: Minor;
  goodsMinor: Minor;
  /** Lo que no venía y se calculó: hay que confirmarlo. */
  estimated: Array<'vat' | 'split'>;
  /** Moneda original, si no es peso. Los montos de arriba siempre son pesos. */
  currency: { code: string; rate: string | null } | null;
  reference: { voucher: string; date: IsoDate | null; code: number | null } | null;
  lines: number;
  /** Nombre de la primera línea, para la descripción. */
  firstItem: string | null;
  securityCode: string | null;
  /** Lo que el propio documento no cumple. */
  issues: EcfIssue[];
}

export type EcfIssue =
  | 'total_mismatch' // las partes no suman el total
  | 'lines_mismatch' // las líneas no suman los montos
  | 'reference_missing' // nota sin comprobante modificado
  | 'too_many_items';

export type EcfProblem =
  | { reason: 'xml'; xml: XmlProblem }
  | { reason: 'not_ecf' } // otro XML
  | { reason: 'missing' | 'invalid'; field: string };

const TYPES: ReadonlySet<string> = new Set(['31', '32', '33', '34', '41', '43', '44', '45', '46', '47']);
/** Pesos que se admiten de diferencia por redondeo, en centavos. */
const TOLERANCE: Minor = 100;
const MAX_ITEMS = 10_000;

class FieldError extends Error {
  constructor(readonly problem: EcfProblem) {
    super(problem.reason);
  }
}
const fail = (reason: 'missing' | 'invalid', field: string): never => {
  throw new FieldError({ reason, field });
};

/** '1250.5' → 125050. Lo que no es un monto del formato es un error, no un cero. */
export function ecfAmount(text: string): Minor | null {
  const m = /^(-?)(\d{1,16})(?:\.(\d{1,2}))?$/.exec(text);
  if (!m) return null;
  const minor = Number(m[2]) * 100 + Number((m[3] ?? '').padEnd(2, '0'));
  if (minor > MAX_FILE_AMOUNT) return null;
  return m[1] === '-' && minor !== 0 ? -minor : minor;
}

/** '5-11-2026' → '2026-11-05'. */
export function ecfDate(text: string): IsoDate | null {
  const m = /^(\d{1,2})-(\d{1,2})-(\d{4})(?:\s.*)?$/.exec(text);
  if (!m) return null;
  const iso = `${m[3]}-${m[2]!.padStart(2, '0')}-${m[1]!.padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

/** RNC de 9 cifras o cédula de 11. */
export function ecfTaxId(text: string): TaxIdValue | null {
  const digits = text.replace(/[\s-]/g, '');
  if (/^\d{9}$/.test(digits)) return { kind: 'rnc', value: digits };
  return /^\d{11}$/.test(digits) ? { kind: 'cedula', value: digits } : null;
}

const amountAt = (node: XmlNode | null, name: string): Minor => {
  const text = textOf(node, name);
  return text === null ? 0 : (ecfAmount(text) ?? fail('invalid', name));
};
const unsignedAt = (node: XmlNode | null, name: string): Minor => {
  const amount = amountAt(node, name);
  return amount < 0 ? fail('invalid', name) : amount;
};
const required = (node: XmlNode | null, name: string): string => textOf(node, name) ?? fail('missing', name);
const dateAt = (node: XmlNode | null, name: string): IsoDate | null => {
  const text = textOf(node, name);
  return text === null ? null : (ecfDate(text) ?? fail('invalid', name));
};
const codeAt = (node: XmlNode | null, name: string): number | null => {
  const text = textOf(node, name);
  return text === null ? null : /^\d{1,2}$/.test(text) ? Number(text) : fail('invalid', name);
};

/** Tabla de impuestos adicionales: 001 es la propina, 002 y 005 contribución y primera placa, y el resto selectivo. */
function additional(totals: XmlNode | null): { tip: Minor; selective: Minor; other: Minor } {
  const out = { tip: 0, selective: 0, other: 0 };
  for (const tax of childrenOf(child(totals, 'ImpuestosAdicionales'), 'ImpuestoAdicional')) {
    const code = required(tax, 'TipoImpuesto');
    const value =
      unsignedAt(tax, 'MontoImpuestoSelectivoConsumoEspecifico') + unsignedAt(tax, 'MontoImpuestoSelectivoConsumoAdvalorem') + unsignedAt(tax, 'OtrosImpuestosAdicionales');
    if (code === '001') out.tip += value;
    else if (code === '002' || code === '005') out.other += value;
    else out.selective += value;
  }
  // Lo que el total declara y la tabla no detalla.
  const rest = unsignedAt(totals, 'MontoImpuestoAdicional') - out.tip - out.selective - out.other;
  if (rest > 0) out.other += rest;
  return out;
}

interface Lines {
  goods: Minor;
  services: Minor;
  count: number;
  first: string | null;
}
function itemsOf(root: XmlNode, withVat: boolean): Lines {
  const out: Lines = { goods: 0, services: 0, count: 0, first: null };
  for (const item of childrenOf(child(root, 'DetallesItems'), 'Item')) {
    out.count += 1;
    if (out.count > MAX_ITEMS) continue;
    out.first ??= textOf(item, 'NombreItem');
    const billing = codeAt(item, 'IndicadorFacturacion');
    if (billing === 0) continue; // no facturable
    let value = unsignedAt(item, 'MontoItem');
    if (withVat && (billing === 1 || billing === 2)) value = baseWithin(value, billing === 1 ? 1800 : 1600);
    if (textOf(item, 'IndicadorBienoServicio') === '2') out.services += value;
    else out.goods += value;
  }
  return out;
}

function fromXml(root: XmlNode): EcfDocument {
  const summary = root.name === 'RFCE';
  const head = child(root, 'Encabezado') ?? fail('missing', 'Encabezado');
  const id = child(head, 'IdDoc') ?? fail('missing', 'IdDoc');
  const issuerNode = child(head, 'Emisor') ?? fail('missing', 'Emisor');
  const buyerNode = child(head, 'Comprador');
  const totals = child(head, 'Totales') ?? fail('missing', 'Totales');

  const voucher = voucherOf(required(id, 'eNCF'), 'eNCF');
  const type = required(id, 'TipoeCF');
  if (type !== voucher.type) fail('invalid', 'TipoeCF');
  const issuer = ecfTaxId(required(issuerNode, 'RNCEmisor')) ?? fail('invalid', 'RNCEmisor');
  const buyerText = textOf(buyerNode, 'RNCComprador');
  const buyer = buyerText === null ? null : (ecfTaxId(buyerText) ?? fail('invalid', 'RNCComprador'));
  required(issuerNode, 'FechaEmision');
  const date = dateAt(issuerNode, 'FechaEmision');
  required(totals, 'MontoTotal');

  const taxedMinor = { general: unsignedAt(totals, 'MontoGravadoI1'), reduced: unsignedAt(totals, 'MontoGravadoI2'), zero: unsignedAt(totals, 'MontoGravadoI3') };
  const detailed = taxedMinor.general + taxedMinor.reduced + taxedMinor.zero;
  const taxed = unsignedAt(totals, 'MontoGravadoTotal');
  // Si solo viene el total, se cuenta como gravado a la tasa general.
  if (detailed === 0) taxedMinor.general = taxed;
  const exemptMinor = unsignedAt(totals, 'MontoExento');
  const vatMinor = unsignedAt(totals, 'TotalITBIS');
  const extra = additional(totals);
  const totalMinor = unsignedAt(totals, 'MontoTotal');
  const baseMinor = Math.max(detailed, taxed) + exemptMinor;

  const issues: EcfIssue[] = [];
  const parts = baseMinor + vatMinor + extra.tip + extra.selective + extra.other;
  if (Math.abs(parts - totalMinor) > TOLERANCE || (detailed !== 0 && taxed !== 0 && Math.abs(detailed - taxed) > TOLERANCE)) issues.push('total_mismatch');

  const items = itemsOf(root, textOf(id, 'IndicadorMontoGravado') === '1');
  if (items.count > MAX_ITEMS) issues.push('too_many_items');
  const listed = items.goods + items.services;
  const adjusted = child(root, 'DescuentosORecargos') !== null;
  if (items.count > 0 && !adjusted && Math.abs(listed - baseMinor) > TOLERANCE * items.count) issues.push('lines_mismatch');
  // Los descuentos globales se reparten según lo que pesan bienes y servicios.
  const servicesMinor = listed === 0 ? 0 : mulDiv(baseMinor, items.services, listed);

  const info = child(root, 'InformacionReferencia');
  const modified = textOf(info, 'NCFModificado');
  if ((type === '33' || type === '34') && modified === null) issues.push('reference_missing');
  const other = child(head, 'OtraMoneda');
  const currency = textOf(other, 'TipoMoneda');

  return {
    detail: summary ? 'summary' : 'xml',
    environment: null,
    type,
    voucher: voucher.value,
    issuer,
    issuerName: textOf(issuerNode, 'RazonSocialEmisor') ?? textOf(issuerNode, 'NombreComercial'),
    buyer,
    buyerForeignId: textOf(buyerNode, 'IdentificadorExtranjero'),
    buyerName: textOf(buyerNode, 'RazonSocialComprador'),
    date,
    sequenceUntil: dateAt(id, 'FechaVencimientoSecuencia'),
    incomeType: codeAt(id, 'TipoIngresos'),
    paymentType: codeAt(id, 'TipoPago'),
    payments: childrenOf(child(id, 'TablaFormasPago'), 'FormaDePago').map((p) => ({ code: codeAt(p, 'FormaPago') ?? fail('missing', 'FormaPago'), amountMinor: unsignedAt(p, 'MontoPago') })),
    taxedMinor,
    exemptMinor,
    vatMinor,
    tipMinor: extra.tip,
    selectiveMinor: extra.selective,
    otherTaxesMinor: extra.other,
    totalMinor,
    nonBillableMinor: amountAt(totals, 'MontoNoFacturable'),
    vatWithheldMinor: unsignedAt(totals, 'TotalITBISRetenido'),
    isrWithheldMinor: unsignedAt(totals, 'TotalISRRetencion'),
    servicesMinor,
    goodsMinor: baseMinor - servicesMinor,
    estimated: listed === 0 ? ['split'] : [],
    currency: currency === null || currency === 'DOP' ? null : { code: currency, rate: textOf(other, 'TipoCambio') },
    reference: modified === null ? null : { voucher: modified, date: dateAt(info, 'FechaNCFModificado'), code: codeAt(info, 'CodigoModificacion') },
    lines: items.count,
    firstItem: items.first,
    securityCode: textOf(head, 'CodigoSeguridadeCF'),
    issues,
  };
}

function voucherOf(text: string, field: string): { value: string; type: string } {
  const parsed = parseVoucher(text);
  if (!parsed.ok || !TYPES.has(parsed.value.type.code)) return fail('invalid', field);
  return { value: parsed.value.value, type: parsed.value.type.code };
}

function guarded(read: () => EcfDocument): Result<EcfDocument, EcfProblem> {
  try {
    return ok(read());
  } catch (e) {
    if (e instanceof FieldError) return err(e.problem);
    throw e;
  }
}

/** Lee el XML de un e-CF (31 a 47) o el resumen de una factura de consumo. No comprueba la firma: hay que decirlo. */
export function parseEcfXml(text: string): Result<EcfDocument, EcfProblem> {
  const xml = parseXml(text);
  if (!xml.ok) return err({ reason: 'xml', xml: xml.error });
  if (xml.value.name !== 'ECF' && xml.value.name !== 'RFCE') return err({ reason: 'not_ecf' });
  return guarded(() => fromXml(xml.value));
}

// ── El enlace del QR ────────────────────────────────────────────────────────────────────

const ENVIRONMENTS: Readonly<Record<string, EcfEnvironment>> = { ecf: 'production', testecf: 'test', certecf: 'certification' };
/** En estos tipos la factura lleva ITBIS casi siempre. En los demás no lleva nunca. */
const WITH_VAT: ReadonlySet<string> = new Set(['31', '32', '33', '34', '41', '45']);
const LINK = /https?:\/\/(ecf|fc)\.dgii\.gov\.do\/([a-z]+)\/(ConsultaTimbreFC|ConsultaTimbre)\/?\?([^\s"'<>]{1,2000})/i;

/**
 * Lee el enlace del QR de un e-CF, aunque venga dentro de un texto compartido. null si no hay ninguno. No consulta nada:
 * el ITBIS no viene y se propone como si toda la factura fuera al 18 %.
 */
export function parseEcfUrl(text: string): Result<EcfDocument, EcfProblem> | null {
  const m = LINK.exec(text.slice(0, 10_000));
  if (!m) return null;
  const environment = ENVIRONMENTS[m[2]!.toLowerCase()];
  if (environment === undefined) return null;
  return guarded(() => {
    const params = new Map<string, string>();
    for (const pair of m[4]!.split('#')[0]!.split('&')) {
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).toLowerCase();
      if (params.has(name)) fail('invalid', name);
      try {
        // Un «+» es parte del código de seguridad, no un espacio.
        params.set(name, decodeURIComponent(pair.slice(eq + 1)).trim());
      } catch {
        fail('invalid', name);
      }
    }
    const get = (name: string): string | null => params.get(name.toLowerCase()) || null;
    const need = (name: string): string => get(name) ?? fail('missing', name);
    const voucher = voucherOf(need('ENCF'), 'ENCF');
    const issuer = ecfTaxId(need('RncEmisor')) ?? fail('invalid', 'RncEmisor');
    const buyerText = get('RncComprador');
    const buyer = buyerText === null ? null : (ecfTaxId(buyerText) ?? fail('invalid', 'RncComprador'));
    const dateText = get('FechaEmision');
    const date = dateText === null ? null : (ecfDate(dateText) ?? fail('invalid', 'FechaEmision'));
    if (date === null && m[3]!.toLowerCase() === 'consultatimbre') fail('missing', 'FechaEmision');
    const totalMinor = ecfAmount(need('MontoTotal')) ?? fail('invalid', 'MontoTotal');
    if (totalMinor < 0) fail('invalid', 'MontoTotal');
    const general = WITH_VAT.has(voucher.type) ? baseWithin(totalMinor, 1800) : 0;
    const vatMinor = general === 0 ? 0 : totalMinor - general;
    const base = totalMinor - vatMinor;
    return {
      detail: 'link',
      environment,
      type: voucher.type,
      voucher: voucher.value,
      issuer,
      issuerName: null,
      buyer,
      buyerForeignId: null,
      buyerName: null,
      date,
      sequenceUntil: null,
      incomeType: null,
      paymentType: null,
      payments: [],
      taxedMinor: { general, reduced: 0, zero: voucher.type === '46' ? base : 0 },
      exemptMinor: general === 0 && voucher.type !== '46' ? base : 0,
      vatMinor,
      tipMinor: 0,
      selectiveMinor: 0,
      otherTaxesMinor: 0,
      totalMinor,
      nonBillableMinor: 0,
      vatWithheldMinor: 0,
      isrWithheldMinor: 0,
      servicesMinor: 0,
      goodsMinor: base,
      estimated: ['vat', 'split'],
      currency: null,
      reference: null,
      lines: 0,
      firstItem: null,
      securityCode: get('CodigoSeguridad'),
      issues: [],
    } satisfies EcfDocument;
  });
}

/** El ITBIS que sale de aplicar las tasas a los montos gravados. */
export function ecfVatExpected(d: EcfDocument): Minor {
  return applyRate(d.taxedMinor.general, 1800) + applyRate(d.taxedMinor.reduced, 1600);
}
