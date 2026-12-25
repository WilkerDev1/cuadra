// Lo que Libros lee. Los libros salen de casi todo lo que se anota, así que dependen de todas esas tablas.
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useCuadra } from '../../app/data/CuadraProvider';
import { useWorkspaceId } from '../../app/data/hooks';
import { periodText } from '../../app/data/period';
import { CLOSING_TABLES, LINKED_TABLES, tablesOf, TX_TABLES } from '../../app/data/queryDefs';
import { useCuadraQuery, type PagedQueryDef, type QueryDef } from '../../app/data/useCuadraQuery';
import type { CompareWith, Cuadra, DomainError, Id, IsoDate, JournalBook, LedgerBook, TableName } from '../../core';
import { t } from '../../i18n';
import { formatDate } from '../../i18n/format';
import type { Compare, LedgerView } from './open';

/** El catálogo, los asientos y cada libro salen de recorrer el libro entero: dependen de lo mismo. */
const BOOK_TABLES: TableName[] = tablesOf(TX_TABLES, LINKED_TABLES, 'ledger_accounts', 'ledger_links', 'period_closings', 'debts', 'debt_entry_taxes', 'invoices', 'invoice_lines', 'journal_entries', 'journal_lines', 'fiscal_profiles', 'sans');
const PAGE = 100;
/** «Desde siempre» para lo que exige una fecha. */
const EVER: IsoDate = '1900-01-01';

const def = <T>(ws: Id, name: string, args: unknown, tables: TableName[], fn: (c: Cuadra) => Promise<T>): QueryDef<T> => ({ key: [`books.${name}`, ws, args], tables, fn });
export interface Range {
  from: IsoDate | null;
  to: IsoDate;
  /** «Todo»: no tiene fin. `to` sigue siendo hoy, que es hasta donde se cuenta; lo ya fechado se dice aparte. */
  open?: boolean;
}
const NO_END: IsoDate = '9999-12-31';
/** El fin que se le pide a un libro que lo corta en hoy: así sabe qué queda después. */
const endOf = (range: Range): IsoDate => (range.open === true ? NO_END : range.to);
/** «2026», «noviembre 2026», «1–23 dic 2026» o «hasta el 30 jun 2026». Con `today`, sin el año si es este. */
export const rangeText = (from: IsoDate | null, to: IsoDate, today?: IsoDate): string => periodText(from === null || from <= EVER ? null : from, to, today);
export const asOfText = (date: IsoDate): string => t('books.asOf', { date: formatDate(date) });

/** Comparar necesita un principio. Sin él, solo la cifra de ahora. */
const withCompare = (range: Range, compare: Compare): { compare?: CompareWith } => (compare === 'none' || range.from === null ? {} : { compare });

const paged = <T>(ws: Id, name: string, args: unknown, fn: (c: Cuadra, cursor?: string) => Promise<T>): PagedQueryDef<T> => ({ key: [`books.${name}`, ws, args], tables: BOOK_TABLES, fn });
const ledgerOptions = (view: LedgerView) => ({ accountIds: view.accountIds, from: view.from, to: view.to, ...(view.cashOnly ? { cashOnly: true } : {}), ...(view.loans ? { loans: true } : {}) });

export const booksDefs = {
  income: (ws: Id, range: Range, compare: Compare) => def(ws, 'income', { ...range, compare }, BOOK_TABLES, (c) => c.books.incomeStatement(ws, { from: range.from, to: endOf(range), ...withCompare(range, compare) })),
  /** Con el periodo anterior, el balance se compara con el del día antes de empezar. */
  balance: (ws: Id, range: Range, compare: Compare, dayBefore: IsoDate | null) =>
    def(ws, 'balance', { ...range, compare }, BOOK_TABLES, (c) =>
      c.books.balanceSheet(ws, { from: range.from, asOf: range.to, ...(compare === 'last_year' ? { compareTo: 'last_year' as const } : compare === 'previous' && dayBefore !== null ? { compareTo: dayBefore } : {}) }),
    ),
  cash: (ws: Id, range: Range, compare: Compare) =>
    def(ws, 'cash', { ...range, compare }, BOOK_TABLES, (c) => c.books.cashFlow(ws, { from: range.from ?? EVER, to: endOf(range), ...withCompare(range, compare) })),
  trial: (ws: Id, range: Range) => def(ws, 'trial', range, BOOK_TABLES, (c) => c.books.trialBalance(ws, range)),
  /** El paquete del contador, con las mismas fechas que las pantallas. */
  pack: (ws: Id, range: Range) => (c: Cuadra) => c.books.pack(ws, { from: range.from, to: endOf(range), ...(range.from === null ? {} : { compare: 'last_year' }) }),
  check: (ws: Id, { from, to }: Range) => def(ws, 'check', { from, to }, tablesOf(BOOK_TABLES, 'schedules'), (c) => c.books.check(ws, { from, asOf: to })),
  catalog: (ws: Id) => def(ws, 'catalog', null, BOOK_TABLES, (c) => c.books.catalog(ws)),
  links: (ws: Id) => def(ws, 'links', null, BOOK_TABLES, (c) => c.books.links(ws)),
  /** Los papeles que ya salieron con su código. */
  issued: (ws: Id) => def(ws, 'issued', null, CLOSING_TABLES, (c) => c.integrity.issued(ws)),
  /** El último cierre: los cambios de cuenta valen desde el día siguiente. */
  closed: (ws: Id) => def(ws, 'closed', null, CLOSING_TABLES, (c) => c.closings.current(ws)),
  adjustments: (ws: Id, range: Range) =>
    def(ws, 'adjustments', range, BOOK_TABLES, (c) => c.books.adjustments(ws, { ...(range.from === null ? {} : { from: range.from }), to: endOf(range), includeVoided: true, limit: 1_000 })),
  adjustment: (ws: Id, id: Id) => def(ws, 'adjustment', id, BOOK_TABLES, (c) => c.books.adjustment(id)),
  /** Los dos largos, por páginas. */
  journal: (ws: Id, range: Range): PagedQueryDef<JournalBook> => paged(ws, 'journal', range, (c, cursor) => c.books.journal(ws, { ...range, limit: PAGE, ...(cursor === undefined ? {} : { cursor }) })),
  ledger: (ws: Id, view: LedgerView): PagedQueryDef<LedgerBook> => paged(ws, 'ledger', view, (c, cursor) => c.books.ledger(ws, { ...ledgerOptions(view), limit: PAGE, ...(cursor === undefined ? {} : { cursor }) })),
};

export const useBook = <T>(definition: QueryDef<T>, enabled = true) => useCuadraQuery({ ...definition, enabled, keepPrevious: true });

/** Páginas de un libro largo. La cabecera y los totales vienen iguales en todas. */
function usePages<T extends JournalBook | LedgerBook>(book: PagedQueryDef<T>) {
  const cuadra = useCuadra();
  return useInfiniteQuery<T, DomainError, { pages: T[] }, readonly unknown[], string | undefined>({
    queryKey: book.key,
    queryFn: ({ pageParam }) => book.fn(cuadra, pageParam),
    initialPageParam: undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    meta: { tables: book.tables },
  });
}
export const useJournal = (range: Range) => usePages(booksDefs.journal(useWorkspaceId(), range));
export const useLedger = (view: LedgerView) => usePages(booksDefs.ledger(useWorkspaceId(), view));

/** Enteros, para exportar e imprimir. */
const WHOLE = 1_000;
export async function wholeLedger(c: Cuadra, ws: Id, view: LedgerView): Promise<LedgerBook> {
  const first = await c.books.ledger(ws, { ...ledgerOptions(view), limit: WHOLE });
  const lines = [...first.lines];
  for (let cursor = first.nextCursor; cursor !== null; ) {
    const page = await c.books.ledger(ws, { ...ledgerOptions(view), limit: WHOLE, cursor });
    for (const l of page.lines) lines.push(l);
    cursor = page.nextCursor;
  }
  return { ...first, lines, nextCursor: null };
}
export async function wholeJournal(c: Cuadra, ws: Id, range: Range): Promise<JournalBook> {
  const first = await c.books.journal(ws, { ...range, limit: WHOLE });
  const entries = [...first.entries];
  for (let cursor = first.nextCursor; cursor !== null; ) {
    const page = await c.books.journal(ws, { ...range, limit: WHOLE, cursor });
    for (const e of page.entries) entries.push(e);
    cursor = page.nextCursor;
  }
  return { ...first, entries, nextCursor: null };
}
