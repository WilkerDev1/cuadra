// Quien trae una tabla puede decir qué es cada columna antes de conciliar. Aquí eso se vuelve el mapeo de quien concilia:
// lo que se revisó es lo que se concilia. El saldo y la referencia no se preguntan al traer; los deduce quien lee.
import type { ColumnMapping, ImportPreview } from '../importing/types';
import { parseAmountCell } from '../tabular/cells';
import type { Currency } from '../types';
import type { SignSource, StatementLayout } from './types';

type Read = Pick<ImportPreview, 'rows' | 'resolved'>;

/** Qué signo hay que leer para que cada fila quede del lado en que se revisó. Repartido fila a fila no hay uno: se deduce. */
function signsOf(column: number, { rows, resolved }: Read, currency: Currency): SignSource | undefined {
  const agree = new Set<boolean>();
  for (const { draft, raw } of rows) {
    const money = parseAmountCell(raw[column], resolved.amountLocale, currency);
    if (draft !== null && money.ok && money.value !== 0) agree.add((draft.kind === 'income') === money.value > 0);
  }
  return agree.size > 1 ? undefined : agree.has(false) ? 'inverted' : 'as_is';
}

export function reviewedLayout({ date, amount, description }: ColumnMapping, read: Read, currency: Currency): Partial<StatementLayout> {
  const oneColumn = amount.mode === 'signed' || amount.mode === 'one_side';
  const signs = oneColumn ? signsOf(amount.column, read, currency) : 'as_is';
  return {
    date: { column: date.column, format: read.resolved.dateFormat },
    amount: oneColumn ? { mode: 'signed', column: amount.column } : amount,
    amountLocale: read.resolved.amountLocale,
    ...(signs === undefined ? {} : { signs }),
    ...('column' in description ? { description: [description.column] } : {}),
  };
}
