// Fechas en español dentro de un texto. Lo que se anota casi siempre ya pasó: sin año, se toma la última vez que
// ocurrió. También localiza horas y teléfonos, solo para que nadie los lea como montos.
// La idea de reconocer por patrones y dar a cada hallazgo su trozo del texto es la de chrono-node (MIT); el código es propio.
import { addDays, addMonths, CALENDAR, diffDays, fromIsoDate, isIsoDate, monthKey, monthRange, shiftMonth, weekRange, type PeriodRules } from '../dates';
import type { IsoDate } from '../types';
import { extendBack, overlaps, spanOf } from './text';
import type { Confidence, Span } from './types';

export interface DateHit extends Span {
  /** `null`: es una fecha, pero no la del movimiento (vencimiento, corte, imposible). */
  date: IsoDate | null;
  confidence: Confidence;
}

const MONTHS: Record<string, number> = {
  enero: 1, ene: 1, febrero: 2, feb: 2, marzo: 3, mar: 3, abril: 4, abr: 4, mayo: 5, may: 5, junio: 6, jun: 6, julio: 7, jul: 7,
  agosto: 8, ago: 8, septiembre: 9, setiembre: 9, sept: 9, sep: 9, octubre: 10, oct: 10, noviembre: 11, nov: 11, diciembre: 12, dic: 12,
};
const MONTH = `(${Object.keys(MONTHS).sort((a, b) => b.length - a.length).join('|')})(?![a-z])\\.?`;
const WEEKDAYS = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
const WEEKDAY = `(${WEEKDAYS.join('|')})(?![a-z])`;
const COUNT: Record<string, number> = { un: 1, una: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10 };
const COUNT_RE = `(\\d{1,3}|${Object.keys(COUNT).join('|')})`;

function iso(y: number, m: number, d: number): IsoDate | null {
  const text = `${String(y).padStart(4, '0')}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
  return isIsoDate(text) ? text : null;
}

const year = (text: string): number => (text.length === 2 ? 2000 + Number(text) : Number(text));

/** Día y mes sin año: el más reciente. Si este año cae dentro de poco (60 días), se propone este año, con duda. */
function recent(m: number, d: number, today: IsoDate): Pick<DateHit, 'date' | 'confidence'> {
  const y = Number(today.slice(0, 4));
  const here = iso(y, m, d);
  if (here !== null && here <= today) return { date: here, confidence: 'high' };
  if (here !== null && diffDays(today, here) <= 60) return { date: here, confidence: 'low' };
  return { date: iso(y - 1, m, d) ?? here, confidence: 'medium' };
}

/** «el 15»: este mes o, si aún no llega, el anterior. */
function dayOfMonth(d: number, today: IsoDate): IsoDate | null {
  for (let back = 0; back <= 2; back++) {
    const month = addMonths(`${today.slice(0, 7)}-01`, -back);
    const date = iso(Number(month.slice(0, 4)), Number(month.slice(5, 7)), d);
    if (date !== null && date <= today) return date;
  }
  return null;
}

/** Conectores que se van con la fecha: «el día de ayer», «con fecha 15/11». */
const LEAD = /(?:(?<![a-z])(?:en|el|del|de|dia|fecha|con|este|desde|para)(?:: ?| ))+$/;
/** Fechas que no son la del movimiento. */
const OTHER_DATE = /(?:vence|vencen|vencio|vencimiento|corte|limite|hasta|valid[ao]|nacimiento|caduca|expira)(?: el| dia| de| es|:| )*$/;

/** Horas, teléfonos y meses con año: números que no son dinero. */
export function scanMasks(folded: string, within: Span): Span[] {
  const text = folded.slice(within.start, within.end);
  const out: Span[] = [];
  for (const re of [
    /(?<![\d:])\d{1,2}:\d{2}(?::\d{2})?(?: ?[ap]\.? ?m\b\.?)?/g,
    /(?<![\d.,])\d{1,2} ?[ap]\.? ?m\b\.?/g,
    /(?<![a-z])a las? \d{1,2}(?![\d.,]*\d)/g,
    /(?<![\d.,])(?:\+?\d{1,3}[ .-]?)?(?:\(\d{3}\) ?|\d{3}[ .-])\d{3}[ -]\d{4}(?!\d)/g,
    /(?<![\d.,-])\d{3}-\d{4}(?![\d-])/g,
    new RegExp(`(?<![a-z])${MONTH} (?:de |del )?20\\d{2}(?!\\d)`, 'g'),
    /(?<![a-z])(?:ano|navidad|temporada) 20\d{2}(?!\d)/g,
    /(?<![a-z])cuotas? \d{1,3} ?(?:\/|de) ?\d{1,3}(?![\d.,]*\d)/g,
  ]) {
    for (const m of text.matchAll(re)) out.push(spanOf(m, within.start));
  }
  return out;
}

export function scanDates(folded: string, source: string, within: Span, today: IsoDate): DateHit[] {
  const text = folded.slice(within.start, within.end);
  const hits: DateHit[] = [];
  const add = (m: RegExpMatchArray, date: IsoDate | null, confidence: Confidence) => {
    const s = spanOf(m, within.start);
    if (hits.some((h) => overlaps(h, s))) return;
    // Más de diez años de distancia no es la fecha de un movimiento (un nacimiento, un código).
    const odd = date !== null && Math.abs(diffDays(date, today)) > 3660;
    const other = OTHER_DATE.test(folded.slice(within.start, s.start));
    hits.push({ ...extendBack(folded, s, LEAD, within.start), date: odd || other ? null : date, confidence });
  };
  const each = (re: RegExp, fn: (m: RegExpMatchArray) => void) => {
    for (const m of text.matchAll(re)) fn(m);
  };

  each(/(?<![\d/.-])(\d{4})([-/])(\d{1,2})\2(\d{1,2})(?![\d/-])/g, (m) => {
    const d = iso(Number(m[1]), Number(m[3]), Number(m[4]));
    if (d !== null) add(m, d, 'high');
  });
  each(/(?<![\d/.,-])(\d{1,2})([-/.])(\d{1,2})\2(\d{4}|\d{2})(?![\d/-]|[.,]\d)/g, (m) => {
    const [a, b, y] = [Number(m[1]), Number(m[3]), year(m[4]!)];
    const dmy = iso(y, b, a);
    if (dmy !== null) add(m, dmy, 'high');
    // 11/25/2026 solo puede ser mes/día.
    else if (iso(y, a, b) !== null) add(m, iso(y, a, b), 'medium');
  });
  each(new RegExp(`(?<![\\d.,/-])(\\d{1,2}|primero)(?:ro|ero|[º°])?(?: de(?:l)?)?[ -]${MONTH}(?:(?:,| de(?:l)?|-)? ?(20\\d{2})(?![\\d.,]*\\d))?`, 'g'), (m) => {
    const d = m[1] === 'primero' ? 1 : Number(m[1]);
    const month = MONTHS[m[2]!]!;
    if (d < 1 || d > 31) return;
    if (m[3] !== undefined) {
      const date = iso(Number(m[3]), month, d);
      if (date !== null) add(m, date, 'high');
      return;
    }
    const r = recent(month, d, today);
    if (r.date !== null) add(m, r.date, r.confidence);
  });
  each(/(?<![\d/.,a-z-])(\d{1,2})\/(\d{1,2})(?![\d/]|[.,]\d)/g, (m) => {
    const [a, b] = [Number(m[1]), Number(m[2])];
    // «1/2 libra», «3/4 de galón» son fracciones salvo que se diga que es una fecha.
    const fraction = a < b && b <= 4 && /^ ?[a-z]/.test(text.slice(m.index! + m[0].length)) && !/(?:^|[^a-z])(?:el|dia|fecha:?) $/.test(text.slice(0, m.index));
    if (fraction) return;
    const r = iso(2024, b, a) === null ? null : recent(b, a, today);
    if (r !== null && r.date !== null) add(m, r.date, r.confidence);
  });

  each(/(?<![a-z])(?:antes de ayer|antes ayer|anteayer|antier|antiayer|ayer|hoy|anoche)(?![a-z])/g, (m) => {
    const n = m[0] === 'hoy' ? 0 : m[0] === 'ayer' || m[0] === 'anoche' ? -1 : -2;
    add(m, addDays(today, n), 'high');
  });
  each(/(?<![a-z])pasado manana(?![a-z])/g, (m) => add(m, addDays(today, 2), 'medium'));
  each(/(?<!(?:la|esta|una|media|cada|por) )(?<![a-z])manana(?![a-z])/g, (m) => add(m, addDays(today, 1), 'medium'));

  const count = (s: string) => COUNT[s] ?? Number(s);
  each(new RegExp(`(?<![a-z])hace (?:como |unos |unas )?${COUNT_RE} (dias?|semanas?|mes(?:es)?)(?![a-z])`, 'g'), (m) => add(m, ago(count(m[1]!), m[2]!, today), m[2]!.startsWith('dia') ? 'high' : 'medium'));
  each(new RegExp(`(?<![a-z0-9])${COUNT_RE} (dias?|semanas?|mes(?:es)?) atras(?![a-z])`, 'g'), (m) => add(m, ago(count(m[1]!), m[2]!, today), 'medium'));

  each(new RegExp(`(?<![a-z])(?:(el|este|del|pasado|proximo|santo|los|cada|todos los) )?(pasado |proximo )?${WEEKDAY}(?:,? (\\d{1,2})(?![\\d.,/]*\\d|%| ?(?:mil|k|pesos|rd|\\$)))?( pasado| proximo| que viene| santo)?(?![a-z])`, 'g'), (m) => {
    const [, lead, mid, name, day, tail] = m;
    if (lead === 'santo' || lead === 'los' || lead === 'cada' || lead === 'todos los' || tail === ' santo') return;
    const at = within.start + m.index! + m[0].indexOf(name!);
    // «Domingo Pérez»: con mayúscula y sin artículo es un nombre propio.
    if (lead === undefined && mid === undefined && name === 'domingo' && m.index !== 0 && source[at] === 'D') return;
    const back = (fromIsoDate(today).getDay() - WEEKDAYS.indexOf(name!) + 7) % 7;
    const next = [lead, mid?.trim(), tail?.trim()].some((x) => x === 'proximo' || x === 'que viene');
    const byName = next ? addDays(today, back === 0 ? 7 : 7 - back) : addDays(today, back === 0 ? -7 : -back);
    if (day !== undefined) {
      // «lunes 15»: manda el número; si no cae en ese día de la semana, queda con duda.
      const date = dayOfMonth(Number(day), today);
      if (date !== null) add(m, date, fromIsoDate(date).getDay() === WEEKDAYS.indexOf(name!) ? 'high' : 'low');
      return;
    }
    // Si hoy es ese día, «el lunes» puede ser hoy o el pasado: se dice que no es seguro.
    add(m, byName, back === 0 ? 'low' : 'medium');
  });
  each(/(?<![a-z])(?:el(?: dia)?|del(?: dia)?|dia|en fecha) (\d{1,2})(?![\d.,/:-]*\d|[a-z%]| ?(?:%|mil(?![a-z])|k(?![a-z])|pesos|rd|\$|por ciento|de cada))/g, (m) => {
    const date = dayOfMonth(Number(m[1]), today);
    if (date !== null) add(m, date, 'medium');
  });
  return hits.sort((a, b) => a.start - b.start);
}

export interface PeriodHit extends Span {
  from: IsoDate;
  to: IsoDate;
}

/** Los meses dichos con todas sus letras: los que `scanPeriods` lee solos. */
export const FULL_MONTH = `(${Object.keys(MONTHS).filter((m) => m.length > 3 && m !== 'sept').join('|')})`;

/**
 * Meses, semanas y años dichos enteros («marzo», «marzo 2025», «el mes pasado»). Solo para buscar: un movimiento se
 * anota en un día, así que `scanDates` no los lee. Un mes sin año es la última vez que empezó.
 */
export function scanPeriods(folded: string, within: Span, today: IsoDate, taken: readonly Span[] = [], rules: PeriodRules = CALENDAR): PeriodHit[] {
  const text = folded.slice(within.start, within.end);
  const hits: PeriodHit[] = [];
  const each = (re: RegExp, range: (m: RegExpMatchArray) => readonly [IsoDate, IsoDate] | null) => {
    for (const m of text.matchAll(re)) {
      const s = spanOf(m, within.start);
      const r = range(m);
      if (r === null || taken.some((h) => overlaps(h, s)) || hits.some((h) => overlaps(h, s))) continue;
      hits.push({ ...extendBack(folded, s, LEAD, within.start), from: r[0], to: r[1] });
    }
  };
  // Meses, años y semanas, como los cuenta el espacio: los mismos de los periodos de la app.
  const range = (r: { from: IsoDate; to: IsoDate }): readonly [IsoDate, IsoDate] => [r.from, r.to];
  const key = (y: number, m: number): string => `${y}-${String(m).padStart(2, '0')}`;
  const month = (y: number, m: number) => range(monthRange(key(y, m), rules));
  const current = monthKey(today, rules);
  const thisYear = Number(current.slice(0, 4));
  const thisMonth = Number(current.slice(5, 7));

  each(new RegExp(`(?<![a-z\\d/.-])${MONTH} (?:de |del )?(20\\d{2})(?![\\d.,]*\\d)`, 'g'), (m) => month(Number(m[2]), MONTHS[m[1]!]!));
  each(new RegExp(`(?<![a-z])${FULL_MONTH}(?![a-z])`, 'g'), (m) => {
    const n = MONTHS[m[1]!]!;
    return month(n <= thisMonth ? thisYear : thisYear - 1, n);
  });
  each(/(?<![a-z])este mes(?![a-z])/g, () => month(thisYear, thisMonth));
  each(/(?<![a-z])(?:el )?mes (?:pasado|anterior)(?![a-z])/g, () => range(monthRange(shiftMonth(current, -1), rules)));
  const whole = (y: number): readonly [IsoDate, IsoDate] => [month(y, 1)[0], month(y, 12)[1]];
  each(/(?<![a-z])este ano(?![a-z])/g, () => whole(thisYear));
  each(/(?<![a-z])(?:el )?ano (?:pasado|anterior)(?![a-z])/g, () => whole(thisYear - 1));
  each(/(?<![a-z])ano (20\d{2})(?!\d)/g, (m) => whole(Number(m[1])));
  each(/(?<![a-z])esta semana(?![a-z])/g, () => range(weekRange(today, rules)));
  each(/(?<![a-z])(?:la )?semana (?:pasada|anterior)(?![a-z])/g, () => range(weekRange(addDays(today, -7), rules)));
  return hits.sort((a, b) => a.start - b.start);
}

function ago(n: number, unit: string, today: IsoDate): IsoDate | null {
  if (n > 400) return null;
  if (unit.startsWith('dia')) return addDays(today, -n);
  if (unit.startsWith('semana')) return addDays(today, -7 * n);
  return addMonths(today, -n);
}
