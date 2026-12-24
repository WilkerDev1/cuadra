// Cómo se dice lo que se entendió al escribir: lo usan las fichas del buscador y las de Movimientos.
import { Money, type Currency, type IsoDate, type QueryPiece } from '../../core';
import { t } from '../../i18n';
import { formatDate, formatMonthName, formatShortDate, getLocale } from '../../i18n/format';

/** El último día de ese mes. */
const monthEnd = (iso: IsoDate): number => new Date(Date.UTC(Number(iso.slice(0, 4)), Number(iso.slice(5, 7)), 0)).getUTCDate();

/** «enero 2026», «2025», «22 dic» o «14 dic a 20 dic». */
export function dateLabel(from: IsoDate, to: IsoDate, today: IsoDate): string {
  if (from === to) return formatShortDate(from, today);
  const [year, month] = [from.slice(0, 4), from.slice(5, 7)];
  const whole = from.endsWith('-01') && to.startsWith(year) && Number(to.slice(8)) === monthEnd(to);
  if (whole && to.slice(5, 7) === month) return `${formatMonthName(Number(month))} ${year}`;
  if (whole && month === '01' && to.endsWith('-12-31')) return year;
  return t('search.piece.range', { from: formatDate(from), to: formatDate(to) });
}

/** Lo que va delante en una ficha: «el 22 dic», «en enero 2026»; un rango se entiende solo. */
export function dateLead(from: IsoDate, to: IsoDate): string {
  if (from === to) return t('search.piece.day');
  return from.endsWith('-01') && Number(to.slice(8)) === monthEnd(to) ? t('search.piece.in') : '';
}

/**
 * El monto como se entendió («RD$2,150» o, con centavos dichos, «RD$2,150.50»). Lo acaba de escribir quien mira: no se
 * tapa con los montos escondidos.
 */
export function amountLabel(piece: Extract<QueryPiece, { type: 'amount' }>, currency: Currency): string {
  const scale = 10 ** currency.minorDigits;
  const cents = piece.frac === '' ? 0 : Math.floor((Number(piece.frac) * scale) / 10 ** piece.frac.length);
  return Money.format(piece.whole * scale + cents, { locale: getLocale(), currency, ...(piece.frac === '' ? { whole: true } : {}) });
}

export function pieceLabel(piece: QueryPiece, currency: Currency, today: IsoDate): string {
  if (piece.type === 'amount') return amountLabel(piece, currency);
  if (piece.type === 'date') return dateLabel(piece.from, piece.to, today);
  return piece.raw;
}
