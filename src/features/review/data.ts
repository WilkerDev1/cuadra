// Lecturas de esta feature. Las cuentas y campos se piden por espacio: al abrir un archivo aún no hay ninguno en la ruta.
import { useMemo } from 'react';
import type { Account, Currency, Field, Id } from '../../core';
import { def, queryDefs, TX_TABLES } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { useT } from '../../i18n';
import { maskedAmount, useAmountsHidden } from '../../ui/domain/hidden';
import { formatDate, formatMoney } from '../../i18n/format';
import type { ValueCtx } from './logic/proposals';

export interface Book {
  accounts: readonly Account[];
  fields: readonly Field[];
  ready: boolean;
}

/** Cuentas y campos de un espacio, también los archivados: una propuesta puede hablar de ellos. */
export function useBook(ws: Id): Book {
  const accounts = useCuadraQuery(queryDefs.accounts(ws, { includeArchived: true }));
  const fields = useCuadraQuery(queryDefs.fields(ws, { includeInactive: true }));
  return { accounts: accounts.data ?? [], fields: fields.data ?? [], ready: accounts.data !== undefined && fields.data !== undefined };
}

export function useValueCtx(book: Book, currency: Currency): ValueCtx {
  const t = useT();
  const hidden = useAmountsHidden();
  return useMemo(
    () => ({ fields: book.fields, date: (d) => formatDate(d), money: (n) => (hidden ? maskedAmount(currency) : formatMoney(n, { currency: currency.code, decimals: currency.minorDigits })), t }),
    [book.fields, currency, hidden, t],
  );
}

export function useCopy(ws: Id) {
  return useCuadraQuery(queryDefs.bookCopy(ws));
}

/** Lo cambiado en la copia. Depende de casi todo el libro: se vuelve a leer con cualquier cambio. */
export function useDraft(ws: Id) {
  return useCuadraQuery(queryDefs.reviewDraft(ws));
}

/** Lo que Preguntas lee por su cuenta. */
export const reviewDefs = {
  questions: (ws: Id) => def(['questions.list', ws, 'all'], ['questions', 'question_items', ...TX_TABLES], (c) => c.questions.list(ws, { state: 'all' })),
  /** Cuánto se ha usado cada opción en el último año: las más usadas van delante. */
  usedOptions: (ws: Id, fieldId: Id | undefined, kind: 'income' | 'expense') =>
    def(['review.usedOptions', ws, fieldId ?? '', kind], TX_TABLES, (c) =>
      c.queries.summarize(ws, { filter: { period: { preset: 'last_12_months' }, kinds: [kind] }, groupBy: { by: 'field', fieldId: fieldId! } }),
    ),
};

export function useQuestions(ws: Id) {
  return useCuadraQuery(reviewDefs.questions(ws));
}
