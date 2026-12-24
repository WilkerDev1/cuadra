// Lo que se escribe para buscar, leído con lo mismo que lee el texto rápido. Cada trozo acota («luz enero» es luz Y
// enero) y vale por su texto o por lo que dice: un monto o una fecha. No depende de la pantalla ni del idioma de ella:
// lo usan el buscador, la lista de Movimientos y quien consulte desde fuera.
import { readDecimal, scanAmounts } from '../quicktext/amounts';
import { scanDates, scanMasks, scanPeriods } from '../quicktext/dates';
import { fold, overlaps, spanOf } from '../quicktext/text';
import type { Span } from '../quicktext/types';
import { normalizeSearch } from '../text';
import type { Currency, IsoDate } from '../types';

export type QueryPiece = Span & {
  /** Como se escribió. */
  raw: string;
} & (
    | { type: 'word'; terms: string[] }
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
const MAX_WHOLE = 1_000_000_000_000;

/** Un número largo o que empieza por cero es una referencia (un NCF, un RNC), no dinero. */
const isReference = (token: string): boolean => /^\d+$/.test(token) && (token.length >= 8 || (token.startsWith('0') && token.length > 1));

function dateTerms(raw: string): string[] {
  const words = normalizeSearch(raw).split(' ').filter((w) => w !== '');
  const meaningful = words.filter((w) => !FILLERS.has(w));
  return meaningful.length === 0 ? words : meaningful;
}

export function readQuery(input: string, today: IsoDate): QueryPiece[] {
  const text = input.normalize('NFC');
  const folded = fold(text);
  const all: Span = { start: 0, end: folded.length };
  const pieces: QueryPiece[] = [];
  const add = (span: Span, rest: DistributiveOmit<QueryPiece, 'start' | 'end' | 'raw'>) => {
    // Los conectores que el lector se lleva con el dato traen su espacio.
    let { start } = span;
    while (start < span.end && folded[start] === ' ') start += 1;
    pieces.push({ ...rest, start, end: span.end, raw: text.slice(start, span.end) } as QueryPiece);
  };

  const days = scanDates(folded, text, all, today);
  for (const d of days) if (d.date !== null) add(d, { type: 'date', terms: dateTerms(text.slice(d.start, d.end)), from: d.date, to: d.date });
  for (const p of scanPeriods(folded, all, today, days)) add(p, { type: 'date', terms: dateTerms(text.slice(p.start, p.end)), from: p.from, to: p.to });

  const masks: Span[] = [...pieces, ...scanMasks(folded, all)];
  for (const hit of scanAmounts(folded, all, ANY_MONEY, masks)) {
    const token = /\d(?:[\d.,']*\d)?/.exec(folded.slice(hit.start, hit.end))?.[0];
    if (token !== undefined && isReference(token)) continue;
    const whole = Math.floor(hit.minor / 100);
    if (whole > MAX_WHOLE) continue;
    const decimal = token === undefined ? null : readDecimal(token, ANY_MONEY.minorDigits);
    // «2 mil», «1.5 millones»: el número escrito no es el monto.
    const scaled = token !== undefined && /^ ?(?:k(?![a-z0-9])|mil|millon)/.test(folded.slice(folded.indexOf(token, hit.start) + token.length, hit.end));
    const cents = hit.minor % 100;
    // Decimales escritos (o centavos dichos): se busca ese monto exacto.
    const frac = !scaled && decimal !== null && decimal.frac !== '' ? decimal.frac : cents !== 0 ? String(cents).padStart(2, '0') : '';
    const spoken = normalizeSearch(text.slice(hit.start, hit.end));
    const terms = token === undefined || scaled ? [spoken] : [...new Set([token, token.replace(/[,']/g, '')])];
    add(hit, { type: 'amount', terms, whole, frac });
  }

  const taken = [...pieces];
  const words: Array<Span & { term: string }> = [];
  for (const m of folded.matchAll(/\S+/g)) {
    const span = spanOf(m);
    if (taken.some((p) => overlaps(p, span))) continue;
    // Sin la puntuación que lo envuelve: comillas, comas, paréntesis, una barra a medias.
    const lead = /^[«»"'“”()[\]{},;:.¿?¡!/-]*/.exec(m[0])![0].length;
    const tail = /[«»"'“”()[\]{},;:¿?¡!/-]*$/.exec(m[0].slice(lead))![0].length;
    const start = span.start + lead;
    const end = span.end - tail;
    if (end <= start) continue;
    const term = normalizeSearch(text.slice(start, end));
    if (term !== '' && term !== '$' && term !== 'rd$') words.push({ start, end, term: term.replace(/(?<!^n\.º|^no|^num)\.$/, '') });
  }
  const labelled = words.filter((w, i) => !(LABELS.has(w.term) && /\d/.test(folded.slice(w.end, words[i + 1]?.end ?? folded.length))));
  const meaningful = labelled.filter((w) => !FILLERS.has(w.term));
  for (const w of meaningful.length === 0 && pieces.length === 0 ? labelled : meaningful) add(w, { type: 'word', terms: [w.term] });
  return pieces.sort((a, b) => a.start - b.start);
}

type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;

/** Lo escrito sin un trozo. */
export function withoutPiece(input: string, piece: Pick<QueryPiece, 'start' | 'end'>): string {
  const text = input.normalize('NFC');
  return `${text.slice(0, piece.start)} ${text.slice(piece.end)}`.replace(/\s+/g, ' ').trim();
}
