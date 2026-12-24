// Celdas de una tabla (CSV o Excel) → cabeceras, fechas, montos y qué es cada columna. Puro y sin dependencias: lo
// usan la importación de movimientos (services/importCsv) y los estados de cuenta (statements/).
//
// Dinero: siempre Money (enteros en unidad menor). Los números de Excel llegan como double: se pasan a texto decimal
// con 15 cifras significativas (la precisión de Excel) y de ahí a unidad menor sin aritmética flotante.
import { isIsoDate } from '../dates';
import { Money, type MoneyParseError } from '../money';
import { err, ok, type Result } from '../result';
import { normalizeSearch } from '../text';
import type { Currency, Direction, Field, Id, IsoDate, Minor } from '../types';

// ── Tipos ────────────────────────────────────────────────────────────────────────────

/** Una celda tal como la dan papaparse (string) o read-excel-file (string | number | boolean | Date | null). */
export type Cell = string | number | boolean | Date | null | undefined;

export type TextEncoding = 'utf-8' | 'latin1' | 'utf-16';

export interface RawTable {
  headers: string[];
  rows: Cell[][];
  /** Solo CSV: delimitador detectado o pedido. */
  delimiter?: string;
  /** Solo CSV leído desde bytes (decodeCsvBytes). */
  encoding?: TextEncoding;
  source?: 'csv' | 'xlsx';
  /** Fila del archivo donde estaban las cabeceras (0 = primera), tras saltar el preámbulo. null: no traía. */
  headerRowIndex?: number | null;
}

export type DateFormat = 'auto' | 'dd/MM/yyyy' | 'MM/dd/yyyy' | 'yyyy-MM-dd' | 'dd-MM-yyyy' | 'd/M/yy' | 'excel_serial';
export type ResolvedDateFormat = Exclude<DateFormat, 'auto'>;

export type ColumnKind =
  | 'date'
  | 'amount'
  | 'amount_in'
  | 'amount_out'
  | 'type'
  | 'description'
  | 'notes'
  | 'account'
  | 'counterpart'
  | 'status'
  | 'currency'
  | 'field'
  | 'balance'
  | 'unknown';

export interface ColumnGuess {
  column: number;
  header: string;
  kind: ColumnKind;
  fieldId?: Id;
  /** 'header': por el nombre de la columna; 'content': por lo que contiene. */
  confidence: 'header' | 'content' | 'none';
}

// ── Lectura de archivos ──────────────────────────────────────────────────────────────

export const isBlank = (c: Cell): boolean => c === null || c === undefined || (typeof c === 'string' && c.trim() === '');

/** En cualquier orden de día y mes: cuál es se decide después, con toda la columna. */
const anyDate = (c: Cell): boolean => parseDateCell(c, 'auto') !== null || parseDateCell(c, 'MM/dd/yyyy') !== null;

/** Una fecha escrita como fecha: «15/06/2026» sí; «2026» o un número suelto, no. */
export const isWrittenDate = (c: Cell): boolean => c instanceof Date || (typeof c === 'string' && !/^\s*\d+\s*$/.test(c) && anyDate(c));

/**
 * Fila de cabeceras: la que más palabras conocidas tiene y, si ninguna, la primera con suficientes celdas de texto. Salta
 * títulos y datos del banco. null: el archivo empieza directamente con datos.
 */
export function findHeaderRow(rows: readonly (readonly Cell[])[]): number | null {
  const scan = rows.slice(0, 30);
  const known = scan.map((r) => (r.some(isWrittenDate) ? 0 : new Set(r.filter((c) => typeof c === 'string').map((c) => headerKind(normHeader(c as string))).filter((k) => k !== 'unknown')).size));
  const most = Math.max(0, ...known);
  if (most >= 2) return known.indexOf(most);
  const filled = scan.map((r) => r.filter((c) => !isBlank(c)).length);
  const max = Math.max(0, ...filled);
  if (max === 0) return 0;
  const need = Math.max(Math.min(2, max), Math.ceil(max * 0.6));
  for (let i = 0; i < scan.length; i++) {
    const row = scan[i] as readonly Cell[];
    if ((filled[i] ?? 0) < need) continue;
    if (row.some(isWrittenDate)) return null;
    const texts = row.filter((c) => typeof c === 'string' && c.trim() !== '' && !looksNumeric(c));
    if (texts.length >= Math.ceil((filled[i] ?? 0) / 2)) return i;
  }
  return 0;
}

function looksNumeric(s: string): boolean {
  return /^[\s(+\-−]*[\d.,\s]+\)?\s*-?$/.test(s) && /\d/.test(s);
}

/** Construye la tabla a partir de filas: cabeceras, filas de datos del mismo ancho y sin filas vacías. */
export function tableFromRows(
  rows: readonly (readonly Cell[])[],
  opts: { headerRow?: number | null; source?: 'csv' | 'xlsx' } = {},
): RawTable {
  const headerRowIndex = opts.headerRow === undefined ? findHeaderRow(rows) : opts.headerRow;
  const top = headerRowIndex === null ? [] : (rows[headerRowIndex] ?? []);
  // En Excel, «Monto» combinado sobre «Débito» y «Crédito»: los nombres de abajo son los que dicen el lado.
  const under = headerRowIndex === null ? [] : (rows[headerRowIndex + 1] ?? []);
  const sides = under.filter((c) => !isBlank(c));
  const two = sides.length >= 2 && sides.every((c) => typeof c === 'string' && /^amount_(in|out)$/.test(headerKind(normHeader(c))));
  const headerCells = two ? Array.from({ length: Math.max(top.length, under.length) }, (_, i) => (isBlank(under[i]) ? top[i] : under[i])) : top;
  const body = headerRowIndex === null ? rows : rows.slice(headerRowIndex + (two ? 2 : 1));
  // Bucle y no Math.max(...body): esparcir 120 000+ filas en argumentos desborda la pila.
  let width = headerCells.length;
  for (const r of body) if (r.length > width) width = r.length;
  const headers = Array.from({ length: width }, (_, i) => cellToText(headerCells[i]).trim());
  const source = opts.source ?? 'xlsx';
  const pad: Cell = source === 'csv' ? '' : null;
  const data = body
    .filter((r) => r.some((c) => !isBlank(c)))
    .map((r) => Array.from({ length: width }, (_, i) => (i < r.length ? r[i] : pad)));
  return { headers, rows: data, source, headerRowIndex };
}

/**
 * Bytes de un .csv → texto: UTF-8 (con o sin BOM) si es válido, UTF-16 si trae su marca (el «Texto Unicode» de Excel) y,
 * si no, windows-1252 (latin1 de Excel).
 */
export function decodeCsvBytes(bytes: Uint8Array): { text: string; encoding: TextEncoding } {
  const [a, b] = bytes;
  if (a === 0xff && b === 0xfe) return { text: new TextDecoder('utf-16le').decode(bytes), encoding: 'utf-16' };
  if (a === 0xfe && b === 0xff) return { text: new TextDecoder('utf-16be').decode(bytes), encoding: 'utf-16' };
  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(bytes).replace(/^\uFEFF/, ''), encoding: 'utf-8' };
  } catch {
    return { text: new TextDecoder('windows-1252').decode(bytes), encoding: 'latin1' };
  }
}

export function cellToText(c: Cell): string {
  if (c === null || c === undefined) return '';
  if (c instanceof Date) return isoFromJsDate(c) ?? '';
  if (typeof c === 'boolean') return c ? 'true' : 'false';
  return String(c);
}

// ── Fechas ───────────────────────────────────────────────────────────────────────────

const MONTHS: Record<string, number> = {
  ene: 1, enero: 1, jan: 1, january: 1,
  feb: 2, febrero: 2, february: 2,
  mar: 3, marzo: 3, march: 3,
  abr: 4, abril: 4, apr: 4, april: 4,
  may: 5, mayo: 5,
  jun: 6, junio: 6, june: 6,
  jul: 7, julio: 7, july: 7,
  ago: 8, agosto: 8, aug: 8, august: 8,
  sep: 9, sept: 9, set: 9, septiembre: 9, setiembre: 9, september: 9,
  oct: 10, octubre: 10, october: 10,
  nov: 11, noviembre: 11, november: 11,
  dic: 12, diciembre: 12, dec: 12, december: 12,
};

function isoFromParts(y: number, m: number, d: number): IsoDate | null {
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2999) return null;
  const iso = `${String(y)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(iso) ? iso : null;
}

/** Las celdas Date solo vienen de Excel: read-excel-file pone en UTC la fecha y la hora que muestra la hoja. */
function isoFromJsDate(d: Date): IsoDate | null {
  if (Number.isNaN(d.getTime())) return null;
  return isoFromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

/** Serial de Excel (días desde 1899-12-30; la parte decimal es la hora y se ignora). */
function isoFromSerial(n: number): IsoDate | null {
  if (!Number.isFinite(n) || n < 1 || n >= 2958466) return null;
  const d = new Date(Date.UTC(1899, 11, 30) + Math.floor(n) * 86_400_000);
  return isoFromParts(d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate());
}

function expandYear(y: string, todayYear: number): number {
  if (y.length === 4) return Number(y);
  if (y.length !== 2) return Number.NaN;
  const n = Number(y);
  return n <= (todayYear % 100) + 20 ? 2000 + n : 1900 + n;
}

const TIME_SUFFIX = /[t ]\d{1,2}:\d{2}(:\d{2}(\.\d+)?)?\s*(z|[+-]\d{2}:?\d{2})?(\s*[ap]\.?\s*m\.?)?$/;

function parseDateText(input: string, format: DateFormat, todayYear: number): IsoDate | null {
  let s = normalizeSearch(input);
  if (s === '') return null;
  s = s.replace(TIME_SUFFIX, '').trim();
  if (/^\d+$/.test(s)) {
    if (s.length === 8) return isoFromParts(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8)));
    if ((format === 'excel_serial' || format === 'auto') && s.length <= 6) return isoFromSerial(Number(s));
    return null;
  }
  const tokens = s
    .replace(/\bdel?\b/g, ' ')
    .split(/[\s/\-.,]+/)
    .filter((t) => t !== '');
  if (tokens.length !== 3) return null;
  const monthAt = tokens.findIndex((t) => /^[a-z]+$/.test(t));
  if (monthAt >= 0) {
    const name = tokens[monthAt] as string;
    const month = MONTHS[name] ?? MONTHS[name.slice(0, 3)];
    if (month === undefined) return null;
    const rest = tokens.filter((_, i) => i !== monthAt);
    if (!rest.every((t) => /^\d+$/.test(t))) return null;
    const [a = '', b = ''] = rest;
    // "15 mar 2026", "mar 15 2026" o "2026 mar 15".
    if (a.length === 4) return isoFromParts(Number(a), month, Number(b));
    return isoFromParts(expandYear(b, todayYear), month, Number(a));
  }
  if (!tokens.every((t) => /^\d+$/.test(t))) return null;
  const [a = '', b = '', c = ''] = tokens;
  if (a.length === 4) return isoFromParts(Number(a), Number(b), Number(c));
  if (a.length > 2 || b.length > 2) return null;
  if (format === 'MM/dd/yyyy') return isoFromParts(expandYear(c, todayYear), Number(a), Number(b));
  return isoFromParts(expandYear(c, todayYear), Number(b), Number(a));
}

/**
 * Celda → fecha 'YYYY-MM-DD' real (valida el calendario: "31/02" no existe) o null si es ilegible.
 * Acepta Date, serial de Excel (número o texto), aaaammdd, a-m-d (siempre), d/m/a o m/d/a según
 * `format`, años de dos cifras, meses en texto ("15-MAR-26", "15 de marzo de 2026") y hora al final.
 */
export function parseDateCell(cell: Cell, format: DateFormat, opts: { today?: IsoDate } = {}): IsoDate | null {
  const todayYear = opts.today !== undefined ? Number(opts.today.slice(0, 4)) : new Date().getFullYear();
  if (cell === null || cell === undefined || typeof cell === 'boolean') return null;
  if (cell instanceof Date) return isoFromJsDate(cell);
  if (typeof cell === 'number') {
    if (Number.isInteger(cell) && cell >= 19000101 && cell <= 29991231) {
      const s = String(cell);
      return isoFromParts(Number(s.slice(0, 4)), Number(s.slice(4, 6)), Number(s.slice(6, 8)));
    }
    return isoFromSerial(cell);
  }
  return parseDateText(cell, format, todayYear);
}

/** Formato de fecha más probable de una columna. Ambiguo (todo ≤ 12) → día primero, como en es-DO. */
export function detectDateFormat(cells: readonly Cell[]): ResolvedDateFormat {
  let iso = 0;
  let slash = 0;
  let dayFirst = 0;
  let monthFirst = 0;
  let twoDigit = 0;
  let serial = 0;
  for (const c of cells) {
    if (typeof c === 'number') {
      serial++;
      continue;
    }
    if (typeof c !== 'string') continue;
    const s = normalizeSearch(c).replace(TIME_SUFFIX, '').trim();
    if (/^\d{4}[-/.]\d{1,2}[-/.]\d{1,2}$/.test(s)) {
      iso++;
      continue;
    }
    if (/^\d{5}$/.test(s)) {
      serial++;
      continue;
    }
    const m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2}|\d{4})$/.exec(s);
    if (!m) continue;
    slash++;
    if (Number(m[1]) > 12) dayFirst++;
    if (Number(m[2]) > 12) monthFirst++;
    if ((m[3] ?? '').length === 2) twoDigit++;
  }
  if (monthFirst > 0 && dayFirst === 0) return 'MM/dd/yyyy';
  if (slash === 0 && iso > 0) return 'yyyy-MM-dd';
  if (slash === 0 && iso === 0 && serial > 0) return 'excel_serial';
  if (slash > 0 && twoDigit === slash) return 'd/M/yy';
  return 'dd/MM/yyyy';
}

// ── Montos ───────────────────────────────────────────────────────────────────────────

/**
 * ¿Los números de la columna usan coma decimal (1.234,56 → 'es-ES') o punto (1,234.56 → 'es-DO')? Con una moneda de tres
 * decimales, «1.250» es uno y cuarto, no mil doscientos cincuenta.
 */
export function detectNumberLocale(cells: readonly Cell[], minorDigits = 2): string {
  let comma = 0;
  let dot = 0;
  for (const c of cells) {
    if (typeof c !== 'string') continue;
    const s = c.replace(/[^\d.,]/g, '').replace(/[.,]+$/, ''); // «RD$ 1.500,00 CR.»
    if (!/\d/.test(s)) continue;
    const lastComma = s.lastIndexOf(',');
    const lastDot = s.lastIndexOf('.');
    if (lastComma >= 0 && lastDot >= 0) {
      if (lastComma > lastDot) comma += 2;
      else dot += 2;
    } else if (lastComma >= 0) {
      if (/,\d{1,2}$/.test(s) || (minorDigits === 3 && /^\d+,\d{3}$/.test(s))) comma += 2;
      else if (/,\d{3}$/.test(s)) dot += 1;
    } else if (lastDot >= 0) {
      if (/\.\d{1,2}$/.test(s) || (minorDigits === 3 && /^\d+\.\d{3}$/.test(s))) dot += 2;
      else if (/\.\d{3}$/.test(s)) comma += 1;
    }
  }
  return comma > dot ? 'es-ES' : 'es-DO';
}

/** double de Excel → texto decimal con la precisión de Excel (15 cifras): 0.30000000000000004 → "0.3". */
function numberToDecimal(n: number): string | null {
  if (!Number.isFinite(n)) return null;
  const text = String(Number(n.toPrecision(15)));
  return /e/i.test(text) ? null : text;
}

/** Sufijos de banco: «CR» entra; «DB», «DR» y «DEB» salen. */
const BANK_SUFFIX = /\s*(?<![a-z])(cr|db|dr|deb)\.?$/i;

/** La marca con la que el archivo dice el lado de un monto («+», «CR», «DB»), o null. */
export function amountMark(cell: Cell): Direction | null {
  if (typeof cell !== 'string') return null;
  const suffix = BANK_SUFFIX.exec(cell.trim());
  if (suffix) return suffix[1]!.toLowerCase() === 'cr' ? 'in' : 'out';
  return /^[^\d]*\+/.test(cell) ? 'in' : null;
}

/**
 * Celda → monto con signo en unidad menor. Texto con Money.parse del locale (símbolo, grupos, paréntesis y
 * "-" final = negativo); sufijos de banco "CR" (positivo) y "DB"/"DR" (negativo). Números de Excel vía
 * texto decimal, sin aritmética flotante.
 */
export function parseAmountCell(cell: Cell, locale: string, currency: Currency): Result<Minor, MoneyParseError> {
  if (cell === null || cell === undefined || typeof cell === 'boolean' || cell instanceof Date) {
    return cell instanceof Date || typeof cell === 'boolean' ? err('not_a_number') : err('empty');
  }
  if (typeof cell === 'number') {
    const text = numberToDecimal(cell);
    if (text === null) return err(Math.abs(cell) >= 1 ? 'too_large' : 'too_many_decimals');
    return Money.fromDecimalString(text, currency.minorDigits);
  }
  let s = cell.trim();
  if (s === '') return err('empty');
  let forceNegative = false;
  const suffix = BANK_SUFFIX.exec(s);
  if (suffix) {
    forceNegative = (suffix[1] ?? '').toLowerCase() !== 'cr';
    s = s.slice(0, suffix.index).trim();
  }
  // «RD 1,500» en un libro en pesos: la moneda escrita al lado no es parte de la cifra.
  if (currencyIn(s) === currency.code) s = s.replace(ANY_CURRENCY, '');
  const r = Money.parse(s, { locale, currency, allowNegative: true });
  if (!r.ok) return r;
  return ok(forceNegative && r.value > 0 ? -r.value : r.value);
}

// ── Moneda ───────────────────────────────────────────────────────────────────────────

const CURRENCY_MARKS: ReadonlyArray<readonly [RegExp, string]> = [
  [/us\$|(?<![a-z])(?:usd|us dollars?|d[oó]lar(?:es)? estadounidenses?)(?![a-z])/i, 'USD'],
  [/rd\$|(?<![a-z])dop(?![a-z])|(?<![a-z0-9])rd(?![a-z0-9])/i, 'DOP'],
  [/€|(?<![a-z])eur(?![a-z])/i, 'EUR'],
  [/£|(?<![a-z])gbp(?![a-z])/i, 'GBP'],
];

const ANY_CURRENCY = new RegExp(CURRENCY_MARKS.map(([re]) => re.source).join('|'), 'gi');

/** La moneda que nombra un texto («US$ 40», «Monto (USD)»), o null. */
export const currencyIn = (text: string): string | null => CURRENCY_MARKS.find(([re]) => re.test(text))?.[1] ?? null;

/** ¿Lo que dice una columna «Moneda» es la del libro? Vacío vale: no dice otra cosa. */
export function isCurrency(text: string, currency: Currency): boolean {
  const s = normalizeSearch(text).replace(/\./g, '');
  if (s === '') return true;
  const named = currencyIn(s);
  if (named !== null) return named === currency.code;
  if (s === '$') return !['EUR', 'GBP'].includes(currency.code);
  const name = normalizeSearch(new Intl.DisplayNames(['es'], { type: 'currency' }).of(currency.code) ?? '');
  const first = name.split(' ')[0]!;
  const own = [currency.code, currency.symbol ?? '', first, `${first}s`, `${first}es`, name, name.replace(/\S+/g, '$&s'), 'mn', 'm/n', 'moneda nacional'];
  return own.some((x) => normalizeSearch(x) === s);
}

// ── Detección de columnas ────────────────────────────────────────────────────────────

export const normHeader = (h: string): string => normalizeSearch(h).replace(/[^a-z0-9]+/g, ' ').trim();

export const DATE_WORDS = ['fecha', 'date', 'dia', 'f operacion', 'f valor'];
export const AMOUNT_WORDS = ['monto', 'importe', 'valor', 'amount', 'total'];
export const IN_WORDS = ['credito', 'creditos', 'abono', 'abonos', 'deposito', 'depositos', 'entrada', 'entradas', 'ingreso', 'ingresos', 'cobro', 'cobros', 'venta', 'ventas', 'entro', 'entra', 'recibido', 'debe', 'deposit', 'deposits', 'credit', 'credits', 'money in', 'paid in'];
export const OUT_WORDS = ['debito', 'debitos', 'cargo', 'cargos', 'retiro', 'retiros', 'salida', 'salidas', 'egreso', 'egresos', 'gasto', 'gastos', 'pago', 'pagos', 'compra', 'compras', 'consumo', 'consumos', 'salio', 'sale', 'gastado', 'haber', 'withdrawal', 'withdrawals', 'debit', 'debits', 'money out', 'paid out'];
export const TYPE_WORDS = ['tipo', 'naturaleza', 'movimiento', 'd c', 'dc', 'db cr', 'type'];
export const DESC_WORDS = ['descripcion', 'concepto', 'detalle', 'glosa', 'description', 'motivo', 'transaccion', 'beneficiario', 'nombre'];
export const NOTES_WORDS = ['notas', 'nota', 'observaciones', 'observacion', 'comentario', 'comentarios', 'memo', 'notes'];
const ACCOUNT_WORDS = ['cuenta', 'account'];
const COUNTERPART_WORDS = ['contrapartida', 'cuenta destino', 'cuenta de destino', 'otra cuenta'];
const STATUS_WORDS = ['estado', 'estatus', 'status'];
const CURRENCY_WORDS = ['moneda', 'divisa', 'currency', 'tipo de moneda'];
/** Cómo suele llamarse la columna de un campo según su papel, además de su propio nombre. */
const ROLE_WORDS: ReadonlyArray<readonly [Exclude<Field['role'], null>, readonly string[]]> = [
  ['category', ['categoria', 'categorias', 'rubro', 'clasificacion', 'partida', 'category']],
  ['contact', ['cliente', 'proveedor', 'suplidor', 'contacto', 'persona', 'a quien', 'de quien']],
  ['payment_method', ['metodo de pago', 'forma de pago', 'metodo', 'medio de pago', 'pago con']],
  ['reference', ['referencia', 'comprobante', 'ncf', 'factura', 'no factura', 'recibo']],
];
export const BALANCE_WORDS = ['saldo', 'balance'];
export const IN_TYPE_VALUES = new Set(['entrada', 'entradas', 'ingreso', 'ingresos', 'credito', 'c', 'cr', 'abono', 'deposito', 'venta', 'ventas', 'cobro', 'cobros', 'entro', 'entra', 'in', 'income', 'credit', '+']);
export const OUT_TYPE_VALUES = new Set(['salida', 'salidas', 'gasto', 'gastos', 'egreso', 'egresos', 'debito', 'debit', 'd', 'db', 'dr', 'cargo', 'retiro', 'compra', 'compras', 'consumo', 'consumos', 'pago', 'pagos', 'salio', 'sale', 'out', 'expense', '-']);
export const TRANSFER_TYPE_VALUES = new Set(['transferencia', 'transferencias', 'traspaso', 'traspasos', 'transfer']);

export const headerIs = (h: string, words: readonly string[]) => words.some((w) => h === w || h.startsWith(`${w} `));

export const PROBE_CURRENCY: Currency = { code: 'XXX', minorDigits: 3 };

export function columnCells(raw: RawTable, column: number): Cell[] {
  return raw.rows.map((r) => r[column]).filter((c) => !isBlank(c));
}

/** Los de dos palabras van antes: «Cuenta destino» no es la cuenta y «Forma de pago» no es un pago. */
const HEADERS: ReadonlyArray<readonly [ColumnKind, readonly string[]]> = [
  ['counterpart', COUNTERPART_WORDS],
  ['balance', BALANCE_WORDS],
  ['currency', CURRENCY_WORDS],
  ['date', DATE_WORDS],
  ['amount_in', IN_WORDS],
  ['amount_out', OUT_WORDS],
  ['amount', AMOUNT_WORDS],
  ['type', TYPE_WORDS],
  ['description', DESC_WORDS],
  ['notes', NOTES_WORDS],
  ['status', STATUS_WORDS],
  ['account', ACCOUNT_WORDS],
];
const roleOf = (h: string) => ROLE_WORDS.find(([, words]) => headerIs(h, words))?.[0];

/** «Monto Débito» y «Importe crédito» son de un lado, aunque empiecen como un monto. */
function sideOfAmount(h: string): ColumnKind | undefined {
  if (!headerIs(h, AMOUNT_WORDS)) return undefined;
  const words = h.split(' ').slice(1);
  const into = words.some((w) => IN_WORDS.includes(w));
  const out = words.some((w) => OUT_WORDS.includes(w));
  return into === out ? undefined : into ? 'amount_in' : 'amount_out';
}

/** «CR/DB», «DR/CR», «Débito/Crédito»: con letras debajo no es una columna de montos, dice el lado de cada fila. */
const SIDE_PAIR_RE = /^(?:dc|(?:c|cr|credit|credito) (?:d|db|dr|debit|debito)|(?:d|db|dr|debit|debito) (?:c|cr|credit|credito))$/;

/** Qué dice el nombre de una columna, ya pasado por `normHeader`. */
export const headerKind = (h: string): ColumnKind =>
  h === '' ? 'unknown' : roleOf(h) !== undefined ? 'field' : /(^| )currency$/.test(h) ? 'currency' : (sideOfAmount(h) ?? HEADERS.find(([, words]) => headerIs(h, words))?.[0] ?? 'unknown');

/** Columnas probables por cabecera, si lo que contienen no la desmiente, y las demás por su contenido. */
export function detectColumns(raw: RawTable, fields: readonly Field[] = []): ColumnGuess[] {
  const ratio = (cells: readonly Cell[], pred: (c: Cell) => boolean) => cells.filter(pred).length / cells.length;
  const isDateCell = (c: Cell) => anyDate(c) && !(typeof c === 'number' && c < 20000);
  // Un monto que se pasa de grande sigue siendo un monto: la fila lo dirá.
  const isAmountCell = (c: Cell, locale: string) => {
    // «US$ 40» también es un monto: que sea de otra moneda lo dirá la fila.
    const r = parseAmountCell(typeof c === 'string' ? c.replace(ANY_CURRENCY, '') : c, locale, PROBE_CURRENCY);
    return r.ok || r.error === 'too_large';
  };
  const guesses: ColumnGuess[] = raw.headers.map((header, column) => {
    const h = normHeader(header);
    const field = fields.find((f) => h !== '' && f.active && (normHeader(f.label) === h || normHeader(f.key) === h));
    if (field) return { column, header, kind: 'field', fieldId: field.id, confidence: 'header' };
    const role = roleOf(h);
    if (role !== undefined) {
      const byRole = fields.find((f) => f.active && f.role === role && f.type === (role === 'reference' ? 'text' : 'list'));
      return byRole === undefined ? { column, header, kind: 'unknown', confidence: 'none' } : { column, header, kind: 'field', fieldId: byRole.id, confidence: 'header' };
    }
    let kind = headerKind(h);
    if (SIDE_PAIR_RE.test(h) && !columnCells(raw, column).some((c) => /\d/.test(cellToText(c)))) kind = 'type';
    // «Gasto» puede ser el monto o el nombre del gasto, y «Moneda Nacional» el monto o la moneda: lo dice lo que hay debajo.
    const cells = kind === 'amount' || kind === 'amount_in' || kind === 'amount_out' || kind === 'date' || kind === 'currency' ? columnCells(raw, column).slice(0, 500) : [];
    const fits = kind === 'date' ? isDateCell : kind === 'currency' ? (c: Cell) => !/\d/.test(cellToText(c)) : (c: Cell) => isAmountCell(c, detectNumberLocale([c]));
    if (cells.length > 0 && ratio(cells, fits) < 0.5) kind = 'unknown';
    return { column, header, kind, confidence: kind === 'unknown' ? 'none' : 'header' };
  });
  // Con «Bruto» y «Neto», lo que se movió es el neto: tomar el bruto pierde la comisión.
  const [gross, net] = [/(^| )(bruto|gross)$/, /(^| )(neto|net)$/].map((re) => guesses.find((g) => g.kind !== 'balance' && re.test(normHeader(g.header))));
  if (gross !== undefined && net !== undefined) {
    if (net.kind === 'unknown') Object.assign(net, { kind: 'amount', confidence: 'header' });
    Object.assign(gross, { kind: 'unknown', confidence: 'none' });
  }
  const has = (k: ColumnKind) => guesses.some((g) => g.kind === k);
  const numeric: ColumnGuess[] = [];
  for (const g of guesses) {
    if (g.kind !== 'unknown') continue;
    const cells = columnCells(raw, g.column);
    if (cells.length === 0) continue;
    const locale = detectNumberLocale(cells);
    if (!has('date') && ratio(cells, isDateCell) >= 0.8) {
      Object.assign(g, { kind: 'date', confidence: 'content' });
    } else if (roleOf(normHeader(g.header)) === undefined && ratio(cells, (c) => isAmountCell(c, locale)) >= 0.8) {
      numeric.push(g);
    } else if (!has('description') && roleOf(normHeader(g.header)) === undefined && ratio(cells, (c) => typeof c === 'string' && /\p{L}/u.test(c)) >= 0.8) {
      Object.assign(g, { kind: 'description', confidence: 'content' });
    }
  }
  // Con cabecera y varias columnas de números sin nombre conocido («ID», «Enviado»), cuál es el monto se pregunta.
  const [amount] = numeric;
  if (amount !== undefined && (numeric.length === 1 || raw.headerRowIndex === null) && !has('amount') && !has('amount_in') && !has('amount_out')) {
    Object.assign(amount, { kind: 'amount', confidence: 'content' });
  }
  return guesses;
}
