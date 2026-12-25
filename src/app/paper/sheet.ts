// Lo común de los papeles que se entregan: quién lo da, qué es, de quién es y una tabla que sigue en otra hoja si no cabe.
import { formatTaxId, guessTaxId, Money, type Currency, type IsoDate, type Issuer, type Minor } from '../../core';
import type { TFunction } from '../../i18n';
import { formatDate, getLocale } from '../../i18n/format';
import { MASK, maskedAmount } from '../../ui/domain/hidden';
import { textWidth, wrapText } from './metrics';
import { imageSize, PAGE, rule, text, type Mark } from './paper';

export interface PaperWords {
  t: TFunction;
  /** Con su símbolo: «RD$18,500.00». */
  money: (minor: Minor) => string;
  /** Sin él, para las columnas. */
  plain: (minor: Minor) => string;
  date: (iso: IsoDate) => string;
}

/** Las palabras del papel. En lo que se entrega los montos van siempre a la vista, también con «Esconder montos»; `masked`
 *  es para el papel que solo se mira en la pantalla. */
export function paperWords(t: PaperWords['t'], currency: Currency, masked = false): PaperWords {
  const plain = (minor: Minor) => (masked ? MASK : Money.format(minor, { locale: getLocale(), currency, display: 'none' }));
  const money = (minor: Minor) => (masked ? maskedAmount(currency) : Money.format(minor, { locale: getLocale(), currency }));
  return { t, plain, money, date: (iso) => formatDate(iso) };
}

export const MARGIN = 48;
export const LEFT = MARGIN;
export const RIGHT = PAGE.width - MARGIN;
/** Hasta dónde llega lo escrito; debajo van la nota al pie y el número de la hoja. */
export const BOTTOM = PAGE.height - 76;

export const documentOf = (value: string): string => {
  const known = guessTaxId(value);
  return known === null ? value : formatTaxId(known);
};

/** Una columna de renglones que baja. Devuelve la línea de base siguiente. */
export function stack(marks: Mark[], x: number, y: number, width: number, rows: ReadonlyArray<{ value: string; size?: number; bold?: boolean; soft?: boolean; align?: 'start' | 'end' }>): number {
  let at = y;
  for (const { value, size = 9, bold = false, soft = true, align = 'start' } of rows) {
    if (value.trim() === '') continue;
    for (const line of wrapText(value, width, size, bold)) {
      marks.push(text(x, at, line, { size, bold, align, ink: soft ? 'soft' : 'ink' }));
      at += size * 1.38;
    }
  }
  return at;
}

/** Arriba: el negocio a la izquierda; qué documento es y sus datos, a la derecha. Devuelve dónde sigue lo demás. */
export function letterhead(marks: Mark[], issuer: Issuer, words: PaperWords, doc: { title: string; facts: ReadonlyArray<readonly [label: string, value: string]> }): number {
  const { t } = words;
  let y = MARGIN;
  const size = issuer.logoDataUrl === null ? null : (imageSize(issuer.logoDataUrl) ?? { width: 1, height: 1 });
  if (issuer.logoDataUrl !== null && size !== null) {
    const scale = Math.min(150 / size.width, 54 / size.height);
    const [width, height] = [size.width * scale, size.height * scale];
    marks.push({ type: 'image', x: LEFT, y, width, height, src: issuer.logoDataUrl });
    y += height + 18;
  } else y += 13;
  const left = stack(marks, LEFT, y, 270, [
    { value: issuer.name, size: 15, bold: true, soft: false },
    { value: issuer.legalName === issuer.name ? '' : issuer.legalName },
    { value: issuer.taxId === '' ? '' : t('invoices.paper.rnc', { value: documentOf(issuer.taxId) }) },
    { value: issuer.address },
    { value: [issuer.phone, issuer.email].filter((x) => x !== '').join(' · ') },
  ]);
  marks.push(text(RIGHT, MARGIN + 17, doc.title, { size: 22, bold: true, align: 'end' }));
  let right = MARGIN + 38;
  for (const [label, value] of doc.facts) {
    marks.push(text(RIGHT, right, value, { size: 9.5, align: 'end' }));
    marks.push(text(RIGHT - Math.max(textWidth(value, 9.5) + 8, 78), right, label, { size: 9.5, align: 'end', ink: 'soft' }));
    right += 14;
  }
  return Math.max(left, right) + 10;
}

export interface Column<R> {
  label: string;
  /** Borde derecho si va a la derecha; izquierdo si no. */
  x: number;
  width: number;
  align?: 'start' | 'end';
  value: (row: R) => string;
  bold?: boolean;
}

const HEAD = 9;
const BODY = 9.5;
const LINE = BODY * 1.36;

/** Reparte filas en hojas. `opening` escribe la cabecera de cada hoja que se abre y dice dónde empieza la tabla. */
export function table<R>(pages: Mark[][], from: number, columns: ReadonlyArray<Column<R>>, rows: readonly R[], opening: (marks: Mark[]) => number): number {
  let marks = pages.at(-1)!;
  const head = (y: number): number => {
    for (const c of columns) marks.push(text(c.x, y, c.label, { size: HEAD, align: c.align ?? 'start', ink: 'soft' }));
    marks.push(rule(LEFT, RIGHT, y + 6, 1, 'ink'));
    return y + 21;
  };
  let y = head(from);
  for (const row of rows) {
    const cells = columns.map((c) => ({ c, lines: (c.align === 'end' ? [c.value(row)] : wrapText(c.value(row), c.width, BODY, c.bold)) }));
    const height = Math.max(...cells.map((x) => x.lines.length)) * LINE;
    if (y + height - LINE > BOTTOM) {
      marks = [];
      pages.push(marks);
      y = head(opening(marks));
    }
    for (const { c, lines } of cells) lines.forEach((l, i) => marks.push(text(c.x, y + i * LINE, l, { size: BODY, align: c.align ?? 'start', bold: c.bold === true })));
    y += height - LINE + 7;
    marks.push(rule(LEFT, RIGHT, y));
    y += LINE + 2;
  }
  return y;
}

/** Un bloque que no se parte: si no cabe en lo que queda, va en otra hoja. */
export function keep(pages: Mark[][], y: number, height: number, opening: (marks: Mark[]) => number): number {
  if (y + height <= BOTTOM) return y;
  const marks: Mark[] = [];
  pages.push(marks);
  return opening(marks);
}

/** La nota del negocio al pie de la última hoja, y «1 de 3» si hay más de una. */
export function footers(pages: Mark[][], footer: string, words: PaperWords): void {
  pages.forEach((marks, i) => {
    if (i === pages.length - 1 && footer.trim() !== '') {
      const lines = wrapText(footer, RIGHT - LEFT - (pages.length > 1 ? 60 : 0), 9).slice(0, 4);
      lines.forEach((l, j) => marks.push(text(LEFT, PAGE.height - 36 - (lines.length - 1 - j) * 12, l, { size: 9, ink: 'soft' })));
    }
    if (pages.length > 1) marks.push(text(RIGHT, PAGE.height - 36, words.t('invoices.paper.page', { n: i + 1, total: pages.length }), { size: 9, align: 'end', ink: 'soft' }));
  });
}
