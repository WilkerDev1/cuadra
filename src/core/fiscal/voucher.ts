// Números de comprobante fiscal: NCF (serie B, 11 posiciones) y e-NCF (serie E, 13). Forma, tipo y para qué sirve.
// Cuadra no los emite ni los consulta: la persona pega el que recibió o el que le dio su sistema autorizado.
//
// Fuente de los tipos y su uso: guía informativa de NCF e informe técnico de e-CF de la DGII, y la Norma General
// 05-2019. Lo que esos documentos no afirman queda en 'depends': no se adivina.
import { err, ok, type Result } from '../result';

/** Para quien recibe el papel. depends: hay que mirarlo con el contador. */
export type VoucherSupport = 'yes' | 'no' | 'depends';

export interface VoucherType {
  /** '01', '31'… Su nombre está en i18n: `fiscal.voucher.<code>`. */
  code: string;
  series: 'B' | 'E';
  /** El equivalente en la otra serie: 01 ↔ 31. null si no tiene. */
  twin: string | null;
  /** Quién lo emite: quien vende o, en compras a informales, gastos menores y pagos al exterior, quien paga. */
  issuer: 'seller' | 'buyer';
  /** ¿Sustenta el ITBIS que adelantó quien compra? */
  credit: VoucherSupport;
  /** ¿Sustenta el costo o el gasto? */
  expense: VoucherSupport;
  /** Nota de débito o de crédito: cambia otro comprobante. */
  modifies: boolean;
}

type Row = [b: string, e: string | null, issuer: VoucherType['issuer'], credit: VoucherSupport, expense: VoucherSupport, modifies?: true];
const ROWS: Row[] = [
  ['01', '31', 'seller', 'yes', 'yes'], // crédito fiscal
  ['02', '32', 'seller', 'no', 'no'], // consumo
  ['03', '33', 'seller', 'depends', 'depends', true], // nota de débito: ajusta a otro
  ['04', '34', 'seller', 'depends', 'depends', true], // nota de crédito: ajusta a otro
  ['11', '41', 'buyer', 'depends', 'yes'], // compras a quien no está registrado; se retiene todo el ITBIS
  ['12', null, 'seller', 'no', 'no'], // registro único de ingresos: resumen del día, no se entrega
  ['13', '43', 'buyer', 'no', 'yes'], // gastos menores del personal
  ['14', '44', 'seller', 'no', 'yes'], // regímenes especiales: la venta va sin ITBIS
  ['15', '45', 'seller', 'depends', 'depends'], // gubernamental: lo recibe el Estado
  ['16', '46', 'seller', 'no', 'depends'], // exportaciones
  ['17', '47', 'buyer', 'no', 'yes'], // pagos al exterior: sin ITBIS
];

export const VOUCHER_TYPES: ReadonlyMap<string, VoucherType> = new Map(
  ROWS.flatMap(([b, e, issuer, credit, expense, modifies = false]) => {
    const common = { issuer, credit, expense, modifies };
    const list: Array<[string, VoucherType]> = [[b, { code: b, series: 'B', twin: e, ...common }]];
    if (e !== null) list.push([e, { code: e, series: 'E', twin: b, ...common }]);
    return list;
  }),
);

const SEQUENCE_DIGITS = { B: 8, E: 10 } as const;

export interface Voucher {
  /** Como se guarda y se imprime: sin espacios ni guiones, en mayúsculas. */
  value: string;
  type: VoucherType;
  sequence: number;
}
/** old: series de 19 posiciones, anteriores a mayo de 2018. */
export type VoucherProblem = 'empty' | 'series' | 'type' | 'characters' | 'length' | 'sequence' | 'old';
export interface VoucherError {
  reason: VoucherProblem;
  /** Lo que probablemente quiso escribir. Se propone; nunca se cambia sin decirlo. */
  suggestion: string | null;
}

/**
 * Lee lo que la gente escribe: «b01 00000123», «NCF: B0100000123», «E31-0000000045». Con un separador detrás del
 * tipo («B01-123») el número está completo y se rellenan los ceros. Sin él, un dígito de menos es un error: no se
 * sabe cuál falta.
 */
export function parseVoucher(text: string): Result<Voucher, VoucherError> {
  const fail = (reason: VoucherProblem, suggestion: string | null = null) => err<VoucherError>({ reason, suggestion });
  const raw = text
    .normalize('NFKC')
    .toUpperCase()
    .trim()
    .replace(/^(?:E-?\s?)?(?:NCF|CF)\s*(?:N[.º°O]*)?\s*[:#]?\s*/, '')
    .replace(/^0+(?=[BE])/, ''); // las impresoras fiscales rellenan con ceros por delante
  if (raw === '') return fail('empty');
  if (/^[AP]\d{18}$/.test(raw.replace(/[\s.\-_]/g, ''))) return fail('old');
  const series = raw[0];
  if (series !== 'B' && series !== 'E') return fail('series');
  // Una O por un cero es la errata más común: se propone corregida.
  const read = (s: string): Result<Voucher, VoucherError> => {
    const m = /^[BE][\s.\-_]*(\d)[\s.\-_]*(\d)([\s.\-_]*)([\d\s.\-_]*)$/.exec(s);
    if (!m) return fail('characters');
    const type = VOUCHER_TYPES.get(`${m[1]!}${m[2]!}`);
    if (type === undefined || type.series !== series) return fail('type');
    const digits = m[4]!.replace(/\D/g, '');
    const size = SEQUENCE_DIGITS[series];
    const complete = `${series}${type.code}${digits.padStart(size, '0')}`;
    if (digits.length > size) return fail('length');
    if (digits.length === 0) return fail('length');
    if (Number(digits) === 0) return fail('sequence');
    if (digits.length < size && m[3] === '') return fail('length', complete);
    return ok({ value: complete, type, sequence: Number(digits) });
  };
  const direct = read(raw);
  if (direct.ok || direct.error.reason !== 'characters') return direct;
  const fixed = read(`${series}${raw.slice(1).replace(/O/g, '0').replace(/[IL]/g, '1')}`);
  return fail('characters', fixed.ok ? fixed.value.value : fixed.error.suggestion);
}

/** Nota de crédito, en papel o electrónica: resta de lo que corrige. Pide el número ya normalizado. */
export const isCreditNote = (number: string | null): boolean => number !== null && /^(?:B04|E34)\d/.test(number);

/** ¿Está intentando ser un NCF? Para no reclamarle la forma a un «Recibo 45» o a una factura del exterior. */
export function looksLikeVoucher(text: string): boolean {
  const s = text.normalize('NFKC').toUpperCase().trim();
  if (/^(?:E-?\s?)?(?:NCF|CF)\b/.test(s)) return true;
  const compact = s.replace(/[\s.\-_]/g, '');
  return /^[BE][\dOIL]{6,14}$/.test(compact) && VOUCHER_TYPES.has(compact.slice(1, 3).replace(/O/g, '0').replace(/[IL]/g, '1'));
}

/**
 * Para comparar dos comprobantes: el mismo texto con la forma que se guarda. Lo que no es un NCF se compara sin
 * mayúsculas ni separadores. '' si no hay nada.
 */
export function voucherKey(text: string): string {
  const parsed = parseVoucher(text);
  return parsed.ok ? parsed.value.value : text.normalize('NFKC').toUpperCase().replace(/[\s.\-_#:]/g, '');
}
