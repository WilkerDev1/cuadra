// Un estado de cuenta en PDF → las filas de sus tablas. Un PDF no trae tablas: trae trozos de texto con su sitio en la
// hoja, a veces renglón a renglón y a veces columna a columna. Aquí se vuelven a poner en renglones y en columnas, y lo
// que sale lo lee `table.ts` como cualquier hoja: qué es cada columna, el signo y las fechas se deciden allí.
//
// Puro: el PDF lo abre `app/data/pdf.ts`. Las cabeceras se reconocen por sus palabras; un monto va a la columna sobre la
// que cae su borde derecho, y un texto, a la que empieza donde él.
import { addDays } from '../dates';
import { currencyIn, parseDateCell } from '../tabular/cells';
import { normalizeSearch } from '../text';
import type { IsoDate } from '../types';
import { headerKind, type HeaderKind } from './table';
import { accountNumberIn, isClosingLabel, isOpeningLabel, isSummaryLabel } from './words';

/** Un trozo de texto y su sitio, en puntos: `x` desde la izquierda e `y` desde arriba, en su línea base. */
export interface PdfText {
  text: string;
  x: number;
  y: number;
  width: number;
  /** Alto de la letra. */
  height: number;
}

/** Las filas de una tabla, con su cabecera y lo que la precede, y en qué página estaba cada una (desde 1). */
export interface PdfTable {
  /** La moneda que nombra el papel para esta tabla, o null si no la dice. */
  currency: string | null;
  rows: string[][];
  pages: number[];
  /** El papel es de una tarjeta de crédito: trae pago mínimo, límite de crédito o cosas así. */
  card?: true;
}

interface Line {
  page: number;
  y: number;
  height: number;
  items: PdfText[];
}
interface Column {
  name: string;
  kind: HeaderKind | 'currency';
  left: number;
  right: number;
  /** Dónde empiezan de verdad sus textos. */
  start: number;
}
interface Section {
  columns: Column[];
  currency: string | null;
  account: string | null;
  before: Line[];
  /** `shift`: lo que esa página está corrida respecto a la primera cabecera. */
  body: Array<{ line: Line; shift: number }>;
}
interface Row {
  page: number;
  cells: string[];
  /** La moneda que la fila escribe delante de sus cifras («US$ 25.00»). */
  currency?: string | null;
}

// ── Qué es cada trozo ────────────────────────────────────────────────────────────────

const SYMBOL = String.raw`(?:RD\$|US\$|\$|€|£|DOP|USD|EUR|RD)`;
const MARK = String.raw`(?:[+\-−]|CR|DB|DR|DEB)\.?`;
const FIGURE = String.raw`\(?[+\-−]?\s?${SYMBOL}?\s?[+\-−]?\s?(?:\d{1,3}(?:[.,']\d{3})+|\d+)[.,]\d{2}\)?(?:\s?${MARK})?`;
const MONEY = new RegExp(`^${FIGURE}$`, 'i');
/** Una cifra sin céntimos: solo es un monto si cae en la columna de los montos. */
const WHOLE = new RegExp(String.raw`^\(?[+\-−]?\s?${SYMBOL}?\s?[+\-−]?\s?\d[\d.,']*\)?(?:\s?${MARK})?$`, 'i');
const TAIL_MONEY = new RegExp(String.raw`^(.*\S)[\s:.]+(${FIGURE})$`, 'i');
const ONLY_SYMBOL = new RegExp(`^(?:${SYMBOL}|[+\\-−(])$`, 'i');
const ONLY_MARK = new RegExp(String.raw`^(?:\)|${MARK})$`, 'i');
const SUFFIX = new RegExp(String.raw`\s?${MARK}$`, 'i');

const MONTH = 'ene(?:ro)?|jan(?:uary)?|feb(?:rero|ruary)?|mar(?:zo|ch)?|abr(?:il)?|apr(?:il)?|may(?:o)?|jun(?:io|e)?|jul(?:io|y)?|ago(?:sto)?|aug(?:ust)?|sept?(?:iembre|ember)?|set(?:iembre)?|oct(?:ubre|ober)?|nov(?:iembre|ember)?|dic(?:iembre)?|dec(?:ember)?';
const NUMERIC_DATE = String.raw`\d{1,2}[/\-.]\d{1,2}[/\-.](?:\d{4}|\d{2})|\d{4}[/\-.]\d{1,2}[/\-.]\d{1,2}`;
const WORD_DATE = String.raw`\d{1,2}[\s/\-.]+(?:de\s+)?(?:${MONTH})\.?[\s/\-.,]+(?:del?\s+)?(?:\d{4}|\d{2})|(?:${MONTH})\.?\s+\d{1,2},?\s+\d{4}`;
const FULL_DATE = new RegExp(`^(?:${NUMERIC_DATE}|${WORD_DATE})$`, 'i');
/** «15/11», «15 NOV», «NOV 15»: el año lo dice el papel en otro sitio. */
const SHORT_DATE = new RegExp(String.raw`^(?:\d{1,2}[/\-]\d{1,2}|\d{1,2}[\s/\-.]*(?:${MONTH})\.?|(?:${MONTH})\.?\s+\d{1,2})$`, 'i');
const LEADING_DATE = new RegExp(String.raw`^(${NUMERIC_DATE}|${WORD_DATE}|\d{1,2}[/\-]\d{1,2}|\d{1,2}[\s/\-](?:${MONTH})\.?)\s+(\S.*)$`, 'i');
const ANY_DATE = new RegExp(String.raw`(?<!\d)(?:${NUMERIC_DATE}|${WORD_DATE})(?!\d)`, 'gi');

const isFullDate = (s: string): boolean => FULL_DATE.test(s) && (parseDateCell(s, 'dd/MM/yyyy') !== null || parseDateCell(s, 'MM/dd/yyyy') !== null);
const isDate = (s: string): boolean => isFullDate(s) || SHORT_DATE.test(s);
const isMoney = (s: string): boolean => MONEY.test(s);

const right = (p: PdfText): number => p.x + p.width;
/** El borde de la cifra, sin el «CR» o el «-» que algunas llevan detrás. */
const figureRight = (p: PdfText): number => {
  const mark = SUFFIX.exec(p.text);
  return mark === null || !/\d/.test(p.text.slice(0, mark.index)) ? right(p) : p.x + (p.width * mark.index) / p.text.length;
};
const overlap = (a: { left: number; right: number }, b: { left: number; right: number }): number => Math.min(a.right, b.right) - Math.max(a.left, b.left);

/** Parte un trozo por el carácter `at`, repartiendo el ancho por letras. */
function cut(p: PdfText, at: number, from: number): [PdfText, PdfText] {
  const each = p.width / p.text.length;
  return [
    { ...p, text: p.text.slice(0, at).trimEnd(), width: each * p.text.slice(0, at).trimEnd().length },
    { ...p, text: p.text.slice(from), x: p.x + each * from, width: each * (p.text.length - from) },
  ];
}

// ── Renglones ────────────────────────────────────────────────────────────────────────

/** Los trozos de una página en renglones. Un renglón puede venir con sus cifras un pelo más abajo que su texto. */
function linesOf(page: readonly PdfText[], number: number): Line[] {
  const items: PdfText[] = [];
  for (const raw of page) {
    if (raw.text.trim() === '' || !Number.isFinite(raw.x + raw.y + raw.width)) continue;
    // Un renglón entero en un solo trozo, con sus columnas separadas por espacios.
    const each = raw.width / raw.text.length;
    for (const m of raw.text.matchAll(/\S+(?:\s\S+)*/g)) {
      items.push({ text: m[0].replace(/\s/g, ' '), x: raw.x + each * m.index, y: raw.y, width: each * m[0].length, height: raw.height > 0 ? raw.height : 8 });
    }
  }
  items.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines: Line[] = [];
  for (const item of items) {
    const last = lines.at(-1);
    if (last !== undefined && item.y - last.y <= Math.max(1.5, 0.35 * Math.min(last.height, item.height))) {
      last.items.push(item);
      last.height = Math.max(last.height, item.height);
    } else lines.push({ page: number, y: item.y, height: item.height, items: [item] });
  }
  for (const line of lines) line.items.sort((a, b) => a.x - b.x);
  return lines;
}

/** Junta lo que es una misma cosa: letras sueltas, palabras, un símbolo y su cifra. `stops`: donde empieza una columna. */
function piecesOf(line: Line, stops: readonly number[] = []): PdfText[] {
  const out: PdfText[] = [];
  for (const item of line.items) {
    const last = out.at(-1);
    if (last !== undefined) {
      const gap = item.x - right(last);
      const h = Math.min(last.height, item.height);
      const join = (space: string): void => {
        last.text += space + item.text;
        last.width = Math.max(right(last), right(item)) - last.x;
        last.height = Math.max(last.height, item.height);
      };
      if (gap < 0.1 * h) {
        join('');
        continue;
      }
      const figure = (ONLY_SYMBOL.test(last.text) && WHOLE.test(item.text)) || (ONLY_MARK.test(item.text) && isMoney(last.text));
      if (figure && gap < 2 * h) {
        join(' ');
        continue;
      }
      const whole = isMoney(last.text) || isMoney(item.text) || isFullDate(last.text) || stops.some((s) => Math.abs(s - item.x) < 2 && Math.abs(s - last.x) > 2);
      if (!whole && gap < 0.6 * h) {
        join(' ');
        continue;
      }
    }
    out.push({ ...item });
  }
  return out;
}

const textOf = (line: Line): string => piecesOf(line).map((p) => p.text).join(' ');

/** Los renglones de una hoja, cada uno con sus trozos ya juntos. Lo usa quien lee un PDF que no es una tabla. */
export const textLines = (page: readonly PdfText[]): Array<{ height: number; pieces: PdfText[] }> => linesOf(page, 1).map((line) => ({ height: line.height, pieces: piecesOf(line) }));

// ── Cabeceras ────────────────────────────────────────────────────────────────────────

/** «Fecha de corte · Límite · Pago mínimo» es el resumen de una tarjeta, no la cabecera de una tabla. */
const NOT_A_HEADER = /(?<![a-z])(?:limite|corte|vencimiento|vence|disponible|minimo|vencido|limit|due|desde|hasta)(?![a-z])/;
const CURRENCY_HEADER = /^(?:moneda|divisa|currency|mon)\.?$/;

function kindOf(name: string): Column['kind'] {
  const s = normalizeSearch(name);
  if (CURRENCY_HEADER.test(s)) return 'currency';
  const kind = headerKind(name);
  // «RD$» y «US$» a secas encima de los montos.
  return kind ?? (new RegExp(`^${SYMBOL}$`, 'i').test(name.trim()) || /^(?:en )?(?:pesos|dolares|euros)$/.test(s) ? 'amount' : null);
}
const isMoneyColumn = (c: Pick<Column, 'kind'>): boolean => c.kind === 'amount' || c.kind === 'debit' || c.kind === 'credit' || c.kind === 'balance';

function headerOf(line: Line): Column[] | null {
  const pieces = piecesOf(line);
  if (pieces.length < 2 || pieces.some((p) => isDate(p.text) || isMoney(p.text) || p.text.length > 40)) return null;
  if (pieces.some((p) => NOT_A_HEADER.test(normalizeSearch(p.text)))) return null;
  return pieces.map((p) => ({ name: p.text, kind: kindOf(p.text), left: p.x, right: right(p), start: p.x }));
}
const isHeader = (columns: readonly Column[]): boolean => {
  const kinds = new Set(columns.map((c) => c.kind).filter((k) => k !== null));
  return kinds.has('date') && kinds.size >= 2 && (columns.some(isMoneyColumn) || kinds.size >= 3);
};

/** La otra mitad de una cabecera en dos renglones («Fecha / valor», «Monto / RD$ · US$»). */
function stack(columns: Column[], line: Line | undefined, near: Line, above: boolean): boolean {
  if (line === undefined || line.page !== near.page || Math.abs(line.y - near.y) > 1.7 * near.height) return false;
  const other = headerOf(line) ?? (line.items.length > 0 ? piecesOf(line).map((p) => ({ name: p.text, kind: kindOf(p.text), left: p.x, right: right(p), start: p.x })) : []);
  if (other.some((c) => isDate(c.name) || isMoney(c.name) || c.name.length > 14)) return false;
  const known = other.filter((c) => c.kind !== null).length;
  const over = other.map((o) => columns.findIndex((c) => overlap(c, o) > 0));
  if (other.length === 0 || (known === 0 && over.some((n) => n < 0)) || new Set(over.filter((n) => n >= 0)).size !== over.filter((n) => n >= 0).length) return false;
  other.forEach((o, i) => {
    const c = columns[over[i]!];
    if (c === undefined) columns.push(o);
    else {
      c.name = above ? `${o.name} ${c.name}` : `${c.name} ${o.name}`;
      c.kind = kindOf(c.name) ?? c.kind;
      c.left = Math.min(c.left, o.left);
      c.right = Math.max(c.right, o.right);
      c.start = c.left;
    }
  });
  columns.sort((a, b) => a.left - b.left);
  return true;
}

// ── Tramos: una tabla por cuenta y moneda ────────────────────────────────────────────

const SECTION = /(?<![a-z])(?:movimientos?|transacciones|consumos|compras|operaciones|cuenta|detalle|tarjeta|estado)(?![a-z])/;
const signature = (columns: readonly Column[]): string => columns.map((c) => `${c.kind ?? ''}:${isMoneyColumn(c) ? (currencyIn(c.name) ?? '') : ''}`).join('|');

function sectionsOf(lines: readonly Line[]): { sections: Section[]; loose: Line[] } {
  const sections: Section[] = [];
  let loose: Line[] = [];
  let shift = 0;
  const open = (columns: Column[], before: Line[], last: Section | undefined) => {
    const heading = before.map(textOf);
    const named = [...new Set(heading.map(currencyIn).filter((c) => c !== null))];
    // La última línea que la nombra es la que titula la tabla.
    const titled = heading.map((t) => (SECTION.test(normalizeSearch(t)) ? currencyIn(t) : null)).filter((c) => c !== null).at(-1);
    const account = heading.map(accountNumberIn).filter((a) => a !== null).at(-1) ?? null;
    sections.push({ columns, currency: (named.length === 1 ? named[0] : titled) ?? (last === undefined ? null : last.currency), account: account ?? last?.account ?? null, before, body: [] });
    shift = 0;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    const section = sections.at(-1);
    const columns = headerOf(line);
    if (columns !== null && isHeader(columns)) {
      const above = stack(columns, lines[i - 1], line, true);
      if (stack(columns, lines[i + 1], line, false)) i += 1;
      // Lo que iba suelto entre la última fila y esta cabecera puede ser el título de otra cuenta.
      const tail: Line[] = [];
      if (section === undefined) {
        open(columns, above ? loose.slice(0, -1) : loose, undefined);
        loose = [];
        continue;
      }
      if (above) section.body.pop();
      while (section.body.length > 0) {
        const { line: l } = section.body.at(-1)!;
        const pieces = piecesOf(l);
        if (pieces.some((p) => isMoney(p.text)) || (pieces.some((p) => isDate(p.text)) && l.page !== line.page)) break;
        tail.unshift(l);
        section.body.pop();
      }
      const titles = tail.map(textOf);
      const currency = titles.map((t) => (SECTION.test(normalizeSearch(t)) ? currencyIn(t) : null)).filter((c) => c !== null).at(-1) ?? null;
      const account = titles.map(accountNumberIn).filter((a) => a !== null).at(-1) ?? null;
      const other = (currency !== null && section.currency !== null && currency !== section.currency) || (account !== null && section.account !== null && account !== section.account);
      if (other || signature(columns) !== signature(section.columns)) open(columns, tail, section);
      else {
        for (const l of tail) section.body.push({ line: l, shift });
        shift = columns[0]!.left - section.columns[0]!.left;
      }
      continue;
    }
    if (section === undefined) {
      loose.push(line);
      continue;
    }
    // «Transacciones en US$» sin repetir la cabecera.
    const text = textOf(line);
    const named = currencyIn(text);
    if (named !== null && section.currency !== null && named !== section.currency && SECTION.test(normalizeSearch(text)) && !piecesOf(line).some((p) => isDate(p.text) || isMoney(p.text))) {
      open(section.columns.map((c) => ({ ...c })), [line], section);
      continue;
    }
    section.body.push({ line, shift });
  }
  return { sections, loose };
}

/** Sin una cabecera que se reconozca: la fecha a la izquierda, los montos por su borde y en medio el texto. */
function sectionWithoutHeader(lines: readonly Line[]): Section | null {
  const rows = lines.map((line) => ({ line, pieces: line.items.length === 0 ? [] : peel(piecesOf(line), null) }));
  const data = rows.filter(({ pieces }) => pieces.length >= 2 && isDate(pieces[0]!.text) && pieces.some((p) => isMoney(p.text)));
  if (data.length < 2) return null;
  const first = data[0]!.line;
  const figures = clustersOf(data.flatMap(({ pieces }) => pieces.filter((p) => isMoney(p.text)).map((p) => ({ at: figureRight(p), left: p.x, right: figureRight(p) }))), 5).filter((c) => c.count > data.length * 0.05);
  const column = (name: string, kind: Column['kind'], left: number, end: number): Column => ({ name, kind, left, right: end, start: left });
  const dates = data.map(({ pieces }) => pieces[0]!);
  const dateRight = Math.max(...dates.map(right));
  const textLeft = Math.min(...data.flatMap(({ pieces }) => pieces.slice(1).filter((p) => !isMoney(p.text) && !isDate(p.text)).map((p) => p.x)), figures[0]!.left);
  const both = data.some(({ pieces }) => pieces.filter((p) => isMoney(p.text)).length >= 2);
  const names: Array<[string, Column['kind']]> =
    figures.length === 1 ? [['Monto', 'amount']]
    : figures.length === 2 ? (both ? [['Monto', 'amount'], ['Saldo', 'balance']] : [['Débito', 'debit'], ['Crédito', 'credit']])
    : [['Débito', 'debit'], ['Crédito', 'credit'], ['Saldo', 'balance']];
  const at = lines.indexOf(first);
  const before = lines.slice(0, at);
  const named = [...new Set(before.map(textOf).map(currencyIn).filter((c) => c !== null))];
  return {
    columns: [column('Fecha', 'date', Math.min(...dates.map((p) => p.x)), dateRight), column('Descripción', 'description', textLeft, textLeft + 1), ...figures.slice(0, names.length).map((f, i) => column(names[i]![0], names[i]![1], f.left, f.right))],
    currency: named.length === 1 ? named[0]! : null,
    account: null,
    before,
    body: lines.slice(at).map((line) => ({ line, shift: 0 })),
  };
}

// ── Columnas ─────────────────────────────────────────────────────────────────────────

interface Cluster {
  at: number;
  left: number;
  right: number;
  count: number;
}
function clustersOf(edges: ReadonlyArray<{ at: number; left: number; right: number }>, tolerance: number): Cluster[] {
  const out: Cluster[] = [];
  for (const e of [...edges].sort((a, b) => a.at - b.at)) {
    const last = out.at(-1);
    if (last !== undefined && e.at - last.at <= tolerance) {
      last.at = e.at;
      last.left = Math.min(last.left, e.left);
      last.right = Math.max(last.right, e.right);
      last.count += 1;
    } else out.push({ ...e, count: 1 });
  }
  return out;
}

/** Cada grupo de trozos alineados, a la cabecera que tiene encima; si dos caen en la misma y hay tantos como cabeceras, por orden. */
function toColumns(clusters: readonly Cluster[], columns: readonly Column[]): number[] {
  const found = clusters.map((g) => {
    let best = 0;
    let most = -Infinity;
    columns.forEach((c, i) => {
      const shared = overlap(c, g);
      if (shared > most) [best, most] = [i, shared];
    });
    return best;
  });
  return new Set(found).size < clusters.length && clusters.length === columns.length ? clusters.map((_, i) => i) : found;
}

/** Separa lo que vino en un solo trozo: la fecha pegada a su texto, el texto pegado a su monto. `edges`: los bordes de los montos. */
function peel(pieces: PdfText[], edges: readonly number[] | null): PdfText[] {
  const out: PdfText[] = [];
  pieces.forEach((piece, i) => {
    let rest = piece;
    const date = i === 0 && !isDate(piece.text) ? LEADING_DATE.exec(piece.text) : null;
    if (date !== null && !isMoney(piece.text)) {
      const [head, tail] = cut(piece, date[1]!.length, piece.text.length - date[2]!.length);
      out.push(head);
      rest = tail;
    }
    const tails: PdfText[] = [];
    for (let m = TAIL_MONEY.exec(rest.text); m !== null && !isMoney(rest.text); m = TAIL_MONEY.exec(rest.text)) {
      const [head, tail] = cut(rest, m[1]!.length, rest.text.length - m[2]!.length);
      // Un monto dentro del concepto («cuota de 1,500.00») no es el del movimiento.
      if (edges !== null && !edges.some((e) => Math.abs(e - figureRight(tail)) < 8)) break;
      tails.unshift(tail);
      rest = head;
    }
    out.push(rest, ...tails);
  });
  return out;
}

interface Placed {
  line: Line;
  pieces: PdfText[];
}

function rowsOf(section: Section, year: (short: string) => string): { rows: Row[]; columns: Column[] } {
  const columns = section.columns.map((c) => ({ ...c }));
  // «VALOR» puede ser un monto o la fecha valor: lo dice lo que tiene debajo.
  const inBody = section.body.flatMap(({ line, shift }) => line.items.map((p) => ({ date: isDate(p.text), left: p.x - shift, right: right(p) - shift }))).filter((p) => p.date);
  for (const c of columns) {
    if (!isMoneyColumn(c) || inBody.filter((p) => overlap(c, p) > 0).length * 2 < section.body.length * 0.5) continue;
    Object.assign(c, { kind: 'date', name: `Fecha ${c.name.toLowerCase()}` });
  }
  const texts = () => columns.filter((c) => !isMoneyColumn(c) && c.kind !== 'date');
  if (texts().length === 0) {
    const last = columns.filter((c) => c.kind === 'date').at(-1)!;
    columns.push({ name: 'Descripción', kind: 'description', left: last.right + 1, right: last.right + 2, start: last.right + 1 });
    columns.sort((a, b) => a.left - b.left);
  }
  const money = columns.filter(isMoneyColumn);
  const dates = columns.filter((c) => c.kind === 'date');
  const written = texts();
  const stops = written.map((c) => c.left);
  const placed: Placed[] = section.body.map(({ line, shift }) => ({ line, pieces: piecesOf({ ...line, items: shift === 0 ? line.items : line.items.map((p) => ({ ...p, x: p.x - shift })) }, stops) }));

  const height = placed[0]?.line.height ?? 8;
  const figure = (p: PdfText) => ({ at: figureRight(p), left: p.x, right: figureRight(p) });
  const alone = placed.flatMap(({ pieces }) => pieces.filter((p) => isMoney(p.text)));
  const edges = alone.length > 0 ? clustersOf(alone.map(figure), 0.7 * height).map((c) => c.at) : null;
  for (const p of placed) p.pieces = peel(p.pieces, edges);

  const figures = clustersOf(placed.flatMap(({ pieces }) => (pieces.some((p) => isDate(p.text)) ? pieces.filter((p) => isMoney(p.text)).map(figure) : [])), 0.7 * height);
  const figureColumn = money.length === 0 ? [] : toColumns(figures, money);
  const moneyAt = (p: PdfText): Column | undefined => {
    const at = figureRight(p);
    let best = -1;
    figures.forEach((g, i) => {
      if (best < 0 || Math.abs(g.right - at) < Math.abs(figures[best]!.right - at)) best = i;
    });
    if (best >= 0 && Math.abs(figures[best]!.right - at) <= 2 * height) return money[figureColumn[best]!];
    return money[toColumns([{ ...figure(p), count: 1 }], money)[0] ?? 0];
  };

  // Dónde empieza de verdad cada columna de texto: una cabecera centrada no lo dice.
  const dated = placed.filter(({ pieces }) => pieces.some((p) => isDate(p.text)));
  const starts = clustersOf(dated.flatMap(({ pieces }) => pieces.filter((p) => !isDate(p.text) && !isMoney(p.text)).map((p) => ({ at: p.x, left: p.x, right: right(p) }))), 2).filter((c) => c.count >= dated.length * 0.3);
  toColumns(starts, written).forEach((n, i) => {
    const c = written[n]!;
    c.start = c.start === c.left ? starts[i]!.left : Math.min(c.start, starts[i]!.left);
  });
  const textAt = (p: PdfText): Column => {
    const exact = written.find((c) => Math.abs(c.start - p.x) <= 3);
    if (exact !== undefined) return exact;
    const under = written.filter((c) => overlap(c, { left: p.x, right: right(p) }) > 0);
    if (under.length === 1 && under[0]!.kind !== 'description') return under[0]!;
    return written.filter((c) => c.start <= p.x + 3).at(-1) ?? written[0]!;
  };

  const place = (pieces: readonly PdfText[]): string[] => {
    const cells = columns.map(() => '');
    const add = (c: Column, text: string): void => {
      const i = columns.indexOf(c);
      cells[i] = cells[i] === '' ? text : `${cells[i]} ${text}`;
    };
    const empty = (c: Column | undefined): c is Column => c !== undefined && cells[columns.indexOf(c)] === '';
    for (const p of pieces) {
      const box = { left: p.x, right: right(p) };
      if (isDate(p.text)) {
        const near = [...dates].sort((a, b) => overlap(b, box) - overlap(a, box))[0]!;
        if (empty(near) && overlap(near, box) > -30) {
          add(near, isFullDate(p.text) ? p.text : year(p.text));
          continue;
        }
      }
      const looks = isMoney(p.text) || (WHOLE.test(p.text) && figures.some((g) => Math.abs(g.right - figureRight(p)) < 3));
      const at = looks ? moneyAt(p) : undefined;
      if (empty(at)) add(at, p.text);
      else add(textAt(p), p.text);
    }
    return cells;
  };

  const dateAt = columns.indexOf(dates[0]!);
  const isDated = (cells: readonly string[]) => cells[dateAt] !== '';
  const hasFigure = (cells: readonly string[]) => money.some((c) => cells[columns.indexOf(c)] !== '');
  const describes = columns.indexOf(written.find((c) => c.kind === 'description') ?? written.at(-1)!);
  const figureAt = columns.indexOf(money.find((c) => c.kind === 'balance') ?? money.at(-1) ?? columns[0]!);

  const rows: Row[] = [];
  let previous: Line | null = null;
  let waiting: string[] | null = null;
  const append = (cells: string[], extra: readonly string[], front = false): void => {
    extra.forEach((text, i) => {
      if (text === '') return;
      const to = columns[i]!.kind === 'reference' && cells[i] !== '' ? describes : i;
      cells[to] = cells[to] === '' ? text : front ? `${text} ${cells[to]}` : `${cells[to]} ${text}`;
    });
  };
  for (let i = 0; i < placed.length; i++) {
    const { line, pieces } = placed[i]!;
    const labels = pairsOf(pieces, placed[i + 1]?.pieces ?? null).filter((p) => isOpeningLabel(p.label) || isClosingLabel(p.label));
    if (labels.length > 0 && !isDate(pieces[0]!.text)) {
      for (const { label, value } of labels) {
        const cells = columns.map(() => '');
        cells[describes] = label;
        cells[figureAt] = value;
        rows.push({ page: line.page, cells });
      }
      previous = null;
      continue;
    }
    const cells = place(pieces);
    const last = rows.at(-1);
    const close = (a: Line | null | undefined): number => (a == null || a.page !== line.page ? Infinity : Math.abs(line.y - a.y) / Math.max(a.height, line.height));
    if (isDated(cells)) {
      if (waiting !== null) append(cells, waiting, true);
      waiting = null;
      rows.push({ page: line.page, cells });
      previous = line;
      continue;
    }
    if (hasFigure(cells)) {
      // La fecha y el concepto arriba, los montos en el renglón de abajo.
      if (previous !== null && last !== undefined && close(previous) <= 2.2 && !hasFigure(last.cells) && !isSummaryLabel(cells[describes] ?? '')) append(last.cells, cells);
      else rows.push({ page: line.page, cells });
      previous = null;
      continue;
    }
    // Solo texto: sigue el concepto de la fila de arriba, o es el principio del de abajo. Lo demás son títulos y pies.
    const inside = pieces.every((p) => p.x >= columns[describes]!.start - 3) || pieces.every((p) => written.some((c) => Math.abs(c.start - p.x) <= 3 && c.left > dates[0]!.left));
    const next = placed[i + 1];
    const up = close(previous);
    const down = next !== undefined && isDate(next.pieces[0]!.text) ? close(next.line) : Infinity;
    if (inside && down <= 1.6 && down < 0.8 * up) {
      waiting ??= columns.map(() => '');
      append(waiting, cells);
    } else if (inside && last !== undefined && up <= 2.2) {
      append(last.cells, cells);
      previous = line;
    } else previous = null;
  }

  tidyFigures(rows, columns);
  return { rows, columns };
}

/** Las cifras sin su moneda. Si solo lo que abona lleva marca («1,500.00 CR»), lo que no la lleva es un cargo. */
function tidyFigures(rows: Row[], columns: readonly Column[]): void {
  // La marca de moneda de cada fila, antes de quitarla: la de lo que se movió y, si no la trae, la de su saldo.
  const marked = [...columns.keys()].filter((i) => isMoneyColumn(columns[i]!)).sort((a, b) => Number(columns[a]!.kind === 'balance') - Number(columns[b]!.kind === 'balance'));
  for (const r of rows) r.currency = marked.map((i) => currencyIn(r.cells[i]!)).find((c) => c !== null) ?? null;
  columns.forEach((c, i) => {
    if (!isMoneyColumn(c)) return;
    for (const r of rows) r.cells[i] = bare(r.cells[i]!);
    if (c.kind !== 'amount') return;
    const dated = rows.filter((r) => r.cells[i] !== '' && isDate(r.cells[columns.findIndex((x) => x.kind === 'date')]!));
    const credit = (s: string) => /\s?CR\.?$/i.test(s);
    if (!dated.some((r) => credit(r.cells[i]!)) || dated.every((r) => credit(r.cells[i]!)) || dated.some((r) => /^\(|[-−]|(?:DB|DR|DEB)\.?$/i.test(r.cells[i]!))) return;
    for (const r of dated) if (!credit(r.cells[i]!)) r.cells[i] = `-${r.cells[i]!}`;
  });
}
const bare = (figure: string): string => figure.replace(new RegExp(SYMBOL, 'i'), '').replace(/\s+/g, ' ').replace(/^([+\-−(]) /, '$1').trim();

// ── Saldos fuera de la tabla ─────────────────────────────────────────────────────────

interface Pair {
  label: string;
  value: string;
  currency: string | null;
}

/** «Balance anterior: RD$ 1,000.00», o las etiquetas en un renglón y sus cifras justo debajo. */
function pairsOf(pieces: readonly PdfText[], below: readonly PdfText[] | null): Pair[] {
  const out: Pair[] = [];
  let label = '';
  for (const p of pieces) {
    if (isMoney(p.text)) {
      if (label !== '') out.push({ label, value: p.text, currency: currencyIn(p.text) });
      continue;
    }
    const m = TAIL_MONEY.exec(p.text);
    if (m !== null) out.push({ label: (label = clean(m[1]!)), value: m[2]!, currency: currencyIn(m[2]!) });
    else label = clean(p.text);
  }
  if (out.length === 0 && below !== null && below.length > 0 && below.some((p) => isMoney(p.text)) && !isDate(below[0]!.text)) {
    for (const p of pieces) {
      const box = { left: p.x, right: right(p) };
      const value = below.filter((b) => isMoney(b.text)).sort((a, b) => overlap({ left: b.x, right: right(b) }, box) - overlap({ left: a.x, right: right(a) }, box))[0];
      if (value !== undefined && overlap({ left: value.x, right: right(value) }, box) > 0) out.push({ label: clean(p.text), value: value.text, currency: currencyIn(value.text) ?? currencyIn(p.text) });
    }
  }
  return out;
}
const clean = (label: string): string => label.replace(/[\s:.]+$/, '').replace(new RegExp(String.raw`\s*${SYMBOL}$`, 'i'), '').replace(/[\s:.]+$/, '');

// ── Año de las fechas cortas ─────────────────────────────────────────────────────────

/** El día en que cierra el papel: el que dice como corte; si no, donde acaba el periodo; si no, el último que nombra. */
function endOf(lines: readonly Line[], today: IsoDate): IsoDate {
  // Un papel no cierra mucho después de hoy: la vigencia de una tasa o un vencimiento no dicen nada de sus líneas.
  const latest = addDays(today, 45);
  const found: IsoDate[][] = [[], [], []];
  lines.forEach((line, i) => {
    const text = textOf(line);
    const before = i > 0 && lines[i - 1]!.page === line.page ? textOf(lines[i - 1]!) : '';
    for (const m of text.matchAll(ANY_DATE)) {
      const iso = parseDateCell(m[0], 'dd/MM/yyyy') ?? parseDateCell(m[0], 'MM/dd/yyyy');
      if (iso === null || iso > latest) continue;
      const lead = normalizeSearch(text.slice(Math.max(0, m.index - 24), m.index));
      const label = lead.trim() === '' ? normalizeSearch(before).slice(0, 24) : lead;
      found[CUT.test(label) ? 0 : UNTIL.test(label) ? 1 : 2]!.push(iso);
    }
  });
  return found.map((dates) => dates.sort().at(-1)).find((d) => d !== undefined) ?? today;
}
const CUT = /(?<![a-z])(?:corte|cierre|closing)[\s:]*$|^(?:fecha de )?corte/;
const UNTIL = /(?<![a-z])(?:hasta|al|a|to)[\s:]*$/;

function yearFor(end: IsoDate): (short: string) => string {
  return (short) => {
    const named = /[a-z]/i.test(short);
    const write = (year: number) => (named ? `${short.replace(/\.$/, '')} ${year}` : `${short}${short.includes('-') ? '-' : '/'}${year}`);
    const year = Number(end.slice(0, 4));
    const read = (y: number) => parseDateCell(write(y), 'dd/MM/yyyy') ?? parseDateCell(write(y), 'MM/dd/yyyy');
    // Un cargo de diciembre en el papel que cierra en enero es del año anterior.
    return (read(year) ?? '') > end ? write(year - 1) : write(year);
  };
}

// ── La entrada ───────────────────────────────────────────────────────────────────────

/** ¿Trae texto? Un papel escaneado es una foto dentro de un PDF. */
export const hasText = (pages: ReadonlyArray<readonly PdfText[]>): boolean => pages.reduce((n, p) => n + p.reduce((t, i) => t + i.text.trim().length, 0), 0) >= 20 * Math.min(pages.length, 3);

export function pdfTables(pages: ReadonlyArray<readonly PdfText[]>, today: IsoDate): PdfTable[] {
  const lines = pages.flatMap((p, i) => linesOf(p, i + 1));
  const found = sectionsOf(lines);
  let { sections } = found;
  if (sections.every((s) => s.body.length === 0)) sections = [];
  if (sections.length === 0) {
    const plain = sectionWithoutHeader(lines);
    if (plain !== null) sections = [plain];
  }
  if (sections.length === 0) return [];
  const year = yearFor(endOf(lines, today));
  const card = isCardPaper(sections.flatMap((s) => s.before));

  const tables: Array<{ account: string | null; currency: string | null; before: Row[]; columns: Column[]; rows: Row[] }> = [];
  for (const section of sections) {
    const { rows, columns } = rowsOf(section, year);
    const filled = columns.map((c, i) => !isMoneyColumn(c) || rows.some((r) => r.cells[i] !== ''));
    const inHeader = [...new Set(columns.filter((c, i) => isMoneyColumn(c) && filled[i]).map((c) => currencyIn(c.name)))];
    const currencyColumn = columns.findIndex((c) => c.kind === 'currency');
    const inRows = currencyColumn < 0 ? [] : [...new Set(rows.map((r) => currencyIn(r.cells[currencyColumn]!)).filter((c) => c !== null))];
    // Una tabla por moneda: dos columnas de montos («RD$» y «US$»), o lo que dice cada fila en su columna de moneda o delante
    // de su cifra. Lo que no la dice es de la que nombra el papel; si todas las líneas dicen la misma, de esa.
    const own = (r: Row): string | null => (currencyColumn >= 0 ? currencyIn(r.cells[currencyColumn]!) : inHeader[0] == null ? (r.currency ?? null) : null);
    const when = columns.findIndex((c) => c.kind === 'date');
    const dated = rows.filter((r) => isDate(r.cells[when] ?? ''));
    const fallback = inHeader[0] ?? (currencyColumn >= 0 ? inRows[0] : undefined) ?? section.currency ?? (dated.some((r) => own(r) === null) ? null : (dated.map(own)[0] ?? null));
    const saidBy = (r: Row): string | null => own(r) ?? fallback;
    const currencies = inHeader.length > 1 ? inHeader.filter((c) => c !== null) : rows.length > 0 ? [...new Set(rows.map(saidBy))] : [fallback];
    for (const currency of currencies) {
      const keep = columns.map((c, i) => filled[i] === true && (!isMoneyColumn(c) || currencies.length === 1 || inHeader.length < 2 || (currencyIn(c.name) ?? currency) === currency));
      const mine = rows.filter((r) => {
        if (currencies.length === 1) return true;
        if (inHeader.length < 2) return saidBy(r) === currency;
        return columns.some((c, i) => keep[i] && isMoneyColumn(c) && r.cells[i] !== '');
      });
      const pick = (cells: readonly string[]) => cells.filter((_, i) => keep[i]);
      const before = section.before.flatMap((line, i): Row[] => {
        const next = section.before[i + 1];
        const pairs = pairsOf(piecesOf(line), next !== undefined && next.page === line.page && next.y - line.y < 3 * line.height ? piecesOf(next) : null).filter((p) => p.currency === null || currency === null || p.currency === currency);
        return [{ page: line.page, cells: [textOf(line)] }, ...pairs.map((p) => ({ page: line.page, cells: [p.label, bare(p.value)] }))];
      });
      const table = { account: section.account, currency, before, columns: columns.filter((_, i) => keep[i]), rows: mine.map((r) => ({ page: r.page, cells: pick(r.cells) })) };
      const same = tables.find((t) => t.account === table.account && t.currency === table.currency);
      if (same === undefined) tables.push(table);
      else join(same, table);
    }
  }
  return tables
    .filter((t) => t.rows.length > 0)
    .map((t) => {
      const rows = [...t.before, { page: t.rows[0]!.page, cells: t.columns.map((c) => c.name) }, ...t.rows];
      return { currency: t.currency, rows: rows.map((r) => r.cells), pages: rows.map((r) => r.page), ...(card ? { card } : {}) };
    });
}

const CARD_SIGNS = [/pago minimo/, /limite de credito/, /fecha limite de pago/, /credito disponible/, /tarjeta (?:de credito|numero|no\b)/];
/** Dos señas de tarjeta en lo que precede a las tablas: una sola puede ser publicidad. */
function isCardPaper(preamble: readonly Line[]): boolean {
  const text = normalizeSearch(preamble.map(textOf).join(' '));
  return CARD_SIGNS.filter((sign) => sign.test(text)).length >= 2;
}

/** Dos tramos de la misma cuenta («Pagos» y «Compras») con columnas distintas: cada columna, a la que es lo mismo. */
function join(into: { columns: Column[]; rows: Row[] }, more: { columns: Column[]; rows: Row[]; before: Row[] }): void {
  const taken = new Set<number>();
  const to = more.columns.map((c) => {
    let at = into.columns.findIndex((x, i) => !taken.has(i) && x.kind === c.kind && (c.kind !== null || x.name === c.name));
    if (at < 0) {
      at = into.columns.push(c) - 1;
      for (const r of into.rows) r.cells.push('');
    }
    taken.add(at);
    return at;
  });
  for (const r of more.rows) {
    const cells = into.columns.map(() => '');
    r.cells.forEach((text, i) => (cells[to[i]!] = text));
    into.rows.push({ page: r.page, cells });
  }
}
