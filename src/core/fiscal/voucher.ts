// Números de comprobante fiscal: NCF (serie B, 11 posiciones) y e-NCF (serie E, 13). Forma, tipo y para qué sirve.
// Cuadra no los emite ni los consulta: la persona pega el que recibió o el que le dio su sistema autorizado.
//
// Fuente de los tipos y su uso: guía informativa de NCF e informe técnico de e-CF de la DGII. Lo que esos
// documentos no afirman queda en 'depends': no se adivina.
import { err, ok, type Result } from '../result';

/** yes: sustenta crédito de ITBIS y gasto. no: no lo sustenta. depends: hay que mirarlo con el contador. */
export type VoucherCredit = 'yes' | 'no' | 'depends';

export interface VoucherType {
  /** '01', '31'… Su nombre está en i18n: `fiscal.voucher.<code>`. */
  code: string;
  series: 'B' | 'E';
  /** El equivalente en la otra serie: 01 ↔ 31. null si no tiene. */
  twin: string | null;
  /** Quién lo emite: quien vende o, en compras a informales, gastos menores y pagos al exterior, quien paga. */
  issuer: 'seller' | 'buyer';
  /** Para quien compra. */
  credit: VoucherCredit;
  /** Nota de débito o de crédito: cambia otro comprobante. */
  modifies: boolean;
}

type Row = [b: string, e: string | null, issuer: VoucherType['issuer'], credit: VoucherCredit, modifies?: true];
const ROWS: Row[] = [
  ['01', '31', 'seller', 'yes'], // crédito fiscal
  ['02', '32', 'seller', 'no'], // consumo
  ['03', '33', 'seller', 'depends', true], // nota de débito
  ['04', '34', 'seller', 'depends', true], // nota de crédito
  ['11', '41', 'buyer', 'depends'], // compras a quien no tiene comprobantes
  ['12', null, 'seller', 'no'], // registro único de ingresos: resumen de ventas a consumidores
  ['13', '43', 'buyer', 'depends'], // gastos menores
  ['14', '44', 'seller', 'no'], // regímenes especiales: la venta va sin ITBIS
  ['15', '45', 'seller', 'depends'], // gubernamental
  ['16', '46', 'seller', 'depends'], // exportaciones
  ['17', '47', 'buyer', 'depends'], // pagos al exterior
];

export const VOUCHER_TYPES: ReadonlyMap<string, VoucherType> = new Map(
  ROWS.flatMap(([b, e, issuer, credit, modifies = false]) => {
    const common = { issuer, credit, modifies };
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
export type VoucherProblem = 'empty' | 'series' | 'type' | 'characters' | 'length' | 'sequence';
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
    .replace(/^(?:E-?\s?)?(?:NCF|CF)\s*(?:N[.º°O]*)?\s*[:#]?\s*/, '');
  if (raw === '') return fail('empty');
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
