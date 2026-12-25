// CSV, Excel y columnas pegadas → estado de cuenta. Deduce cabeceras, columnas, formato de fecha, decimales y de dónde
// sale el signo; todo queda en `layout`, que se puede corregir y volver a pasar.
//
// Ojo con «Debe» y «Haber»: en un extracto habla el banco. Lo que carga en el debe sale de la cuenta y lo que abona en
// el haber entra, al revés que en los libros de quien lo recibe. Si el archivo trae saldo, el saldo manda.
import type { Currency, IsoDate, Minor } from '../types';
import {
  AMOUNT_WORDS,
  BALANCE_WORDS,
  cellToText,
  DATE_WORDS,
  DESC_WORDS,
  detectDateFormat,
  detectNumberLocale,
  findHeaderRow,
  headerIs,
  isBlank,
  NOTES_WORDS,
  normHeader,
  parseAmountCell,
  parseDateCell,
  type Cell,
} from '../tabular/cells';
import { normalizeSearch } from '../text';
import { isMonthFirst, type DayParts } from './amount';
import { chainOf, cleanText, isNewestFirst, joinText } from './finish';
import { fileInvalid, MAX_SKIPPED, MAX_STATEMENT_ROWS } from './limits';
import { accountNumberIn, isBalanceLabel, isBareTotalLabel, isClosingLabel, isDatedTotalLabel, isDayBalanceLabel, isOpeningLabel, isSummaryLabel, signFromWords } from './words';
import type { ParsedLine, RawStatement, ReadContext, SignSource, SkippedRow, SkipReason, StatementLayout, StatementNote } from './types';

type Rows = readonly (readonly Cell[])[];

const DEBIT = ['debito', 'debitos', 'debit', 'debits', 'cargo', 'cargos', 'retiro', 'retiros', 'salida', 'salidas', 'egreso', 'egresos', 'debe', 'withdrawal', 'withdrawals', 'out'];
const CREDIT = ['credito', 'creditos', 'credit', 'credits', 'abono', 'abonos', 'deposito', 'depositos', 'entrada', 'entradas', 'ingreso', 'ingresos', 'haber', 'deposit', 'deposits', 'in'];
const MONEY = [...AMOUNT_WORDS, 'cantidad', 'consumo'];
const TYPE = ['tipo', 'type', 'naturaleza', 'signo', 'd c', 'dc', 'db cr', 'debito credito', 'debit credit', 'cargo abono'];
const REFERENCE = ['referencia', 'ref', 'reference', 'documento', 'doc', 'numero', 'num', 'no', 'nro', 'cheque', 'serial', 'secuencia', 'comprobante', 'autorizacion', 'confirmacion', 'check', 'id'];
const TEXT = [...DESC_WORDS, ...NOTES_WORDS, 'movimiento', 'operacion', 'leyenda', 'comercio', 'establecimiento', 'details', 'payee', 'merchant', 'narrative', 'ordenante'];
const DEBIT_VALUES = new Set(['d', 'db', 'dr', 'debito', 'debit', 'cargo', 'retiro', 'salida', '-']);
const CREDIT_VALUES = new Set(['c', 'cr', 'credito', 'credit', 'abono', 'deposito', 'entrada', '+']);

export type HeaderKind = 'date' | 'amount' | 'debit' | 'credit' | 'type' | 'description' | 'reference' | 'balance' | null;

/** Qué dice el nombre de una columna de un extracto, o null si no se conoce. */
export function headerKind(header: string): HeaderKind {
  const h = normHeader(header);
  if (h === '') return null;
  const words = h.split(' ');
  const has = (list: readonly string[]) => words.some((w) => list.includes(w));
  if (has(['fecha', 'date', 'fec']) || headerIs(h, DATE_WORDS)) return 'date';
  if (has(BALANCE_WORDS)) return 'balance';
  const debit = has(DEBIT);
  const credit = has(CREDIT);
  if (debit && credit) return 'amount'; // «Débito/Crédito»: montos con signo, o la letra (lo dice el contenido)
  if (headerIs(h, TYPE)) return 'type';
  if (debit && !headerIs(h, TEXT)) return 'debit';
  if (credit && !headerIs(h, TEXT)) return 'credit';
  if (headerIs(h, MONEY)) return 'amount';
  if (headerIs(h, TEXT)) return 'description';
  if (headerIs(h, REFERENCE)) return 'reference';
  return null;
}

const PROBE: Currency = { code: 'XXX', minorDigits: 3 };

const cellsOf = (body: Rows, column: number): Cell[] => body.map((r) => r[column]).filter((c) => !isBlank(c));
const share = (cells: readonly Cell[], test: (c: Cell) => boolean): number => (cells.length === 0 ? 0 : cells.filter(test).length / cells.length);
const isDate = (c: Cell): boolean => {
  if (typeof c === 'number') return c > 30_000 && c < 60_000 && Number.isInteger(c);
  if (/^\s*\d{1,6}\s*$/.test(cellToText(c))) return false;
  return parseDateCell(c, 'dd/MM/yyyy') !== null || parseDateCell(c, 'MM/dd/yyyy') !== null;
};
/** Con pinta de dinero: un entero largo sin separadores es una referencia. */
const isMoney = (c: Cell): boolean =>
  typeof c === 'number' || (typeof c === 'string' && !/^\s*\d{7,}\s*$/.test(c) && !isDate(c) && parseAmountCell(c, detectNumberLocale([c]), PROBE).ok);

/** La fila de cabeceras entre las primeras 60, o null si la tabla empieza directamente con datos. */
function headerRowOf(rows: Rows): number | null {
  let best = -1;
  let bestScore = 0;
  for (let i = 0; i < Math.min(rows.length, 60); i++) {
    const kinds = new Set(rows[i]!.map((c) => (typeof c === 'string' ? headerKind(c) : null)).filter((k) => k !== null));
    const filled = rows[i]!.filter((c) => !isBlank(c)).length;
    if (!kinds.has('date') || filled < 2 || rows[i]!.some(isDate)) continue;
    if (kinds.size > bestScore) [best, bestScore] = [i, kinds.size];
  }
  if (bestScore >= 2) return best;
  const data = rows.slice(0, 60).findIndex((r) => r.some(isDate) && r.some(isMoney));
  if (data >= 0) {
    // Cabeceras con palabras que no se conocen: el renglón de arriba, si solo tiene texto y llena lo mismo.
    const above = rows[data - 1]?.filter((c) => !isBlank(c)) ?? [];
    return above.length >= 2 && above.length * 2 >= rows[data]!.filter((c) => !isBlank(c)).length && !above.some((c) => isDate(c) || isMoney(c)) ? data - 1 : null;
  }
  const guess = findHeaderRow(rows);
  return guess === null || rows[guess]?.some(isDate) ? null : guess;
}

/** Día/mes o mes/día con todas las fechas de la columna: cuando ninguna pasa de 12, deciden el orden y el futuro. */
function dateFormatOf(cells: readonly Cell[], today: IsoDate) {
  const format = detectDateFormat(cells);
  if (format !== 'dd/MM/yyyy' && format !== 'd/M/yy') return format;
  const parts = cells.map((c) => /^\s*(\d{1,2})[/\-.](\d{1,2})[/\-.](\d{2}|\d{4})(?!\d)/.exec(cellToText(c))).filter((m) => m !== null).map((m): DayParts => [Number(m[1]), Number(m[2]), Number(m[3])]);
  return isMonthFirst(parts, today) ? 'MM/dd/yyyy' : format;
}

export function guessLayout(rows: Rows, today: IsoDate): StatementLayout {
  const headerRow = headerRowOf(rows);
  const start = headerRow === null ? 0 : headerRow + 1;
  // Para mirar qué es cada columna basta una muestra.
  const body = rows.slice(start, start + 400).filter((r) => r.filter((c) => !isBlank(c)).length >= 2);
  let width = 0;
  for (const r of body) if (r.length > width) width = r.length;
  if (headerRow !== null) width = Math.max(width, rows[headerRow]!.length);
  const headers = Array.from({ length: width }, (_, i) => (headerRow === null ? '' : cellToText(rows[headerRow]![i])));
  const kinds = headers.map(headerKind);
  const sample = headers.map((_, i) => cellsOf(body, i));

  // La cabecera propone y el contenido dispone.
  kinds.forEach((k, i) => {
    const cells = sample[i]!;
    if (k === 'date' && cells.length > 0 && share(cells, isDate) < 0.5) kinds[i] = null;
    if ((k === 'amount' || k === 'debit' || k === 'credit' || k === 'balance') && cells.length > 0 && share(cells, isMoney) < 0.5) kinds[i] = null;
    const letters = cells.map((c) => normalizeSearch(cellToText(c)).replace(/\.$/, ''));
    const typed = letters.length > 0 && letters.every((l) => DEBIT_VALUES.has(l) || CREDIT_VALUES.has(l));
    if (typed) kinds[i] = 'type';
    else if (kinds[i] === 'type') kinds[i] = 'description';
  });
  const at = (k: HeaderKind) => kinds.indexOf(k);
  const free = (i: number) => kinds[i] === null && sample[i]!.length > 0;
  if (at('date') < 0) {
    const i = sample.findIndex((c, n) => free(n) && share(c, isDate) >= 0.8);
    if (i >= 0) kinds[i] = 'date';
  }
  const hasAmount = () => at('amount') >= 0 || at('debit') >= 0 || at('credit') >= 0;
  if (!hasAmount()) {
    const money = sample.map((_, i) => i).filter((i) => free(i) && share(sample[i]!, isMoney) >= 0.8);
    const last = money.at(-1);
    // Débito y crédito: nunca vienen los dos llenos en la misma fila.
    const pair = money.length >= 2 && body.every((r) => isBlank(r[money[0]!]) || isBlank(r[money[1]!]) || Number(cellToText(r[money[0]!]).replace(/\D/g, '')) * Number(cellToText(r[money[1]!]).replace(/\D/g, '')) === 0);
    if (pair) {
      kinds[money[0]!] = 'debit';
      kinds[money[1]!] = 'credit';
      if (money.length > 2 && at('balance') < 0) kinds[last!] = 'balance';
    } else if (money.length > 0) {
      kinds[money[0]!] = 'amount';
      if (money.length > 1 && at('balance') < 0) kinds[last!] = 'balance';
    }
  }
  if (at('description') < 0) {
    const i = sample.findIndex((c, n) => free(n) && share(c, (x) => /\p{L}{3}/u.test(cellToText(x))) >= 0.6);
    if (i >= 0) kinds[i] = 'description';
  }
  if (at('reference') < 0) {
    const i = sample.findIndex((c, n) => free(n) && share(c, (x) => /^[A-Z]{0,4}[\d-]{4,}$/i.test(cellToText(x).trim())) >= 0.8);
    if (i >= 0) kinds[i] = 'reference';
  }

  const date = at('date');
  const [amount, debit, credit, type] = [at('amount'), at('debit'), at('credit'), at('type')];
  let mode: StatementLayout['amount'] = null;
  if (debit >= 0 && credit >= 0) mode = { mode: 'split', inColumn: credit, outColumn: debit };
  else if (amount >= 0 && type >= 0) {
    const values = [...new Set(sample[type]!.map((c) => cellToText(c).trim()))];
    mode = { mode: 'with_type', column: amount, typeColumn: type, inValues: values.filter((v) => CREDIT_VALUES.has(normalizeSearch(v).replace(/\.$/, ''))) };
  } else {
    const single = amount >= 0 ? amount : debit >= 0 ? debit : credit;
    if (single >= 0) mode = { mode: 'signed', column: single };
  }
  const moneyCells = (mode === null ? [] : mode.mode === 'split' ? [mode.inColumn, mode.outColumn] : [mode.column]).flatMap((i) => sample[i]!);
  return {
    delimiter: null,
    headerRow,
    date: date < 0 ? null : { column: date, format: dateFormatOf(cellsOf(rows.slice(start), date), today) },
    amount: mode,
    amountLocale: detectNumberLocale([...moneyCells, ...(at('balance') >= 0 ? sample[at('balance')]! : [])]),
    signs: 'as_is',
    description: kinds.map((k, i) => (k === 'description' ? i : -1)).filter((i) => i >= 0).slice(0, 3),
    reference: at('reference') < 0 ? null : at('reference'),
    balance: at('balance') < 0 ? null : at('balance'),
  };
}

interface TableRead {
  lines: ParsedLine[];
  skipped: SkippedRow[];
  skippedCount: number;
  openingMinor: Minor | null;
  closingMinor: Minor | null;
}

/**
 * ¿Esas cifras son lo que ya suman las líneas de arriba (todas, o las de su página), o el saldo que dejan? `least`: cuántas
 * hacen falta para poder decirlo.
 */
function repeatsAbove(stated: readonly Minor[], lines: readonly ParsedLine[], opening: Minor | null, page: number | undefined, least: number): boolean {
  if (stated.length === 0 || lines.length < least) return false;
  const sumsOf = (some: readonly ParsedLine[]): Minor[] => {
    let into = 0;
    let out = 0;
    for (const l of some) {
      if (l.amountMinor > 0) into += l.amountMinor;
      else out -= l.amountMinor;
    }
    return [into, out, Math.abs(into - out)];
  };
  const balance = lines.at(-1)!.balanceMinor ?? (opening === null ? null : opening + lines.reduce((n, l) => n + l.amountMinor, 0));
  const known = [...sumsOf(lines), ...(page === undefined ? [] : sumsOf(lines.filter((l) => l.page === page))), ...(balance === null ? [] : [Math.abs(balance)])];
  return stated.every((v) => known.includes(Math.abs(v)));
}

/** Lee las filas con ese mapeo, con el signo tal como viene. */
function readRows(rows: Rows, layout: StatementLayout, ctx: ReadContext, pages?: readonly number[]): TableRead {
  const out: TableRead = { lines: [], skipped: [], skippedCount: 0, openingMinor: null, closingMinor: null };
  const { date, amount } = layout;
  if (date === null || amount === null) return out;
  const money = (c: Cell) => parseAmountCell(c, layout.amountLocale, ctx.currency);
  const start = layout.headerRow === null ? 0 : layout.headerRow + 1;
  const header = layout.headerRow === null ? null : rows[layout.headerRow]!.map((c) => cellToText(c).trim()).join('|');
  // Hay bancos que escriben los débitos en negativo dentro de su columna: si ninguno es positivo, solo repiten que salen.
  const outNegative =
    amount.mode === 'split' &&
    rows.slice(start).every((r) => {
      const v = money(r[amount.outColumn]);
      return !v.ok || v.value <= 0;
    });
  for (let i = start; i < rows.length; i++) {
    const row = rows[i]!;
    if (row.every(isBlank)) continue;
    const texts = row.map(cellToText);
    const at = pages?.[i];
    const page = at === undefined ? {} : { page: at };
    // Algunos archivos repiten la cabecera en cada página.
    if (header !== null && texts.map((t) => t.trim()).join('|') === header) continue;
    const skip = (reason: SkipReason) => {
      out.skippedCount += 1;
      if (out.skipped.length < MAX_SKIPPED) out.skipped.push({ row: i + 1, text: cleanText(texts.filter((t) => t.trim() !== '').join(' '), 200), reason, ...page });
    };
    // El concepto de la fila: su columna o, sin ella, el primer texto. Una fecha con el mes en letras no es un concepto.
    const says = (s: string) => /\p{L}{3}/u.test(s) && !isDate(s);
    const label = (layout.description.map((c) => texts[c] ?? '').find(says) ?? texts.find(says))?.trim() ?? '';
    const balance = layout.balance === null ? null : money(row[layout.balance]);
    const balanceMinor = balance?.ok === true ? balance.value : null;
    const day = parseDateCell(row[date.column], date.format, { today: ctx.today });

    let value: Minor | null = null;
    let problem: SkipReason | null = null;
    if (amount.mode === 'split') {
      const a = money(row[amount.inColumn]);
      const b = money(row[amount.outColumn]);
      const bad = (r: typeof a) => !r.ok && r.error !== 'empty' && !/^[\s\-–—]*$/.test(cellToText(r === a ? row[amount.inColumn] : row[amount.outColumn]));
      const into = a.ok ? a.value : 0;
      const outside = b.ok ? (outNegative ? -b.value : b.value) : 0;
      if (bad(a) || bad(b)) problem = 'invalid_amount';
      else if (into !== 0 && outside !== 0) problem = 'both_amounts';
      else value = into - outside;
    } else {
      const r = money(row[amount.column]);
      if (r.ok) {
        value = r.value;
        if (amount.mode === 'with_type') {
          const isIn = amount.inValues.some((v) => normalizeSearch(v) === normalizeSearch(cellToText(row[amount.typeColumn])));
          value = isIn ? Math.abs(value) : -Math.abs(value) || 0;
        }
      } else if (r.error !== 'empty') problem = 'invalid_amount';
    }

    // «Saldo anterior» y «Saldo final» no son movimientos, traigan fecha o no: su cifra es el saldo.
    if (isOpeningLabel(label) || isBalanceLabel(label) || (day === null && isSummaryLabel(label))) {
      const figures = row.map((c, n) => (n === date.column ? null : money(c))).filter((r) => r?.ok === true);
      const figure = balanceMinor ?? (value !== null && value !== 0 ? value : (figures.at(-1)?.value ?? null));
      if (isOpeningLabel(label)) out.openingMinor ??= figure;
      else if (isClosingLabel(label)) out.closingMinor = figure ?? out.closingMinor;
      continue;
    }
    // Con fecha, un total o el saldo del día solo lo son si repiten lo de arriba.
    if (day !== null && (isDatedTotalLabel(label) || isDayBalanceLabel(label))) {
      const columns = [...(amount.mode === 'split' ? [amount.inColumn, amount.outColumn] : [amount.column]), ...(layout.balance === null ? [] : [layout.balance])];
      const stated = columns.map((c) => money(row[c])).flatMap((r) => (r.ok && r.value !== 0 ? [r.value] : []));
      // Un «Total» a secas puede ser una gasolinera que cobró lo mismo que la fila de antes; «Total del periodo», no.
      if (repeatsAbove(stated, out.lines, out.openingMinor, at, isBareTotalLabel(label) ? 2 : 1)) continue;
    }
    if (day === null) {
      // Títulos, pies y notas sin fecha ni monto no son un problema; un monto sin fecha sí.
      if (problem !== null || (value !== null && value !== 0)) skip('no_date');
      continue;
    }
    if (problem !== null) skip(problem);
    else if (value === null || value === 0) skip('no_amount');
    else {
      const description = joinText(layout.description.map((c) => cleanText(texts[c] ?? '', 200)));
      out.lines.push({ date: day, amountMinor: value, description, reference: layout.reference === null ? '' : (texts[layout.reference] ?? '').trim(), bankId: null, balanceMinor, ...page });
    }
  }
  return out;
}

/** Aplica el origen del signo. Devuelve cuántos quedaron decididos solo por las palabras. */
export function applySigns(lines: ParsedLine[], signs: SignSource, openingMinor: Minor | null): number {
  if (signs === 'inverted') for (const l of lines) l.amountMinor = -l.amountMinor || 0;
  if (signs !== 'by_balance' && signs !== 'by_words') return 0;
  const backwards = isNewestFirst(lines);
  let guessed = 0;
  lines.forEach((l, i) => {
    const size = Math.abs(l.amountMinor);
    const older = lines[backwards ? i + 1 : i - 1];
    const before = older === undefined ? openingMinor : older.balanceMinor;
    const moved = signs === 'by_balance' && before !== null && l.balanceMinor !== null ? l.balanceMinor - before : null;
    if (moved !== null && Math.abs(moved) === size) l.amountMinor = moved;
    else {
      const word = signFromWords(l.description);
      l.amountMinor = word < 0 ? -size : size;
      guessed += 1;
    }
  });
  return guessed;
}

/** Cómo hay que tomar los signos para que cuadre el saldo; sin saldo, por si el archivo no trae ninguno. */
export function guessSigns(lines: readonly ParsedLine[], explicit: boolean): SignSource {
  const chain = chainOf(lines, isNewestFirst(lines));
  if (chain.flipped > 0 || chain.fits > 0) {
    // Con dos columnas o con letra, un saldo al revés significa columnas cambiadas; con montos sin signo, que hay que
    // leer cada uno del saldo.
    if (chain.flipped === 0) return 'as_is';
    if (chain.fits === 0) return 'inverted';
    return explicit || lines.some((l) => l.amountMinor < 0) ? (chain.flipped > chain.fits ? 'inverted' : 'as_is') : 'by_balance';
  }
  if (explicit || lines.length < 2 || lines.some((l) => l.amountMinor < 0)) return 'as_is';
  // Todo positivo y sin nada que lo distinga: si las palabras hablan de salidas, no son entradas.
  return lines.some((l) => signFromWords(l.description) < 0) ? 'by_words' : 'as_is';
}

/** Lo que falte del mapeo se deduce; una columna con oficio no hace además otro. */
function layoutOf(rows: Rows, given: Partial<StatementLayout> | undefined, today: IsoDate): StatementLayout {
  const guess = guessLayout(rows, today);
  if (given === undefined) return guess;
  const out = { ...guess, ...given };
  const { date, amount } = out;
  const used = new Set([date?.column, ...(amount === null ? [] : amount.mode === 'split' ? [amount.inColumn, amount.outColumn] : [amount.column, amount.mode === 'with_type' ? amount.typeColumn : undefined])]);
  const free = (column: number | null) => (column !== null && (used.has(column) || given.description?.includes(column) === true) ? null : column);
  return { ...out, description: out.description.filter((c) => !used.has(c)), reference: given.reference ?? free(out.reference), balance: given.balance ?? free(out.balance) };
}

/** Sin saldo en cada línea, los dos saldos también lo dicen: si solo cuadran restando, los signos van al revés. */
function runsBackwards(lines: readonly ParsedLine[], opening: Minor | null, closing: Minor | null): boolean {
  if (opening === null || closing === null || lines.some((l) => l.balanceMinor !== null)) return false;
  const sum = lines.reduce((n, l) => n + l.amountMinor, 0);
  return sum !== 0 && opening - sum === closing;
}

export function readTable(rows: Rows, ctx: ReadContext, opts: { source: 'csv' | 'xlsx' | 'text'; layout?: Partial<StatementLayout> | undefined; delimiter?: string; pages?: readonly number[] | undefined }): RawStatement {
  if (rows.length > MAX_STATEMENT_ROWS) throw fileInvalid('too_many_lines', { max: MAX_STATEMENT_ROWS });
  const layout = layoutOf(rows, opts.layout, ctx.today);
  const read = readRows(rows, layout, ctx, opts.pages);
  let signs = opts.layout?.signs ?? guessSigns(read.lines, layout.amount !== null && layout.amount.mode !== 'signed');
  const start = layout.headerRow === null ? 0 : layout.headerRow + 1;
  const preamble = rows.slice(0, layout.headerRow ?? 0).map((r) => r.map(cellToText).filter((t) => t.trim() !== ''));
  let number: string | null = null;
  let { openingMinor, closingMinor } = read;
  for (const cells of preamble) {
    const text = cells.join(' ');
    number ??= accountNumberIn(text);
    const figure = () => {
      const r = parseAmountCell(cells.at(-1), layout.amountLocale, ctx.currency);
      return cells.length > 1 && r.ok ? r.value : null;
    };
    if (isOpeningLabel(text)) openingMinor ??= figure();
    else if (isClosingLabel(text)) closingMinor ??= figure();
  }
  if (opts.layout?.signs === undefined && signs === 'as_is' && runsBackwards(read.lines, openingMinor, closingMinor)) signs = 'inverted';
  const guessedSigns = applySigns(read.lines, signs, openingMinor);
  const missing: Array<'date' | 'amount'> = [...(layout.date === null ? (['date'] as const) : []), ...(layout.amount === null ? (['amount'] as const) : [])];
  const notes: StatementNote[] = missing.length === 0 ? [] : [{ code: 'columns_unknown', missing }];
  let width = 0;
  for (const r of rows.slice(0, start + 200)) if (r.length > width) width = r.length;
  const headerCells = layout.headerRow === null ? [] : rows[layout.headerRow]!;
  return {
    format: opts.source,
    account: { number },
    openingMinor,
    closingMinor,
    lines: read.lines,
    skipped: read.skipped,
    skippedCount: read.skippedCount,
    guessedSigns,
    notes,
    ...(opts.pages === undefined ? {} : { paper: true }),
    table: {
      headers: Array.from({ length: width }, (_, i) => cleanText(cellToText(headerCells[i]), 80)),
      sample: rows.slice(start, start + 8).map((r) => Array.from({ length: width }, (_, i) => cleanText(cellToText(r[i]), 120))),
      rowCount: rows.length - start,
      layout: { ...layout, delimiter: opts.delimiter ?? null, signs },
    },
  };
}
