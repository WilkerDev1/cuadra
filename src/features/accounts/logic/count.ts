// Contar una caja, sin pantalla: lo que se va escribiendo, la cuenta de la venta del día y lo que se lleva al banco.
import { Money, piecesTotal, type CashDay, type CashDayPart, type Currency, type Denomination, type Id, type IsoDate, type Minor, type MoneyParseError, type Result } from '../../../core';

type Parse = (s: string) => Result<Minor, MoneyParseError>;

/** Lo escrito, tal cual: sale y vuelve de la pantalla sin perder una cifra. */
export interface CountDraft {
  /** El día en que se empezó: al siguiente se cuenta de nuevo. */
  date: IsoDate;
  by: 'pieces' | 'total';
  /** Cuántas de cada pieza, por su valor en unidad menor. */
  pieces: Record<string, string>;
  total: string;
  /** Lo vendido por tarjeta o transferencia, y a qué cuenta entró. */
  other: string;
  otherAccountId: Id | null;
  note: string;
}

export const emptyDraft = (date: IsoDate, denominations: readonly Denomination[] | null): CountDraft => ({
  date, by: denominations === null ? 'total' : 'pieces', pieces: {}, total: '', other: '', otherAccountId: null, note: '',
});

const MAX_QUANTITY = 99_999;
export const quantityOf = (text: string): number => Math.min(MAX_QUANTITY, Number(text.replace(/\D/g, '')));
export const stepQuantity = (text: string, by: 1 | -1): string => String(Math.max(0, Math.min(MAX_QUANTITY, quantityOf(text) + by)));

export interface CountReading {
  /** null: todavía no hay nada que comparar. */
  countedMinor: Minor | null;
  breakdown: Array<{ valueMinor: Minor; quantity: number }> | null;
  error: MoneyParseError | null;
}

export function readDraft(draft: CountDraft, denominations: readonly Denomination[] | null, parse: Parse): CountReading {
  if (draft.by === 'total' || denominations === null) {
    const r = parse(draft.total);
    return r.ok ? { countedMinor: r.value, breakdown: null, error: null } : { countedMinor: null, breakdown: null, error: r.error };
  }
  const written = denominations.filter((d) => /\d/.test(draft.pieces[d.valueMinor] ?? ''));
  if (written.length === 0) return { countedMinor: null, breakdown: null, error: 'empty' };
  const breakdown = written.map(({ valueMinor }) => ({ valueMinor, quantity: quantityOf(draft.pieces[valueMinor] ?? '') })).filter((p) => p.quantity > 0);
  return { countedMinor: piecesTotal(breakdown), breakdown, error: null };
}

export interface DayLine {
  code: 'counted' | 'out' | 'moved' | 'started' | 'collected' | 'other';
  /** Con signo: suman lo vendido. */
  amountMinor: Minor;
  ids: Id[] | null;
}

/** De dónde sale la venta del día: lo contado, más lo que ya había salido, menos lo que no es venta. */
export function dayLines(day: CashDay, countedMinor: Minor): DayLine[] {
  const flow = (code: 'out' | 'moved' | 'collected' | 'other', amountMinor: Minor): DayLine => ({ code, amountMinor, ids: day.ids[code satisfies CashDayPart] });
  const lines: DayLine[] = [
    { code: 'counted', amountMinor: countedMinor, ids: null },
    flow('out', day.outMinor),
    flow('moved', day.movedMinor),
    { code: 'started', amountMinor: -day.startedMinor, ids: null },
    flow('collected', -day.collectedMinor),
    flow('other', -day.otherInMinor),
  ];
  return lines.filter((l) => l.amountMinor !== 0);
}

/** Lo que se lleva es lo contado menos lo que se queda. En blanco, no se queda nada. */
export function takeOf(countedMinor: Minor, text: string, parse: Parse): { keepMinor: Minor; takeMinor: Minor; error: MoneyParseError | 'nothing' | null } {
  const r: Result<Minor, MoneyParseError> = text.trim() === '' ? { ok: true, value: 0 } : parse(text);
  if (!r.ok) return { keepMinor: 0, takeMinor: 0, error: r.error };
  const takeMinor = Math.max(0, countedMinor - r.value);
  return { keepMinor: r.value, takeMinor, error: takeMinor === 0 ? 'nothing' : null };
}

/** Un monto como se escribe en un campo, con los separadores elegidos. */
export const amountText = (minor: Minor, currency: Currency, locale: string): string => Money.format(minor, { locale, currency, display: 'none' });
/** El valor de un billete o una moneda, como se nombra: 2,000 y no RD$2,000.00. */
export const pieceText = (d: Pick<Denomination, 'valueMinor'>, currency: Currency, locale: string): string => {
  const text = amountText(d.valueMinor, currency, locale);
  return currency.minorDigits > 0 && d.valueMinor % 10 ** currency.minorDigits === 0 ? text.slice(0, -(currency.minorDigits + 1)) : text;
};
export const keepText = (keptMinor: Minor | null, currency: Currency, locale: string): string => (keptMinor === null ? '' : amountText(keptMinor, currency, locale));
