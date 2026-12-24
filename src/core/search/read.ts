// Lo que se escribe para buscar, leído con lo mismo que lee el texto rápido. Cada trozo acota («luz enero» es luz Y
// enero) y vale por su texto o por lo que dice: un monto o una fecha. No depende de la pantalla ni del idioma de ella:
// lo usan el buscador, la lista de Movimientos y quien consulte desde fuera.
import { readDecimal, scanAmounts } from '../quicktext/amounts';
import { FULL_MONTH, scanDates, scanMasks, scanPeriods } from '../quicktext/dates';
import { fold, overlaps, spanOf } from '../quicktext/text';
import type { Span } from '../quicktext/types';
import { CALENDAR, type PeriodRules } from '../dates';
import { normalizeSearch } from '../text';
import type { Currency, IsoDate } from '../types';

export type QueryPiece = Span & {
  /** Como se escribió. */
  raw: string;
} & (
    /** `whole`: va entero y con sus palabras enteras; es el «Caja 2» de «Caja 2 marzo» (`readAsName`). */
    | { type: 'word'; terms: string[]; whole?: true }
    /** `terms`: cómo puede estar escrito en un texto. `whole` y `frac`: unidades enteras y las cifras tras el punto. */
    | { type: 'amount'; terms: string[]; whole: number; frac: string }
    /** `terms`: sus palabras, que también valen si están todas en el texto. */
    | { type: 'date'; terms: string[]; from: IsoDate; to: IsoDate }
  );

/** Para leer números sin atarse a la moneda del espacio: la unidad menor se pone al consultar. */
const ANY_MONEY: Currency = { code: 'XXX', symbol: '$', minorDigits: 2 };
/** Lo que no acota nada cuando hay algo más. */
const FILLERS = new Set(['de', 'del', 'la', 'las', 'el', 'los', 'en', 'con', 'por', 'para', 'y', 'al', 'a']);
/** Lo que solo presenta un número («ncf B0100000123»). */
const LABELS = new Set(['ncf', 'rnc', 'cedula', 'n.º', 'n°', 'no.', 'num', 'num.', 'numero', '#']);
/** Tras una de estas, un número suelto («factura 7») es el de un documento, no dinero. */
const NUMBERED = /(?:(?<![a-z])(?:factura|cotizacion|recibo|nota de credito|ncf|rnc|cedula|num\.?|numero|no\.)|n\.º|n°|#) ?$/;
const MAX_WHOLE = 1_000_000_000_000;
/** Lo que envuelve una palabra sin ser parte de ella. */
const WRAP = '«»"\'“”‘’()[\\]{},;:¿?¡!/…·•‹›–—-';
const LEAD = new RegExp(`^[.${WRAP}]*`);
const TAIL = new RegExp(`[${WRAP}]*$`);
/** Lo que se pega entero (un recibo, un mensaje) no se busca por trozos: SQLite no puede con cientos de condiciones. */
const MAX_PIECES = 24;
const MAX_TERM = 100;
/** Nadie busca más que esto: lo que pasa es un recibo o un mensaje pegado entero, y con todo ello SQLite no puede. */
const MAX_SEARCH = 200;

/** Lo que de lo escrito se busca: el principio, cortado entre palabras. */
export function clipSearch(input: string): string {
  const text = input.normalize('NFC');
  if (text.length <= MAX_SEARCH) return text;
  const head = text.slice(0, MAX_SEARCH + 1);
  const cut = head.search(/\s+\S*$/);
  return cut > 0 ? head.slice(0, cut) : head.slice(0, MAX_SEARCH);
}

/** Un número largo o que empieza por cero es una referencia (un NCF, un RNC), no dinero. */
const isReference = (token: string): boolean => /^\d+$/.test(token) && (token.length >= 8 || (token.startsWith('0') && token.length > 1));

function dateTerms(raw: string): string[] {
  const words = normalizeSearch(raw).split(' ').filter((w) => w !== '');
  const meaningful = words.filter((w) => !FILLERS.has(w));
  return meaningful.length === 0 ? words : meaningful;
}

/** Todo lo escrito como una sola palabra. */
export function literalPiece(input: string): QueryPiece {
  const text = clipSearch(input);
  return { type: 'word', terms: [normalizeSearch(text).slice(0, MAX_TERM)], start: 0, end: text.length, raw: text.trim() };
}

/** ¿Trae un número o una letra sueltos junto a palabras? Entonces puede ser el nombre de algo («Caja 2», «Caja B»). */
export const mayBeName = (pieces: readonly QueryPiece[]): boolean =>
  pieces.some((p) => p.type === 'word' && p.terms[0]!.length > 1) && pieces.some((p) => p.type === 'amount' || (p.type === 'word' && p.terms[0]!.length === 1));

/** ¿Es lo escrito, entero, uno de estos nombres? */
export function saysName(input: string, names: Iterable<string>): boolean {
  const said = normalizeSearch(input);
  if (said === '') return false;
  for (const name of names) if (normalizeSearch(name) === said) return true;
  return false;
}

const NONE: ReadonlySet<number> = new Set();

/**
 * `rules`: cómo cuenta el espacio sus meses y semanas, para que «este mes» sea el suyo.
 * `numbers`: dónde empiezan los números que no se leen como un día (`readAsName`).
 */
export function readQuery(input: string, today: IsoDate, rules: PeriodRules = CALENDAR, numbers: ReadonlySet<number> = NONE): QueryPiece[] {
  const text = clipSearch(input);
  const folded = fold(text);
  const all: Span = { start: 0, end: folded.length };
  const pieces: QueryPiece[] = [];
  const add = (span: Span, rest: DistributiveOmit<QueryPiece, 'start' | 'end' | 'raw'>) => {
    // Los conectores que el lector se lleva con el dato traen su espacio.
    let { start } = span;
    while (start < span.end && folded[start] === ' ') start += 1;
    pieces.push({ ...rest, start, end: span.end, raw: text.slice(start, span.end) } as QueryPiece);
  };

  const days = scanDates(folded, text, all, today).filter((d) => !numbers.has(d.start));
  for (const d of days) if (d.date !== null) add(d, { type: 'date', terms: dateTerms(text.slice(d.start, d.end)), from: d.date, to: d.date });
  for (const p of scanPeriods(folded, all, today, days, rules)) add(p, { type: 'date', terms: dateTerms(text.slice(p.start, p.end)), from: p.from, to: p.to });

  const masks: Span[] = [...pieces, ...scanMasks(folded, all)];
  for (const hit of scanAmounts(folded, all, ANY_MONEY, masks)) {
    const token = /\d(?:[\d.,']*\d)?/.exec(folded.slice(hit.start, hit.end))?.[0];
    if (token !== undefined && isReference(token)) continue;
    if (token !== undefined && /^\d+$/.test(token) && NUMBERED.test(folded.slice(0, folded.indexOf(token, hit.start)))) continue;
    const whole = Math.floor(hit.minor / 100);
    if (whole > MAX_WHOLE) continue;
    const decimal = token === undefined ? null : readDecimal(token, ANY_MONEY.minorDigits);
    // «2 mil», «1.5 millones»: el número escrito no es el monto.
    const scaled = token !== undefined && /^ ?(?:k(?![a-z0-9])|mil|millon)/.test(folded.slice(folded.indexOf(token, hit.start) + token.length, hit.end));
    const cents = hit.minor % 100;
    // Decimales escritos (o centavos dichos): se busca ese monto exacto.
    const frac = !scaled && decimal !== null && decimal.frac !== '' ? decimal.frac : cents !== 0 ? String(cents).padStart(2, '0') : '';
    const spoken = normalizeSearch(text.slice(hit.start, hit.end));
    const terms = token === undefined || scaled ? [spoken] : spellings(token, whole, frac);
    add(hit, { type: 'amount', terms, whole, frac });
  }

  const taken = [...pieces];
  const words: Array<Span & { term: string }> = [];
  for (const m of folded.matchAll(/\S+/g)) {
    const span = spanOf(m);
    if (taken.some((p) => overlaps(p, span))) continue;
    // Sin la puntuación que lo envuelve: comillas, comas, paréntesis, una barra a medias.
    const lead = LEAD.exec(m[0])![0].length;
    const tail = TAIL.exec(m[0].slice(lead))![0].length;
    const start = span.start + lead;
    const end = span.end - tail;
    if (end <= start) continue;
    const term = normalizeSearch(text.slice(start, end));
    if (term !== '' && term !== '$' && term !== 'rd$') words.push({ start, end, term: term.replace(/(?<!^n\.º|^no|^num)\.$/, '').slice(0, MAX_TERM) });
  }
  const labelled = words.filter((w, i) => !(LABELS.has(w.term) && /\d/.test(folded.slice(w.end, words[i + 1]?.end ?? folded.length))));
  const meaningful = labelled.filter((w) => !FILLERS.has(w.term));
  for (const w of meaningful.length === 0 && pieces.length === 0 ? labelled : meaningful) add(w, { type: 'word', terms: [w.term] });
  // Solo signos: se busca eso mismo, no «todo». Lo muy largo, como una sola frase.
  if (pieces.length === 0 ? normalizeSearch(text) !== '' : pieces.length > MAX_PIECES) return [literalPiece(text)];
  return pieces.sort((a, b) => a.start - b.start);
}

/** «2 marzo», «24 de marzo»: un día, o el número de un nombre seguido del mes. */
const NUMBER_AND_MONTH = new RegExp(`^(\\d{1,2})[ -](?:de(?:l)? )?${FULL_MONTH}(?![a-z])`);

/**
 * La otra lectura de «Caja 2 marzo»: el dos no es un día sino parte del nombre, que va entero, y queda el mes. Cuál de las
 * dos vale lo dice el libro. `null`: lo escrito no se presta.
 */
export function readAsName(input: string, today: IsoDate, rules: PeriodRules = CALENDAR): QueryPiece[] | null {
  const text = clipSearch(input);
  const folded = fold(text);
  const names = scanDates(folded, text, { start: 0, end: folded.length }, today).flatMap((day) => {
    const number = day.date === null ? null : NUMBER_AND_MONTH.exec(folded.slice(day.start, day.end));
    const word = /([a-z0-9.]*[a-z][a-z0-9.]*) +$/.exec(folded.slice(0, day.start));
    if (number === null || word === null || FILLERS.has(word[1]!)) return [];
    const [start, end] = [day.start - word[0].length, day.start + number[1]!.length];
    return [{ type: 'word' as const, start, end, raw: text.slice(start, end), terms: [normalizeSearch(text.slice(start, end))], whole: true as const, at: day.start }];
  });
  if (names.length === 0) return null;
  const rest = readQuery(text, today, rules, new Set(names.map((n) => n.at)));
  // La palabra de delante puede ser ya parte de una fecha o de un monto: entonces no es de un nombre.
  const own = names.filter((n) => !rest.some((p) => p.type !== 'word' && overlaps(p, { start: n.start, end: n.at - 1 })));
  if (own.length === 0) return null;
  return [...rest.filter((p) => !own.some((n) => overlaps(p, n))), ...own.map(({ at: _, ...piece }) => piece)].sort((a, b) => a.start - b.start);
}

/** ¿Están estas palabras, seguidas y enteras, en el texto? Los dos ya sin tildes ni mayúsculas. */
export function saysWords(words: string, text: string): boolean {
  const spaced = (value: string) => ` ${value.split(/[^a-z0-9]+/).filter((w) => w !== '').join(' ')} `;
  return spaced(text).includes(spaced(words));
}

/** Las formas en que un texto puede traer el mismo número: como se escribió, sin miles y con ellos. */
function spellings(token: string, whole: number, frac: string): string[] {
  const plain = String(whole);
  const grouped = (mark: string): string => plain.replace(/\B(?=(?:\d{3})+$)/g, mark);
  const tail = frac === '' ? '' : `.${frac}`;
  return [...new Set([token, `${plain}${tail}`, `${grouped(',')}${tail}`, ...(frac === '' ? [grouped('.')] : [])])];
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Lo escrito sin un trozo. */
export function withoutPiece(input: string, piece: Pick<QueryPiece, 'start' | 'end'>): string {
  const text = input.normalize('NFC');
  return `${text.slice(0, piece.start)} ${text.slice(piece.end)}`.replace(/\s+/g, ' ').trim();
}
