// Montos en texto libre. Regla de oro: ante la duda no se elige. Cada número sale con lo que parece ser (monto,
// balance, tarjeta, comprobante, cantidad…) y solo se toma solo si queda uno claro; los demás se ofrecen.
import { MAX_MINOR } from '../money';
import type { Currency, Minor } from '../types';
import { overlaps, touchesAny } from './text';
import type { AmountOption, Confidence, QuickDoubt, Span } from './types';
import { NUMBER_WORDS, readWords } from './words';

/**
 * Qué parece un número que no es (o quizá no es) el monto. Blandas (`fee`, `count`): solo descartan si hay otro
 * candidato mejor.
 */
export type AmountFlag = 'balance' | 'card' | 'reference' | 'unit' | 'vague' | 'foreign' | 'fee' | 'count';

export interface AmountHit extends Span {
  minor: Minor;
  /** Lleva moneda («RD$», «pesos»). */
  marked: boolean;
  /** Tiene forma de dinero: moneda, decimales, miles o «mil». */
  strong: boolean;
  /** Lo precede «total» o «monto». */
  labelled: boolean;
  sign: -1 | 0 | 1;
  flag: AmountFlag | null;
}

// ── Lectura exacta de un número escrito ────────────────────────────────────────────────

interface Decimal {
  int: string;
  frac: string;
  grouped: boolean;
}

/** «1,500», «1.500,50», «1,250.00», «1.5». `null` si los separadores no forman un número. */
export function readDecimal(token: string, minorDigits: number): Decimal | null {
  const t = token.replace(/'/g, ',');
  if (/^\d+$/.test(t)) return { int: t, frac: '', grouped: false };
  const last = Math.max(t.lastIndexOf('.'), t.lastIndexOf(','));
  const sep = t[last]!;
  const other = sep === '.' ? ',' : '.';
  const int = t.slice(0, last);
  const frac = t.slice(last + 1);
  if (int.includes(other)) {
    // Los dos separadores: el último es el decimal y el otro agrupa de tres en tres.
    if (int.includes(sep) || !/^\d{1,2}$/.test(frac)) return null;
    const groups = int.split(other);
    return /^\d{1,3}$/.test(groups[0]!) && groups.slice(1).every((g) => g.length === 3) ? { int: groups.join(''), frac, grouped: true } : null;
  }
  if (int.includes(sep)) {
    const groups = t.split(sep);
    return /^\d{1,3}$/.test(groups[0]!) && groups.slice(1).every((g) => g.length === 3) ? { int: groups.join(''), frac: '', grouped: true } : null;
  }
  if (frac.length <= 2) return { int, frac, grouped: false };
  if (frac.length !== 3) return null;
  // Un separador y tres cifras: miles («1.500», «1,500»), salvo en monedas de tres decimales o si empieza por cero.
  if (/^0+$/.test(int) || (minorDigits === 3 && sep === '.')) return { int, frac, grouped: false };
  return int.length <= 3 && !int.startsWith('0') ? { int: int + frac, frac: '', grouped: true } : null;
}

/** Unidad menor exacta de `int.frac × times + plus`, o `null` si sobran decimales o se pasa del máximo. */
function toMinor(d: Pick<Decimal, 'int' | 'frac'>, times: bigint, plus: bigint, minorDigits: number): Minor | null {
  const scale = 10n ** BigInt(d.frac.length);
  const raw = BigInt(d.int + d.frac) * times * 10n ** BigInt(minorDigits);
  if (raw % scale !== 0n) return null;
  const value = raw / scale + plus * 10n ** BigInt(minorDigits);
  return value > BigInt(MAX_MINOR) ? null : Number(value);
}

// ── Monedas ───────────────────────────────────────────────────────────────────────────

const PESO = ['$', 'pesos', 'peso'];
const DOLLAR = ['$', 'dolares', 'dolar'];
const CURRENCIES: Record<string, string[]> = {
  DOP: ['rd$', 'dop', 'rd', ...PESO], MXN: ['mx$', 'mxn', ...PESO], COP: ['col$', 'cop', ...PESO], ARS: ['ar$', 'ars', ...PESO],
  CLP: ['clp', ...PESO], UYU: ['$u', 'uyu', ...PESO], CUP: ['cup', ...PESO], USD: ['us$', 'u$s', 'usd', ...DOLLAR], EUR: ['€', 'eur', 'euros', 'euro'],
  GBP: ['£', 'gbp'], PEN: ['s/.', 's/', 'pen', 'soles'], CRC: ['₡', 'crc', 'colones'], GTQ: ['gtq', 'quetzales'], HNL: ['hnl', 'lempiras'],
  NIO: ['c$', 'nio', 'cordobas'], PAB: ['b/.', 'pab', 'balboas'], BOB: ['bs.', 'bs', 'bob', 'bolivianos'], VES: ['bs.', 'bs', 'ves', 'bolivares'],
  PYG: ['₲', 'pyg', 'guaranies'], BRL: ['r$', 'brl', 'reales'],
};

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&');

interface CurrencyMarks {
  before: RegExp;
  after: RegExp;
  own: ReadonlySet<string>;
}

const marksCache = new Map<string, CurrencyMarks>();
function marksOf(currency: Currency): CurrencyMarks {
  const symbol = (currency.symbol ?? '').toLowerCase().trim();
  const key = `${currency.code}|${symbol}`;
  let hit = marksCache.get(key);
  if (hit === undefined) {
    const own = new Set([...(CURRENCIES[currency.code] ?? ['$']), currency.code.toLowerCase(), ...(symbol === '' ? [] : [symbol])]);
    const all = [...new Set([...own, ...Object.values(CURRENCIES).flat()])].sort((a, b) => b.length - a.length).map(escape).join('|');
    hit = { own, before: new RegExp(`(?<![a-z])(${all})[ :]?$`), after: new RegExp(`^ ?(?:de )?(${all})(?![a-z$])(?! ?\\d)`) };
    marksCache.set(key, hit);
  }
  return hit;
}

// ── Qué rodea al número ───────────────────────────────────────────────────────────────

const CARD_BEFORE = /(?:\*+|x{2,}|•+|·{2,}|\.{3,}|…|#{2,})[ -]?$|(?:terminad[ao]s?|terminacion|finalizad[ao]|que termina)(?: en| con)?[ :*]*$/;
const CARD_NOUN = /(?:^|[^a-z])(?:tarjeta|cuenta|cta|producto)\.?(?: de)?(?: credito| debito| ahorros?| corriente)?[ .:]*(?:no\.?|num\.?|numero|nro\.?|n[°º]|#)?[ :*]*$/;
const REFERENCE =
  /(?:^|[^a-z])(?:ref|referencia|comprobante|ncf|recibo|factura|fact|autorizacion|aut|auth|aprobacion|ticket|orden|pedido|cheque|ck|transaccion|confirmacion|codigo|pin|clave|cedula|rnc|nit|ruc|poliza|contrato|documento|doc|serie|placa|expediente|ext)\.?[ :]*(?:no\.?|num\.?|numero|nro\.?|n[°º]|#)?[ :]*(?:es )?[a-z]{0,4}-?$|(?:^|[^a-z])(?:no\.|no:|num\.?|numero|nro\.?|n[°º]) ?:? ?$|#$/;
/** «teléfono 400» es el recibo; con siete cifras o más, el número. */
const PHONE = /(?:^|[^a-z])(?:tel|telefono|cel|celular|whatsapp)\.?[ :]*(?:no\.?|num\.?|numero|nro\.?|n[°º]|#)?[ :]*(?:es )?$/;
const PLACE = /(?:^|[^a-z])(?:calle|local|km|casa|apto|apartamento|piso|mesa|habitacion|ruta|cuota|cuotas|semana|quincena|capitulo|version|lote|solar|parte|nivel|etapa) $/;
const BALANCE_BEFORE =
  /(?:balance|bal\.|disponible|disp\.?|limite|sobregiro|(?:nuevo|tu|su|mi) saldo|saldo(?= *(?:disponible|actual|final|nuevo|restante|en |de (?:tu|su|la) cuenta|:|es |a la fecha|rd\$|\$))|restante|te quedan?|quedan|queda|restan)(?:(?! con | en )[^\d\n;])*$/;
const BALANCE_AFTER = /^ ?(?:rd\$|\$|pesos)? ?(?:de )?(?:disponibles?|restantes?|de (?:balance|saldo|limite))(?![a-z])/;
const FEE = /(?:^|[^a-z])(?:comision|cargo por servicio|impuestos?|itbis|iva|propina|descuento|interes|intereses|recargo|mora|delivery|envio)(?: de| por|:|[ $])*(?:rd\$?)? ?$/;
const TOTAL = /(?:^|[^a-z])(?:total|monto|importe|valor)(?: total)?(?: a pagar| pagado| de(?:l| la)? (?:transaccion|consumo|operacion|compra|factura))?(?: de| es| por|:|=| )*(?:rd\$?|\$)? ?$/;
const VAGUE = /^ (?:y )?(?:pico|y algo|algo|y medi[oa]|medi[oa]|y tantos?|tantos)(?![a-z])/;
const UNIT_PRICE = /^ ?(?:rd\$|\$|pesos)? ?(?:c\/u|cada un[oa]|cada|por (?:unidad|libra|galon|hora|dia|persona|caja|funda)|la (?:unidad|libra|hora|caja|funda)|el (?:galon|kilo|metro))(?![a-z])/;
const MEASURE =
  /^ ?(?:lbs?|libras?|kgs?|kilos?|gr|gramos?|oz|onzas?|gls?|galon(?:es)?|lts?|litros?|ml|unidad(?:es)?|unds?|uds?|pzas?|piezas?|docenas?|pies?|metros?|mts?|m2|cms?|km|kms?|hrs?|horas?|min|minutos?|dias?|semanas?|mes(?:es)?|anos?|personas?|cuotas?|quintales?|qq|pares?|veces|vez|puntos?|gb|mb|megas?|x ?\d|a[.]? ?m\b|p[.]? ?m\b)(?![a-z])/;
const NOT_A_NOUN = /^(?:de|del|con|en|por|para|a|al|y|o|hoy|ayer|antier|el|la|los|las|desde|hacia|rd|pesos?|que|le|me|fue|fueron)$/;
const THANKS = /^ (?:gracias|disculpas|perdones|bendiciones|felicidades|abrazos|besos|veces)/;

interface Raw extends Span {
  minor: Minor | null;
  strong: boolean;
  bareInt: boolean;
  digits: number;
}

/** Todos los números que podrían ser dinero, con lo que parecen. `masks` son fechas, horas y teléfonos ya reconocidos. */
export function scanAmounts(folded: string, within: Span, currency: Currency, masks: readonly Span[]): AmountHit[] {
  const marks = marksOf(currency);
  const raws: Raw[] = [];
  const upTo = (at: number) => folded.slice(within.start, at);
  const rest = (at: number) => folded.slice(at, within.end);

  for (const m of rest(within.start).matchAll(/\d(?:[\d.,']*\d)?/g)) {
    const start = within.start + m.index;
    let end = start + m[0].length;
    if (touchesAny({ start, end }, masks) || raws.some((r) => overlaps(r, { start, end }))) continue;
    const before = upTo(start);
    if (/[\d][-/:.,]$|[/:]$/.test(before) && !marks.before.test(before)) continue; // 3/12, 809-555-…, 3:45
    if (/[a-z]$/.test(before) && !marks.before.test(before) && !/(?:^|[^a-z])x+$/.test(before)) continue; // B0100000123, A12
    if (/^(?:[-/:]\d| ?%| por ciento)/.test(rest(end))) continue;
    const decimal = readDecimal(m[0], currency.minorDigits);
    if (decimal === null) continue;
    let times = 1n;
    let plus = 0n;
    const mult = /^ ?(?:k(?![a-z0-9])|(mil|millon|millones)(?![a-z]))/.exec(rest(end));
    if (mult !== null) {
      end += mult[0].length;
      times = mult[1] === undefined || mult[1] === 'mil' ? 1_000n : 1_000_000n;
      // «2 mil 500», «2 mil quinientos», «1 millón 200 mil».
      const more = new RegExp(`^ (?:y |con )?(?:(\\d{3})(?![\\d.,]*\\d|[a-z%/-])( mil(?![a-z]))?|(${NUMBER_WORDS}))`).exec(rest(end));
      if (mult[1] !== undefined && more !== null) {
        const n = more[1] !== undefined ? Number(more[1]) * (more[2] === undefined ? 1 : 1_000) : readWords(more[3]!);
        if (n !== null && n >= 100 && BigInt(n) < times) {
          plus = BigInt(n);
          end += more[0].length;
        }
      }
    } else if (/^[a-z]/.test(rest(end)) && !marks.after.test(rest(end)) && !/^x ?\d/.test(rest(end))) continue; // 5lb, 1ro, 10am
    raws.push({
      start,
      end,
      minor: toMinor(decimal, times, plus, currency.minorDigits),
      strong: decimal.grouped || decimal.frac !== '' || times > 1n,
      bareInt: decimal.frac === '' && !decimal.grouped && times === 1n,
      digits: decimal.int.length,
    });
  }

  for (const m of rest(within.start).matchAll(new RegExp(`(?<![a-z0-9])${NUMBER_WORDS}`, 'g'))) {
    const start = within.start + m.index;
    const end = start + m[0].length;
    if (touchesAny({ start, end }, masks) || raws.some((r) => overlaps(r, { start, end }))) continue;
    if (/por $/.test(upTo(start)) && m[0].startsWith('ciento')) continue;
    if (/^ por ciento/.test(rest(end)) || THANKS.test(rest(end))) continue;
    const n = readWords(m[0]);
    // «dos refrescos», «una caja»: cantidades. Un número corto en palabras solo es monto si lleva moneda.
    if (n === null || (n < 100 && !marks.after.test(rest(end)))) continue;
    raws.push({ start, end, minor: toMinor({ int: String(n), frac: '' }, 1n, 0n, currency.minorDigits), strong: true, bareInt: false, digits: 0 });
  }
  raws.sort((a, b) => a.start - b.start);

  const hits: AmountHit[] = [];
  for (const [i, r] of raws.entries()) {
    let { start, end } = r;
    const pre = marks.before.exec(upTo(start));
    if (pre !== null) start -= pre[0].length;
    const post = marks.after.exec(rest(end));
    if (post !== null) end += post[0].length;
    let minor = r.minor;
    const cents = currency.minorDigits === 2 && r.bareInt ? new RegExp(`^ (?:con|y) (?:(\\d{1,2})|(${NUMBER_WORDS})) centavos?(?![a-z])`).exec(rest(end)) : null;
    if (cents !== null && minor !== null) {
      const c = cents[1] !== undefined ? Number(cents[1]) : (readWords(cents[2]!) ?? 100);
      if (c < 100) {
        minor += c;
        end += cents[0].length;
      }
    }
    const marked = pre !== null || post !== null;
    const foreign = [pre?.[1], post?.[1]].some((x) => x !== undefined && !marks.own.has(x));
    let sign: AmountHit['sign'] = 0;
    const s = /(?:^|[\s(|;])([-+])$/.exec(upTo(start));
    if (s !== null) {
      sign = s[1] === '-' ? -1 : 1;
      start -= 1;
    }
    if (minor === null || minor <= 0) continue;

    const before = upTo(start);
    const after = rest(end);
    const bare = r.bareInt && !marked;
    const firstDigit = folded[r.start]!;
    const counted = raws.slice(0, i).some((x) => x.bareInt && x.digits <= 3 && /^ ?[a-z]/.test(rest(x.end)));
    const next = /^ ([a-z]+)/.exec(after)?.[1];
    let flag: AmountFlag | null = null;
    if (foreign) flag = 'foreign';
    else if (bare && r.digits <= 4 && CARD_BEFORE.test(before)) flag = 'card';
    else if (bare && r.digits >= 4 && CARD_NOUN.test(before)) flag = 'card';
    else if (bare && (REFERENCE.test(before) || (r.digits >= 7 && PHONE.test(before)) || r.digits >= 8 || (firstDigit === '0' && r.digits > 1))) flag = 'reference';
    else if (BALANCE_BEFORE.test(before) || BALANCE_AFTER.test(after)) flag = 'balance';
    else if (VAGUE.test(after)) flag = 'vague';
    else if (bare && MEASURE.test(after)) continue;
    else if (UNIT_PRICE.test(after) || /\d ?x ?$/.test(before) || (/(?:^| )a $/.test(before) && counted)) flag = 'unit';
    else if (bare && r.digits <= 3 && PLACE.test(before)) flag = 'count';
    else if (FEE.test(before)) flag = 'fee';
    else if (bare && r.digits <= 2 && next !== undefined && !NOT_A_NOUN.test(next)) flag = 'count';
    hits.push({ start, end, minor, marked, strong: r.strong || marked, labelled: TOTAL.test(before), sign, flag });
  }
  return mergeSums(folded, hits);
}

/** «1500 + 350»: una cuenta escrita es un solo monto. */
function mergeSums(folded: string, hits: readonly AmountHit[]): AmountHit[] {
  const out: AmountHit[] = [];
  for (const h of hits) {
    const prev = out.at(-1);
    const glue = prev === undefined ? '' : folded.slice(prev.end, h.start);
    if (prev !== undefined && prev.flag === null && (h.flag === null || h.flag === 'count') && (/^ ?\+ ?$/.test(glue) || (h.sign === 1 && /^ ?$/.test(glue)))) {
      const sum = BigInt(prev.minor) + BigInt(h.minor);
      if (sum <= BigInt(MAX_MINOR)) {
        out[out.length - 1] = { ...prev, end: h.end, minor: Number(sum), strong: true };
        continue;
      }
    }
    out.push(h);
  }
  return out;
}

// ── Elección ──────────────────────────────────────────────────────────────────────────

export interface AmountChoice {
  hit: AmountHit | null;
  confidence: Confidence;
  doubt: QuickDoubt | null;
  options: AmountOption[];
}

export function chooseAmount(hits: readonly AmountHit[]): AmountChoice {
  const none = (doubt: QuickDoubt | null, from: readonly AmountHit[]): AmountChoice => {
    const seen = new Set<Minor>();
    const options = from.filter((h) => h.flag !== 'foreign' && !seen.has(h.minor) && seen.add(h.minor)).map((h) => ({ minor: h.minor, span: { start: h.start, end: h.end } }));
    return { hit: null, confidence: 'low', doubt, options };
  };
  if (hits.length === 0) return none(null, []);
  let good = hits.filter((h) => h.flag === null);
  // Hay precio por unidad y ningún otro monto: el total no está escrito y no se calcula por la persona.
  if (good.length === 0) good = hits.filter((h) => h.flag === 'fee');
  if (good.length === 0) return none(hits.every((h) => h.flag === 'foreign') ? 'foreign_currency' : 'unclear_amount', hits);
  for (const narrow of [(h: AmountHit) => h.labelled, (h: AmountHit) => h.marked, (h: AmountHit) => h.strong]) {
    if (new Set(good.map((h) => h.minor)).size <= 1) break;
    const kept = good.filter(narrow);
    if (kept.length > 0) good = kept;
  }
  if (new Set(good.map((h) => h.minor)).size > 1) return none('several_amounts', hits.filter((h) => h.flag === null || h.flag === 'fee'));
  const hit = good[0]!;
  const alone = hits.length === 1;
  return { hit, confidence: hit.strong || alone ? 'high' : 'medium', doubt: null, options: [] };
}
