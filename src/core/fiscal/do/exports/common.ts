// Lo que comparten los archivos 606, 607, 608 y 609 (Norma General 07-18; plantillas y herramienta de prevalidación de
// la DGII, versión 4.0.0.9, leídas y no ejecutadas): columnas separadas por «|» sin barra final, CRLF entre líneas y ninguno tras la última,
// solo ASCII, fechas AAAAMMDD, importes con punto y dos decimales, sin signo, y vacío donde no aplica.
import { isIsoDate } from '../../../dates';
import { Money } from '../../../money';
import { rateOn } from '../rates';
import { applyRate } from '../rounding';
import { checkTaxId, type TaxIdValue } from '../../tax-id';
import { parseVoucher, type VoucherProblem } from '../../voucher';
import type { IsoDate, Minor } from '../types';

export type FilingForm = '606' | '607' | '608' | '609';
/** blocks: la herramienta de la DGII lo rechaza o el instructivo no lo admite. warns: pasa, o no se sabe; conviene mirarlo. */
export type Severity = 'blocks' | 'warns';

export type FilingProblemCode =
  // Encabezado
  | 'taxpayer_missing'
  | 'taxpayer_format'
  | 'taxpayer_digit'
  | 'period_invalid'
  | 'period_open' // el mes no ha terminado
  | 'too_many_rows'
  | 'empty' // no hay archivo en cero: se marca en la web de la DGII
  // Persona
  | 'party_missing'
  | 'party_kind' // ese formato no admite ese documento
  | 'party_format'
  | 'party_digit'
  | 'party_must_be_self' // gastos menores, pagos al exterior y registro único llevan el RNC propio
  | 'party_must_be_person' // comprobante de compras: cédula
  | 'party_must_be_registered' // nota sobre un comprobante que exige RNC o cédula
  // Comprobante
  | 'voucher_format'
  | 'voucher_type'
  | 'voucher_electronic' // e-NCF en un archivo que solo admite serie B
  | 'voucher_too_old'
  | 'voucher_repeated'
  | 'modifies_missing'
  | 'modifies_unexpected'
  | 'modifies_format'
  | 'modifies_type'
  // Fechas
  | 'date_invalid'
  | 'date_future'
  | 'date_too_old'
  | 'month_mismatch'
  | 'late_document' // de un mes anterior, sin retención que lo justifique
  | 'paid_before_document'
  | 'paid_month_mismatch'
  | 'payment_date_missing'
  | 'withheld_month_mismatch'
  | 'withheld_date_missing'
  | 'withheld_date_unexpected'
  // Montos
  | 'amount_invalid'
  | 'amount_too_long'
  | 'amount_missing'
  | 'amount_not_allowed' // esa columna va vacía en ese tipo de comprobante
  | 'below_threshold' // consumo que va en el resumen y no en el detalle
  | 'vat_over_amount'
  | 'vat_rate_exceeded'
  | 'vat_not_allowed'
  | 'vat_part_exceeds' // retenido, al costo o en proporcionalidad mayor que el facturado
  | 'vat_withheld_missing'
  | 'isr_type_missing'
  | 'isr_type_invalid'
  | 'isr_amount_missing'
  | 'isr_exceeds_rate'
  | 'isr_rounding' // medio centavo por encima del tope: la herramienta puede rechazarlo
  | 'cattle_rule' // la retención 09 exige gasto 02, comprobante de compras y bienes
  | 'tip_exceeds'
  | 'total_mismatch' // las formas de pago no suman la factura
  // Códigos
  | 'expense_type_missing'
  | 'expense_type_invalid'
  | 'payment_method_missing'
  | 'payment_method_invalid'
  | 'income_type_missing'
  | 'income_type_invalid'
  | 'void_code_missing'
  | 'void_code_invalid'
  | 'text_missing'
  | 'text_characters'
  | 'text_too_long'
  | 'country_invalid'
  | 'service_detail_missing'
  | 'service_detail_invalid'
  | 'presumed_exceeds';

export interface FilingProblem {
  code: FilingProblemCode;
  severity: Severity;
  /** Línea de detalle, desde 1. 0: el encabezado o el archivo entero. */
  row: number;
  /** `id` de lo que entró, para llevar a la persona hasta ahí. */
  id: string | null;
  /** Número oficial de la columna. null si no es de una sola. */
  column: number | null;
  /** Lo que la interfaz necesita para escribir la frase. Los importes, en centavos. */
  data: Record<string, string | number | null>;
}

export interface FilingRequest<T> {
  taxpayer: TaxIdValue | null;
  /** 'AAAA-MM'. */
  period: string;
  /** Hoy, para no aceptar fechas futuras. */
  today: IsoDate;
  rows: readonly T[];
}

export interface FilingFile {
  form: FilingForm;
  period: string;
  fileName: string;
  /** null si algo impide enviarlo. */
  text: string | null;
  /** Las mismas líneas aunque algo impida enviarlas: de aquí sale la huella de lo presentado. */
  content: string;
  count: number;
  problems: FilingProblem[];
  /** Solo el 608: el archivo sin las filas a las que les falta el motivo, para revisarlo mientras tanto. */
  draft?: string;
}

const PERIOD = /^\d{4}-(?:0[1-9]|1[0-2])$/;
const TYPES_SINCE = { B: '2018-05-01', E: '2019-01-01' } as const;
/** Centavos: la columna es de 12 posiciones con el punto. */
export const MAX_FILE_AMOUNT: Minor = 99_999_999_999;
const VAT_TOLERANCE: Minor = 55;
/** Máximos de la plantilla. No está confirmado que la Oficina Virtual acepte más, así que avisa y no impide. */
const MAX_ROWS: Readonly<Record<FilingForm, number>> = { '606': 10_000, '607': 65_000, '608': 4_999, '609': 5_000 };

export const amount = (minor: Minor): string => Money.toDecimalString(minor, 2);
/** Vacío cuando es cero: así escribe la plantilla lo que no aplica. */
export const optional = (minor: Minor): string => (minor === 0 ? '' : amount(minor));
export const day = (date: IsoDate | null): string => (date === null ? '' : date.replaceAll('-', ''));
export const code2 = (n: number | null): string => (n === null ? '' : String(n).padStart(2, '0'));
export const monthOf = (date: IsoDate): string => date.slice(0, 7);

/** La extensión del 606 va en mayúsculas y la de los demás no, como en las plantillas. */
export function filingFileName(form: FilingForm, taxId: string, period: string): string {
  return `DGII_F_${form}_${taxId}_${period.replace('-', '')}.${form === '606' ? 'TXT' : 'txt'}`;
}

/** Junta los problemas de una fila sin repetir su número y su id. */
export class Checker {
  readonly problems: FilingProblem[] = [];
  private row = 0;
  private id: string | null = null;

  at(row: number, id: string | null): void {
    this.row = row;
    this.id = id;
  }
  block(code: FilingProblemCode, column: number | null, data: FilingProblem['data'] = {}): void {
    this.problems.push({ code, severity: 'blocks', row: this.row, id: this.id, column, data });
  }
  warn(code: FilingProblemCode, column: number | null, data: FilingProblem['data'] = {}): void {
    this.problems.push({ code, severity: 'warns', row: this.row, id: this.id, column, data });
  }

  /** true si la fecha sirve para seguir comprobando. */
  date(value: IsoDate, column: number, today: IsoDate): boolean {
    if (!isIsoDate(value)) {
      this.block('date_invalid', column, { value });
      return false;
    }
    if (value > today) this.block('date_future', column, { value });
    if (value < '2004-01-01') this.block('date_too_old', column, { value });
    return true;
  }

  /** Todas las columnas de dinero: enteras, sin signo y que quepan. */
  amounts(values: ReadonlyArray<readonly [column: number, minor: Minor]>): boolean {
    let good = true;
    for (const [column, minor] of values) {
      if (Money.isValidAmount(minor) && minor <= MAX_FILE_AMOUNT) continue;
      good = false;
      this.block(Money.isValidAmount(minor) ? 'amount_too_long' : 'amount_invalid', column, { amount: minor });
    }
    return good;
  }

  /** RNC o cédula bien formados. El dígito verificador avisa: hay documentos reales que no lo cumplen. */
  party(id: TaxIdValue, column: number): void {
    const problem = /^0+$/.test(id.value) ? 'characters' : checkTaxId(id);
    if (problem === 'digit') this.warn('party_digit', column, { value: id.value });
    else if (problem !== null) this.block('party_format', column, { value: id.value, reason: problem });
  }

  /** Lee el comprobante y comprueba su forma, si el formato admite ese tipo y desde cuándo existe la serie. */
  voucher(value: string, column: number, date: IsoDate, allowed: ReadonlySet<string>): string | null {
    const parsed = parseVoucher(value);
    if (!parsed.ok || parsed.value.value !== value) {
      const reason: VoucherProblem = parsed.ok ? 'characters' : parsed.error.reason;
      this.block('voucher_format', column, { value, reason, suggestion: parsed.ok ? parsed.value.value : parsed.error.suggestion });
      return null;
    }
    const { type } = parsed.value;
    if (!allowed.has(type.code)) {
      const electronic = type.series === 'E' && type.twin !== null && allowed.has(type.twin);
      this.block(electronic ? 'voucher_electronic' : 'voucher_type', column, { value, type: type.code });
    }
    if (isIsoDate(date) && date < TYPES_SINCE[type.series]) this.block('voucher_too_old', column, { value, since: TYPES_SINCE[type.series] });
    return type.code;
  }

  /** El ITBIS no pasa del monto ni de la tasa general sobre el monto más el selectivo, con 55 centavos de margen. */
  vat(v: { vatMinor: Minor; baseMinor: Minor; selectiveMinor: Minor; date: IsoDate; column: number }): void {
    if (v.vatMinor > v.baseMinor) {
      this.block('vat_over_amount', v.column, { vat: v.vatMinor, amount: v.baseMinor });
      return;
    }
    const rate = isIsoDate(v.date) ? rateOn('itbis_general', v.date) : null;
    if (v.vatMinor === 0 || rate === null) return;
    const max = applyRate(v.baseMinor + v.selectiveMinor, rate.value);
    if (v.vatMinor > max + VAT_TOLERANCE) this.block('vat_rate_exceeded', v.column, { vat: v.vatMinor, max, rateBp: rate.value });
  }

  codeIn(value: number | null, max: number, column: number, missing: FilingProblemCode, invalid: FilingProblemCode): void {
    if (value === null) this.block(missing, column);
    else if (!Number.isInteger(value) || value < 1 || value > max) this.block(invalid, column, { value });
  }
}

/** Tipo de un comprobante modificado: serie B o E, o las de 19 posiciones de antes de mayo de 2018. */
export function modifiedType(value: string): string | null {
  if (/^[AP]\d{18}$/.test(value)) return value.slice(9, 11);
  const parsed = parseVoucher(value);
  return parsed.ok && parsed.value.value === value ? parsed.value.type.code : null;
}

/**
 * Comprueba encabezado y filas y, si nada lo impide, escribe el archivo. `check` recibe la fila y devuelve sus columnas;
 * lo que esté mal lo anota en el Checker.
 */
export function buildFiling<T extends { id: string }>(
  form: FilingForm,
  request: FilingRequest<T>,
  columns: (row: T) => readonly string[],
  check: (row: T, checker: Checker) => void,
): FilingFile {
  const checker = new Checker();
  const { taxpayer, period, today, rows } = request;
  const taxId = taxpayer?.value ?? '';
  if (taxpayer === null || taxId === '') checker.block('taxpayer_missing', 2);
  else {
    const problem = taxpayer.kind !== 'rnc' && taxpayer.kind !== 'cedula' ? 'characters' : /^0+$/.test(taxId) ? 'characters' : checkTaxId(taxpayer);
    if (problem === 'digit') checker.warn('taxpayer_digit', 2, { value: taxId });
    else if (problem !== null) checker.block('taxpayer_format', 2, { value: taxId, reason: problem });
  }
  const goodPeriod = PERIOD.test(period) && period >= '2018-05';
  if (!goodPeriod) checker.block('period_invalid', 3, { period });
  else if (period > monthOf(today)) checker.block('period_invalid', 3, { period });
  else if (period === monthOf(today)) checker.warn('period_open', 3, { period });
  if (rows.length === 0) checker.block('empty', 4);
  if (rows.length > MAX_ROWS[form]) checker.warn('too_many_rows', 4, { count: rows.length, max: MAX_ROWS[form] });

  if (goodPeriod) {
    rows.forEach((row, i) => {
      checker.at(i + 1, row.id);
      check(row, checker);
    });
  }
  const { problems } = checker;
  const blocked = problems.some((p) => p.severity === 'blocks');
  const lines = [[form, taxId, period.replace('-', ''), String(rows.length)], ...rows.map(columns)];
  const content = lines.map((line) => line.join('|')).join('\r\n');
  return {
    form,
    period,
    fileName: filingFileName(form, taxId, period),
    text: blocked ? null : content,
    content,
    count: rows.length,
    problems,
  };
}

/** Avisa de cada repetición en la segunda fila y las siguientes, nombrando la primera. */
export function repeatedBy<T extends { id: string }>(key: (row: T) => string, severity: 'block' | 'warn' = 'block'): (row: T, checker: Checker, column: number) => void {
  const seen = new Map<string, string>();
  return (row, checker, column) => {
    const k = key(row);
    const first = seen.get(k);
    if (first === undefined) seen.set(k, row.id);
    else checker[severity]('voucher_repeated', column, { value: k.split('|').at(-1) ?? k, firstId: first });
  };
}
