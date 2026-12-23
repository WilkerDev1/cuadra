// Datos y estado compartidos por las pantallas del libro.
import { useCallback, useMemo } from 'react';
import { useSearchParams } from 'react-router';
import { transactionsToSheet, type Account, type Batch, type BulkMove, type BulkSelection, type Cuadra, type Currency, type DateRange, type Field, type FieldValue, type Id, type TransactionRow, type TxFilter } from '../../core';
import { useCuadra } from '../../app/data/CuadraProvider';
import type { ExportSource } from '../../app/data/ExportButton';
import { useAccounts, useFields, useWorkspace, useWorkspaceId } from '../../app/data/hooks';
import { TX_TABLES } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { useReversible } from '../../app/data/useReversible';
import { useToday } from '../../app/state/day';
import { useT } from '../../i18n';
import { DEFAULT_CURRENCY } from '../../ui';
import { readLedgerSearch, writeLedgerSearch } from '../../app/data/txFilterUrl';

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
export function useUrlFilter(opts: { defaultPeriod: DateRange; fixedAccountId?: Id }) {
  const [search, setSearch] = useSearchParams();
  const state = useMemo(() => readLedgerSearch(search, { period: opts.defaultPeriod }), [search, opts.defaultPeriod]);
  const filter = useMemo<TxFilter>(
    () => (opts.fixedAccountId === undefined ? state.filter : { ...state.filter, accountIds: [opts.fixedAccountId] }),
    [state.filter, opts.fixedAccountId],
  );
  const setFilter = useCallback(
    (next: TxFilter, how: { replace?: boolean } = {}) => {
      const qs = writeLedgerSearch(next, {
        defaultPeriod: opts.defaultPeriod,
        keep: search,
        ...(opts.fixedAccountId === undefined ? {} : { fixedAccountId: opts.fixedAccountId }),
      });
      setSearch(qs, { replace: how.replace === true });
    },
    [opts.defaultPeriod, opts.fixedAccountId, search, setSearch],
  );
  return { filter, setFilter, viewId: state.viewId, invalid: state.invalid };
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
  const currency = useCurrency();
  const today = useToday();
  const { accounts, fields } = useLookups();
  return (name: string, select: { filter: TxFilter; except?: readonly Id[] }): ExportSource => {
    const out = new Set(select.except);
    return {
      name: `${t('ledger.title')} ${name} ${today}`,
      sheets: async () => [transactionsToSheet((await fetchAll(select.filter)).filter((r) => !out.has(r.id)), fields, { accounts, currency })],
    };
  };
}

export function useBatches() {
  const ws = useWorkspaceId();
  return useCuadraQuery<Batch[]>({ key: ['ledger.batches', ws], tables: ['batches', 'transactions'], fn: (c) => c.batches.list(ws, { limit: 1000 }) });
}

export function useBatch(id: Id | undefined) {
  const ws = useWorkspaceId();
  return useCuadraQuery<Batch>({
    key: ['ledger.batch', ws, id ?? ''],
    tables: [...TX_TABLES],
    fn: (c) => c.batches.get(id ?? ''),
    enabled: id !== undefined,
  });
}
