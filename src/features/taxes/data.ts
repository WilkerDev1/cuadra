// Lo que Impuestos lee. El mes sale de casi todo lo que se anota: depende de todas esas tablas.
import type { UseQueryResult } from '@tanstack/react-query';
import { useCallback, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useSpaceClock, useWorkspaceId } from '../../app/data/hooks';
import { periodDates, useAnalysisPeriod } from '../../app/data/period';
import { PEOPLE_TABLES, TX_TABLES } from '../../app/data/queryDefs';
import { formatPeriodParam, PARAM, parsePeriodParam } from '../../app/data/txFilterUrl';
import { useCuadraQuery, type QueryDef } from '../../app/data/useCuadraQuery';
import { monthRange, type ContactDetail, type Cuadra, type FilingForm, type FiscalProfileInput, type Id, type IsoDate, type Minor, type Obligation, type ObligationKey, type TableName, type Tax, type Transaction, type Voucher } from '../../core';
import { isForm, monthIn } from './model';

const PROFILE: TableName[] = ['fiscal_profiles', 'settings', 'workspaces'];
const BOOK: TableName[] = [
  ...new Set<TableName>([
    ...TX_TABLES, ...PROFILE, 'period_closings', 'transaction_taxes', 'taxes', 'vouchers', 'voucher_links', 'filings', 'fiscal_sequences', 'option_fiscal', 'contacts', 'debts', 'debt_entries', 'debt_entry_taxes', 'invoices', 'invoice_lines', 'invoice_payments',
  ]),
];
/** Un comprobante con su movimiento y su persona. */
const PAPER: TableName[] = [...new Set<TableName>([...BOOK, ...PEOPLE_TABLES, 'schedule_field_values', 'verification_codes'])];
const def = <T>(ws: Id, name: string, args: unknown, tables: TableName[], fn: (c: Cuadra) => Promise<T>): QueryDef<T> => ({ key: [`taxes.${name}`, ws, args], tables, fn });

export interface PaperData {
  tx: Transaction;
  voucher: Voucher | null;
  taxes: Tax[];
  contact: ContactDetail | null;
  closedThrough: IsoDate | null;
  /** Lo demás que respalda el mismo papel. null: hay algo que no es un movimiento y no se sabe cuánto suma. */
  others: { amountMinor: Minor; vatMinor: Minor } | null;
}

async function othersOf(c: Cuadra, txId: Id, voucher: Voucher | null, taxes: readonly Tax[]): Promise<PaperData['others']> {
  const links = voucher?.links ?? [];
  if (links.some((l) => l.transactionId === null)) return null;
  const vat = new Set(taxes.filter((x) => x.kind === 'vat').map((x) => x.id));
  const rest = (await Promise.all(links.filter((l) => l.transactionId !== txId).map((l) => c.transactions.get(l.transactionId!)))).filter((x) => x.status === 'active');
  return { amountMinor: rest.reduce((n, x) => n + x.amountMinor, 0), vatMinor: rest.reduce((n, x) => n + x.taxes.reduce((s, l) => (vat.has(l.taxId) ? s + l.amountMinor : s), 0), 0) };
}

export const taxDefs = {
  profile: (ws: Id) => def(ws, 'profile', null, PROFILE, (c) => c.fiscal.profile(ws)),
  start: (ws: Id) => def(ws, 'start', null, BOOK, (c) => c.fiscal.monthToFile(ws)),
  next: (ws: Id) => def(ws, 'next', null, BOOK, (c) => c.fiscal.nextDue(ws)),
  outlook: (ws: Id, input: FiscalProfileInput, month: string) => def(ws, 'outlook', { input, month }, BOOK, (c) => c.fiscal.outlook(ws, input, month)),
  month: (ws: Id, month: string) => def(ws, 'month', month, BOOK, (c) => c.fiscal.month(ws, month)),
  documents: (ws: Id, month: string) => def(ws, 'documents', month, BOOK, (c) => c.fiscal.documents(ws, month)),
  filings: (ws: Id, obligation: ObligationKey, period: string) => def(ws, 'filings', { obligation, period }, ['filings', 'workspaces'], (c) => c.fiscal.filings(ws, { obligation, period })),
  preview: (ws: Id, form: FilingForm, month: string) => def(ws, 'preview', { form, month }, BOOK, (c) => c.fiscal.preview(ws, form, month)),
  ir17: (ws: Id, month: string) => def(ws, 'ir17', month, BOOK, (c) => c.fiscal.ir17(ws, month)),
  consumers: (ws: Id, month: string) => def(ws, 'consumers', month, BOOK, (c) => c.fiscal.consumers(ws, month)),
  categories: (ws: Id) => def(ws, 'categories', null, ['option_fiscal', 'fields', 'field_options', 'workspaces'], (c) => c.fiscal.categories(ws)),
  /** El movimiento, su comprobante y de quién es: lo que se enseña en los datos del comprobante. */
  paper: (ws: Id, txId: Id) =>
    def(ws, 'paper', txId, PAPER, async (c): Promise<PaperData> => {
      const [tx, vouchers, taxes, fields, closing] = await Promise.all([c.transactions.get(txId), c.vouchers.list(ws, { target: { transactionId: txId } }), c.taxes.list(ws, { includeInactive: true }), c.fields.list(ws), c.closings.current(ws)]);
      const voucher = vouchers[0] ?? null;
      // La persona es la del comprobante y, si no la dice, la del movimiento.
      const field = fields.find((f) => f.role === 'contact')?.id;
      const value = field === undefined ? undefined : tx.values[field];
      const contactId = voucher?.contactId ?? (value?.type === 'list' ? value.optionId : null);
      return { tx, voucher, taxes, contact: contactId === null ? null : await c.contacts.get(contactId), closedThrough: closing?.throughDate ?? null, others: await othersOf(c, txId, voucher, taxes) };
    }),
  voucher: (ws: Id, id: Id, contactId: Id | null) =>
    def(ws, 'voucher', { id, contactId }, PAPER, async (c) => ({ voucher: await c.vouchers.get(id), contact: contactId === null ? null : await c.contacts.get(contactId) })),
  newReceipts: (ws: Id, optionIds: readonly Id[]) => def(ws, 'newReceipts', optionIds, BOOK, (c) => c.fiscal.newReceipts(ws, optionIds)),
  sequences: (ws: Id) => def(ws, 'sequences', null, ['fiscal_sequences', 'vouchers', 'workspaces'], (c) => c.fiscal.sequences(ws)),
};

export const useTax = <T>(definition: QueryDef<T>, enabled = true) => useCuadraQuery({ ...definition, enabled, keepPrevious: true });

/**
 * Para lo que arranca con lo leído (un formulario, o decidir adónde ir): lo que quedó en memoria puede ser de antes del
 * último cambio, así que se espera a lo de ahora. Una vez dado para `of` no se retira, que se llevaría lo escrito.
 */
export function useCurrent<T>(q: Pick<UseQueryResult<T, unknown>, 'data' | 'isStale' | 'isFetching' | 'isPlaceholderData'>, of = ''): T | undefined {
  const [given, setGiven] = useState<string | null>(null);
  const current = q.data !== undefined && !q.isPlaceholderData && !(q.isStale && q.isFetching);
  if (current && given !== of) setGiven(of);
  return current || given === of ? q.data : undefined;
}

/** `/e/…/impuestos/606?periodo=…`: todo lo de Impuestos lleva su mes en la dirección. */
export function taxHref(ws: Id, path: string, month: string, more: Record<string, string> = {}): string {
  const search = new URLSearchParams({ ...more, [PARAM.period]: formatPeriodParam(monthRange(month)) });
  return `/e/${ws}/impuestos${path === '' ? '' : `/${path}`}?${search.toString()}`;
}

/** Lo que tiene hoja abre su hoja; lo demás, dónde se marca. */
export const obligationHref = (ws: Id, o: Pick<Obligation, 'key' | 'period' | 'dueDate'>, month: string): string =>
  isForm(o.key) ? taxHref(ws, o.key, month) : taxHref(ws, `presentado/${o.key}`, month, { de: o.period });

/**
 * El mes de la pantalla. Sale del periodo de Análisis: si es un mes, ese; si es más largo, el que se está presentando
 * cuando cae dentro y, si no, el último del periodo. `undefined` mientras no se sabe cuál se está presentando.
 */
export function useFiscalMonth(): { month: string | undefined; last: string; setMonth: (month: string) => void } {
  const ws = useWorkspaceId();
  const [search] = useSearchParams();
  const clock = useSpaceClock();
  const today = clock.today();
  const { setPeriod } = useAnalysisPeriod();
  const raw = search.get(PARAM.period);
  const start = useTax(taxDefs.start(ws)).data;
  const month = useMemo(() => {
    const asked = parsePeriodParam(raw);
    // Los meses de la DGII son los del calendario, empiece cuando empiece el mes del espacio. Uno que no ha llegado no se
    // presenta: en su lugar, este.
    const found = asked === null ? start : monthIn(periodDates(asked, today), start, today);
    return found !== undefined && found > today.slice(0, 7) ? today.slice(0, 7) : found;
  }, [raw, today, start]);
  const setMonth = useCallback((next: string) => setPeriod(monthRange(next)), [setPeriod]);
  return { month, last: today.slice(0, 7), setMonth };
}
