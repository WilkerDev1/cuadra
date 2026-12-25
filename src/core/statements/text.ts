// Texto pegado desde la banca en línea o copiado de un PDF: renglones sueltos, sin columnas. Se reconocen tres piezas
// (fecha, monto y texto) y se juntan en movimientos según el orden en que ese banco las escribe:
//   en un renglón      «15/06/2026 COMPRA SUPERMERCADO 1,500.00 23,400.00»
//   en varios          la fecha, la descripción y el monto, cada uno en el suyo y en cualquier orden
//   con encabezados    «15 de junio de 2026» y debajo los movimientos de ese día
import { addDays } from '../dates';
import { detectNumberLocale, parseAmountCell } from '../tabular/cells';
import { normalizeSearch } from '../text';
import type { IsoDate, Minor } from '../types';
import { dayMonth, isMonthFirst, monthDay, validDate, type DayParts } from './amount';
import { fileInvalid, MAX_SKIPPED, MAX_STATEMENT_ROWS } from './limits';
import { applySigns, guessSigns } from './table';
import type { ParsedLine, RawStatement, ReadContext, SkippedRow } from './types';
import { accountNumberIn, isClosingLabel, isOpeningLabel, isSummaryLabel } from './words';

const MONTHS = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];
const MONTHS_EN = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const MONTH = '(ene|feb|mar|abr|may|jun|jul|ago|sept?|set|oct|nov|dic|jan|apr|aug|dec)[a-z]{0,7}\\.?';
const WEEKDAY = /^(?:lunes|martes|miercoles|jueves|viernes|sabado|domingo|lun|mar|mie|jue|vie|sab|dom)[.,]?\s+(?=\d)/;
const monthNumber = (m: string): number => Math.max(MONTHS.indexOf(m.slice(0, 3)), MONTHS_EN.indexOf(m.slice(0, 3)), m === 'set' ? 8 : -1) + 1;

/** Una fecha al principio: ya resuelta, o las tres cifras a falta de saber si va primero el día o el mes. */
type Found = { length: number; date: IsoDate } | { length: number; parts: [number, number, number | null] };

const NUMERIC = /^(\d{1,2})([/\-.])(\d{1,2})(?:\2(\d{4}|\d{2}))?(?![\d.,/-])/;
const YEAR_FIRST = /^(\d{4})[/\-.](\d{1,2})[/\-.](\d{1,2})(?!\d)/;
const DAY_NAME = new RegExp(`^(\\d{1,2})(?:[\\s\\-/]+(?:de\\s+)?)${MONTH}(?:[\\s\\-/,]+(?:del?\\s+)?(\\d{4}|\\d{2}(?![\\d.,])))?(?![\\d])`);
const NAME_DAY = new RegExp(`^${MONTH}\\s+(\\d{1,2})(?:,?\\s+(\\d{4}))?(?![\\d.,]\\d)`);

function dateAtStart(line: string, today: IsoDate): Found | null {
  // Cabe de sobra; así ninguna expresión mira un renglón enorme. normalizeSearch no cambia el largo de estas letras.
  let s = normalizeSearch(line.slice(0, 48));
  let offset = 0;
  const day = WEEKDAY.exec(s);
  if (day !== null) {
    offset = day[0].length;
    s = s.slice(offset);
  }
  const relative = /^(hoy|ayer|today|yesterday)(?![a-z])/.exec(s);
  if (relative !== null) return { length: offset + relative[0].length, date: /^(?:hoy|today)$/.test(relative[1]!) ? today : addDays(today, -1) };
  let m = YEAR_FIRST.exec(s);
  if (m !== null) {
    const date = validDate(Number(m[1]), Number(m[2]), Number(m[3]));
    return date === null ? null : { length: offset + m[0].length, date };
  }
  m = NUMERIC.exec(s);
  if (m !== null) return m[4] === undefined && m[2] === '.' ? null : { length: offset + m[0].length, parts: [Number(m[1]), Number(m[3]), m[4] === undefined ? null : Number(m[4])] };
  m = DAY_NAME.exec(s);
  const named = m !== null ? { day: m[1], month: m[2]!, year: m[3] } : null;
  const other = named === null ? NAME_DAY.exec(s) : null;
  const found = named ?? (other === null ? null : { day: other[2], month: other[1]!, year: other[3] });
  if (found === null) return null;
  const date = withYear(Number(found.day), monthNumber(found.month), found.year === undefined ? null : Number(found.year), today);
  return date === null ? null : { length: offset + (m ?? other)![0].length, date };
}

/** Sin año es el más reciente que no caiga en el futuro. */
function withYear(day: number, month: number, year: number | null, today: IsoDate): IsoDate | null {
  if (year !== null) return validDate(year, month, day);
  const thisYear = Number(today.slice(0, 4));
  const date = validDate(thisYear, month, day);
  return date !== null && date <= addDays(today, 3) ? date : validDate(thisYear - 1, month, day);
}

const SYMBOL = '(?:RD\\$|US\\$|\\$|€|DOP|USD|EUR)';
// Con decimales, con símbolo o con signo: un entero pelado es una referencia, no un monto.
const MONEY = new RegExp(
  `(?:^|\\s)((?:[-+−(]\\s?)?${SYMBOL}\\s?[-+−(]?\\s?\\d[\\d.,']{0,20}\\)?(?:\\s?(?:CR|DB|DR|-))?|[-+−(]?\\s?\\d[\\d.,']{0,20}[.,]\\d{2}\\)?-?(?:\\s?${SYMBOL})?(?:\\s?(?:CR|DB|DR))?|[-+−]\\s?\\d[\\d.,']{0,20})$`,
  'i',
);

/** Los montos del final del renglón, de izquierda a derecha, y lo que queda delante. */
function moneyAtEnd(line: string): { rest: string; money: string[] } {
  let rest = line.trimEnd();
  const money: string[] = [];
  while (money.length < 4) {
    const from = Math.max(0, rest.length - 48);
    const m = MONEY.exec(rest.slice(from));
    if (m === null || (from > 0 && m.index === 0 && !/^\s/.test(m[0]))) break;
    money.unshift(m[1]!);
    rest = rest.slice(0, from + m.index).trimEnd();
  }
  return { rest, money };
}

interface Piece {
  row: number;
  raw: string;
  found: Found | null;
  text: string;
  money: string[];
}

const REFERENCE = /(?:\bref(?:erencia)?|\bconf(?:irmacion)?|\bdoc(?:umento)?|\bcheque|\bck|\bno)\b[.:#\s]{1,4}([a-z0-9][a-z0-9-]{3,29})(?![a-z0-9])/i;
const referenceIn = (text: string): string => {
  const value = REFERENCE.exec(text.slice(0, 300))?.[1] ?? '';
  return /\d/.test(value) ? value : '';
};

export function readPlainText(source: string, ctx: ReadContext): RawStatement {
  const all = source.split(/\r\n|\r|\n/);
  if (all.length > MAX_STATEMENT_ROWS) throw fileInvalid('too_many_lines', { max: MAX_STATEMENT_ROWS });
  const pieces: Piece[] = [];
  let number: string | null = null;
  all.forEach((full, i) => {
    const raw = full.slice(0, 1_000).replace(/[\t\u00a0\u2007\u202f]+/g, ' ').trim();
    if (raw === '') return;
    const { rest, money } = moneyAtEnd(raw);
    const found = dateAtStart(rest, ctx.today);
    let text = found === null ? rest : rest.slice(found.length).trim();
    // Fecha de la operación y fecha en que se asentó: vale la primera.
    const second = found === null ? null : dateAtStart(text, ctx.today);
    if (second !== null) text = text.slice(second.length).trim();
    text = text.replace(/^[-–—•·|:,]+\s*|\s*[|·•]+$/g, '');
    if (money.length === 0 && found === null) number ??= accountNumberIn(raw);
    if (found !== null || text !== '' || money.length > 0) pieces.push({ row: i + 1, raw, found, text, money });
  });

  // Orden de día y mes, y decimales: los dice el texto entero.
  const thisYear = Number(ctx.today.slice(0, 4));
  const numeric = pieces.map((p) => p.found).filter((f) => f !== null && 'parts' in f).map((f): DayParts => [f.parts[0], f.parts[1], f.parts[2] ?? thisYear]);
  const monthFirst = isMonthFirst(numeric, ctx.today);
  const dateOf = (f: Found): IsoDate | null => {
    if ('date' in f) return f.date;
    const [a, b, y] = f.parts;
    if (y !== null) return (monthFirst ? monthDay : dayMonth)([a, b, y]);
    return monthFirst ? withYear(b, a, null, ctx.today) : withYear(a, b, null, ctx.today);
  };
  const locale = detectNumberLocale(pieces.flatMap((p) => p.money));
  const amountOf = (t: string): Minor | null => {
    const compact = t.replace(/−/g, '-').replace(/\s+(?=[\d)(+-])|(?<=[-+(])\s+/g, '');
    const m = /^([-+(]*)(.*)$/s.exec(compact)!;
    const r = parseAmountCell(m[1]!.includes('+') ? m[2] : compact, locale, ctx.currency);
    return r.ok ? r.value : null;
  };

  const out: ParsedLine[] = [];
  const skipped: SkippedRow[] = [];
  let skippedCount = 0;
  let openingMinor: Minor | null = null;
  let closingMinor: Minor | null = null;
  let explicit = false;
  const skip = (row: number, text: string, reason: SkippedRow['reason']) => {
    skippedCount += 1;
    if (skipped.length < MAX_SKIPPED) skipped.push({ row, text: text.slice(0, 200), reason });
  };

  const add = (row: number, date: IsoDate | null, texts: string[], money: string[]) => {
    const description = texts.join(' ').trim();
    const values = money.map(amountOf);
    const label = texts.at(-1) ?? '';
    if (isOpeningLabel(label) || isClosingLabel(label) || isSummaryLabel(label)) {
      const figure = values.at(-1) ?? null;
      if (isOpeningLabel(label)) openingMinor ??= figure;
      else if (isClosingLabel(label)) closingMinor = figure ?? closingMinor;
      return;
    }
    if (date === null) return skip(row, `${description} ${money.join(' ')}`, 'no_date');
    if (values.some((v) => v === null)) return skip(row, `${description} ${money.join(' ')}`, 'invalid_amount');
    let amountMinor = values[0]!;
    let balanceMinor: Minor | null = null;
    if (values.length === 2) balanceMinor = values[1]!;
    else if (values.length >= 3) {
      // Débito, crédito y saldo, con un cero en la que no toca.
      const [debit, credit] = [values.at(-3)!, values.at(-2)!];
      if (debit !== 0 && credit !== 0) return skip(row, `${description} ${money.join(' ')}`, 'both_amounts');
      amountMinor = credit !== 0 ? credit : -Math.abs(debit);
      balanceMinor = values.at(-1)!;
      explicit = true;
    }
    if (/^[+]|cr$/i.test(money[0]!.trim())) explicit = true;
    if (amountMinor === 0) return;
    out.push({ date, amountMinor, description, reference: referenceIn(description), bankId: null, balanceMinor });
  };

  const withMoney = pieces.filter((p) => p.money.length > 0 && !isOpeningLabel(p.text) && !isSummaryLabel(p.text));
  const inline = withMoney.filter((p) => p.found !== null).length * 2 >= withMoney.length;
  if (inline) {
    let started = false;
    let pending: Piece[] = [];
    for (const p of pieces) {
      if (p.money.length > 0) {
        const own = p.found === null ? null : dateOf(p.found);
        // «15/06/2026 TRANSFERENCIA DE» y el resto con el monto en el renglón de abajo.
        const head = p.found === null ? pending.find((q) => q.found !== null) : undefined;
        const label = isOpeningLabel(p.text) || isSummaryLabel(p.text);
        const texts = [...(head === undefined || label ? [] : pending.slice(pending.indexOf(head)).map((q) => q.text)), p.text];
        add(p.row, own ?? (head === undefined ? null : dateOf(head.found!)), texts.filter((t) => t !== ''), p.money);
        started = !label;
        pending = [];
      } else if (p.found !== null) {
        pending = [p];
        started = false;
      } else if (pending.length > 0) pending.push(p);
      else if (started && out.length > 0 && out.at(-1)!.description.length < 300 && !/^(?:pagina|page|fecha|total|saldo)/.test(normalizeSearch(p.text))) {
        // Lo que sigue a un movimiento completo es su descripción, partida en otro renglón.
        const last = out.at(-1)!;
        last.description = `${last.description} ${p.text}`.trim();
        last.reference ||= referenceIn(p.text);
      }
    }
  } else {
    const firstMoney = pieces.findIndex((p) => p.money.length > 0);
    const firstDate = pieces.findIndex((p) => p.found !== null);
    // Hay bancos que ponen la fecha debajo del monto: entonces es ella la que cierra cada movimiento.
    const dateLast = firstDate > firstMoney;
    // Si tras el primer monto viene texto y no otra fecha, las fechas encabezan días y lo de encima son títulos.
    const next = pieces.slice(firstMoney + 1).find((p) => p.money.length === 0);
    const dayFirst = pieces.slice(firstDate + 1, firstMoney + 1).some((p) => p.text !== '') || next?.found === null;
    let date: IsoDate | null = null;
    let own = false;
    let texts: string[] = [];
    let money: string[] = [];
    let row = 0;
    const close = () => {
      if (money.length > 0) add(row, date, texts, money);
      texts = [];
      money = [];
      own = false;
    };
    for (const p of pieces) {
      if (!dateLast && money.length > 0 && p.money.length === 0) close();
      if (!dateLast && money.length > 0 && (p.text !== '' || p.found !== null)) close();
      if (p.found !== null) {
        const d = dateOf(p.found);
        if (!own) date = d;
        own = true;
        // Una fecha sola antes de cualquier texto encabeza el día; lo anterior eran títulos de la página.
        if (!dateLast && p.text === '' && p.money.length === 0 && out.length === 0) texts = dayFirst ? [] : texts.slice(-1);
      }
      if (p.text !== '') texts.push(p.text);
      if (p.money.length > 0) {
        if (money.length === 0) row = p.row;
        money.push(...p.money);
        // Un título («Últimos movimientos», «Descripción») no es parte del primer movimiento.
        if (texts.length > 4) texts = texts.slice(-4);
      }
      if (dateLast && p.found !== null) {
        close();
        date = null;
      }
    }
    close();
  }

  const signs = guessSigns(out, explicit);
  const guessedSigns = applySigns(out, signs, openingMinor);
  return { format: 'text', account: { number }, openingMinor, closingMinor, lines: out, skipped, skippedCount, guessedSigns };
}
