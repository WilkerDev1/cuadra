// Cómo se dice lo que se entendió al escribir: lo usan las fichas del buscador y las de Movimientos.
import { Money, monthRange, periodLabel, type Currency, type IsoDate, type QueryPiece } from '../../core';
import { t } from '../../i18n';
import { formatShortDate, getLocale } from '../../i18n/format';

/** El rango es de meses enteros. */
const wholeMonths = (from: IsoDate, to: IsoDate): boolean => from.endsWith('-01') && to === monthRange(to.slice(0, 7)).to;

/** Un rango se dice igual que en el resto de la app («enero 2026», «14 dic 2026 – 20 dic 2026»); un día, corto. */
export function dateLabel(from: IsoDate, to: IsoDate, today: IsoDate): string {
  return from === to ? formatShortDate(from, today) : periodLabel(from, to);
}

/** Lo que va delante en una ficha: «el 22 dic», «en enero 2026»; un rango se entiende solo. */
export function dateLead(from: IsoDate, to: IsoDate): string {
  if (from === to) return t('search.piece.day');
  return wholeMonths(from, to) ? t('search.piece.in') : '';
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
