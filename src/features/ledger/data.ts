// Datos y estado compartidos por las pantallas del libro.
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { reportToSheets, transactionsToSheet, type Account, type Batch, type BulkMove, type BulkSelection, type Cuadra, type Currency, type DateRange, type Field, type FieldValue, type Id, type TransactionRow, type TxFilter } from '../../core';
import { useCuadra } from '../../app/data/CuadraProvider';
import type { ExportSource } from '../../app/data/ExportButton';
import { useAccounts, useFields, useWorkspace, useWorkspaceId } from '../../app/data/hooks';
import { def, filteredTables, LINKED_TABLES, PEOPLE_TABLES, tablesOf, TX_TABLES } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { useReversible } from '../../app/data/useReversible';
import { useToday } from '../../app/state/day';
import { useT } from '../../i18n';
import { DEFAULT_CURRENCY } from '../../ui';
import { readLedgerSearch, writeLedgerSearch } from '../../app/data/txFilterUrl';
import { parseOrder, type Order } from './logic/order';
import { formatStretch, parseStretch, type Stretch } from './logic/rhythm';
import { withReport } from './logic/select';

/** En la dirección, junto al filtro: los días elegidos en el dibujo y el orden de la lista. */
const DAYS = 'dias';
const ORDER = 'orden';

export function useCurrency(): Currency {
  return useWorkspace().data?.currency ?? DEFAULT_CURRENCY;
}

/** Cuentas (incluidas archivadas) y campos (incluidos inactivos): lo histórico se sigue leyendo. */
export function useLookups(): { accounts: Account[]; fields: Field[]; ready: boolean } {
  const accounts = useAccounts({ includeArchived: true });
  const fields = useFields({ includeInactive: true });
  return { accounts: accounts.data ?? [], fields: fields.data ?? [], ready: accounts.data !== undefined && fields.data !== undefined };
}

/** Filtro de la pantalla leído de la URL y su escritor (`replace` para no llenar el historial al teclear). */
export function useUrlFilter({ defaultPeriod }: { defaultPeriod: DateRange }) {
  const [search, setSearch] = useSearchParams();
  const state = useMemo(() => readLedgerSearch(search, { period: defaultPeriod }), [search, defaultPeriod]);
  const setFilter = useCallback(
    (next: TxFilter, how: { replace?: boolean } = {}) => {
      const out = writeLedgerSearch(next, { defaultPeriod, keep: search });
      // Los días elegidos son de un periodo: con otro, se sueltan.
      if (JSON.stringify(next.period ?? defaultPeriod) !== JSON.stringify(state.filter.period ?? defaultPeriod)) out.delete(DAYS);
      setSearch(out, { replace: how.replace === true });
    },
    [defaultPeriod, search, setSearch, state.filter.period],
  );
  const put = useCallback(
    (key: string, value: string | null) =>
      setSearch((now) => {
        const next = new URLSearchParams(now);
        if (value === null) next.delete(key);
        else next.set(key, value);
        return next;
      }, { replace: true }),
    [setSearch],
  );
  const [days, order] = [search.get(DAYS), parseOrder(search.get(ORDER))];
  const stretch = useMemo(() => parseStretch(days), [days]);
  const setStretch = useCallback((next: Stretch | null) => put(DAYS, next === null ? null : formatStretch(next)), [put]);
  const setOrder = useCallback((next: Order) => put(ORDER, next === 'recientes' ? null : next), [put]);
  return { filter: state.filter, setFilter, stretch, setStretch, order, setOrder, viewId: state.viewId, invalid: state.invalid };
}

/** Todas las filas del filtro (para exportar): páginas de 500 hasta el final. */
function useFetchAll() {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  return useCallback(
    async (filter: TxFilter): Promise<TransactionRow[]> => {
      const rows: TransactionRow[] = [];
      let cursor: string | undefined;
      do {
        const page = await cuadra.queries.listTransactions(ws, { filter, limit: 500, ...(cursor === undefined ? {} : { cursor }) });
        rows.push(...page.items);
        cursor = page.nextCursor ?? undefined;
      } while (cursor !== undefined);
      return rows;
    },
    [cuadra, ws],
  );
}

/** Lo que se hace a lo marcado: poner campos, o cambiar fecha, cuenta, impuestos o estado. */
export type BulkCall = { set: Readonly<Record<Id, FieldValue | null>> } | { move: BulkMove };

/** `reconciled`: también lo ya conciliado. Solo cuenta al poner campos: el monto, la fecha y la cuenta de eso no cambian. */
export const sendBulk = (c: Cuadra, workspaceId: Id, select: BulkSelection, call: BulkCall, opts: { reconciled?: boolean; dryRun?: boolean } = {}) => {
  const dryRun = opts.dryRun === true;
  return 'set' in call
    ? c.bulk.reclassify({ workspaceId, select, set: call.set, dryRun, ...(opts.reconciled === true ? { include: ['reconciled'] } : {}) })
    : c.bulk.move({ workspaceId, select, change: call.move, dryRun });
};

/** Cambiar en bloque al momento, con su aviso y «Deshacer». */
export function useBulkApply() {
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const run = useReversible();
  return (select: BulkSelection, call: BulkCall, toast: { key: string; params: Record<string, string | number> }, opts: { reconciled?: boolean } = {}) =>
    run(async () => {
      const action = (await sendBulk(cuadra, ws, select, call, opts)).auditActionId;
      return async () => (action === null ? undefined : cuadra.bulk.revert(action));
    }, toast);
}

/** Lo que se exporta de un filtro, menos lo quitado a mano. */
export function useExportSource() {
  const t = useT();
  const fetchAll = useFetchAll();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const today = useToday();
  const { accounts, fields } = useLookups();
  return (name: string, select: { filter: TxFilter; except?: readonly Id[] }): ExportSource => {
    const out = new Set(select.except);
    return {
      name: `${t('ledger.title')} ${name} ${today}`,
      sheets: async (format) => {
        const movements = transactionsToSheet((await fetchAll(select.filter)).filter((r) => !out.has(r.id)), fields, { accounts, currency, today });
        if (!withReport(format, select.filter, select.except)) return [movements];
        // El libro del contador: los movimientos y, del mismo filtro, el resumen y las cuentas del informe.
        const doc = await cuadra.reports.build(ws, { ...cuadra.reports.preset('summary', select.filter.period ?? { preset: 'all' }), filter: select.filter });
        return reportToSheets(doc, undefined, movements);
      },
    };
  };
}

/** Lo que el libro lee por su cuenta. */
export const ledgerDefs = {
  /** Los demás del mismo concepto que todavía no tienen la categoría de este. */
  similar: (ws: Id, txId: Id, fieldId: Id | undefined, value: FieldValue | undefined) =>
    def(['bulk.similar', ws, txId, fieldId ?? '', value ?? null], tablesOf(TX_TABLES, 'debt_entries', 'invoice_payments', 'invoices', 'period_closings', 'audit_log'), (c) => c.bulk.similar(txId, fieldId!)),
  /** Lo preguntado sobre un movimiento. */
  asked: (ws: Id, txId: Id) => def(['questions.list', ws, txId], ['questions', 'question_items', 'transactions'], (c) => c.questions.list(ws, { state: 'all', transactionId: txId })),
  /** Qué pasaría al cambiar en bloque lo marcado, sin cambiar nada. */
  bulkPreview: (ws: Id, select: BulkSelection, call: BulkCall, reconciled: boolean) =>
    def(['bulk.preview', ws, select, call, reconciled], tablesOf('filter' in select ? filteredTables(select.filter) : TX_TABLES, LINKED_TABLES, 'debts', 'invoices', 'period_closings', 'audit_log'), async (c) => (await sendBulk(c, ws, select, call, { reconciled, dryRun: true })).value),
  filterNames: (ws: Id, { taxIds = [], debtId, invoiceId, scheduleId, batchId }: TxFilter) =>
    def(['ledger.filterNames', ws, taxIds, debtId ?? '', invoiceId ?? '', scheduleId ?? '', batchId ?? ''], tablesOf(PEOPLE_TABLES, 'batches', 'schedule_occurrences', 'transactions', 'transaction_groups', 'audit_log'), async (c) => {
      const found = new Map<string, string>();
      // Un enlace viejo puede traer un id que ya no está: ese se queda sin nombre.
      const add = async (id: Id | undefined, read: (id: Id) => Promise<string | null>) => {
        const name = id === undefined ? null : await read(id).catch(() => null);
        if (id !== undefined && name !== null && name !== '') found.set(id, name);
      };
      if (taxIds.length > 0) for (const x of await c.taxes.list(ws, { includeInactive: true })) found.set(x.id, x.name);
      await add(debtId, async (id) => (await c.debts.get(id)).name);
      await add(invoiceId, async (id) => ((n) => (n === null ? null : String(n)))((await c.invoices.get(id)).number));
      await add(scheduleId, async (id) => (await c.schedules.get(id)).description);
      await add(batchId, async (id) => (await c.batches.get(id)).label);
      return found;
    }),
  batches: (ws: Id) => def<Batch[]>(['ledger.batches', ws], ['batches', 'transactions', 'transaction_groups', 'audit_log'], (c) => c.batches.list(ws, { limit: 1000 })),
  batch: (ws: Id, id: Id) => def<Batch>(['ledger.batch', ws, id], tablesOf(TX_TABLES, 'audit_log'), (c) => c.batches.get(id)),
};

/** Los nombres de lo que un filtro solo trae por su id: «de la deuda Juana», «del lote Caja 22 dic». */
export function useFilterNames(filter: TxFilter): ReadonlyMap<string, string> {
  const ws = useWorkspaceId();
  const { taxIds = [], debtId, invoiceId, scheduleId, batchId } = filter;
  const names = useCuadraQuery({
    ...ledgerDefs.filterNames(ws, filter),
    enabled: taxIds.length > 0 || [debtId, invoiceId, scheduleId, batchId].some((x) => x !== undefined),
    keepPrevious: true,
  }).data;
  return names ?? NO_NAMES;
}
const NO_NAMES: ReadonlyMap<string, string> = new Map();

export function useBatches() {
  const ws = useWorkspaceId();
  return useCuadraQuery(ledgerDefs.batches(ws));
}

export function useBatch(id: Id | undefined) {
  const ws = useWorkspaceId();
  return useCuadraQuery({ ...ledgerDefs.batch(ws, id ?? ''), enabled: id !== undefined });
}
