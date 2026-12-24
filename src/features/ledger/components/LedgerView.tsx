// Los movimientos de un filtro: su total y sus filas, por día. En pantallas estrechas, una lista con acciones al
// deslizar (`LedgerRows`); a lo ancho, una tabla (`LedgerTable`). Se pueden marcar varias y cambiarlas juntas.
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react';
import type { Id, TransactionRow, TxFilter } from '../../../core';
import { errorMessage } from '../../../app/data/errorMessage';
import { useInfiniteTransactions, useWorkspaceId } from '../../../app/data/hooks';
import { useMomentIn } from '../../../app/moments';
import { useOpenDetail } from '../../../app/registry/inspector';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useListKeys } from '../../../app/state/useListKeys';
import { useSelection, type Selection } from '../../../app/state/useSelection';
import { useT } from '../../../i18n';
import { Banner, Button, Skeleton } from '../../../ui';
import { useCurrency, useLookups } from '../data';
import { collapseTransfers, groupByDay, withParts, type LedgerItem } from '../logic/days';
import { rowItems } from '../logic/select';
import { EmptyLedger } from './EmptyLedger';
import type { FilterSection } from './FilterSheet';
import { LedgerRows } from './LedgerRows';
import { LedgerTable } from './LedgerTable';
import { ListTools } from './ListTools';
import { useMarked } from './Marked';
import type { RowCtx } from './rowParts';
import { TotalsBar } from './TotalsBar';
import { useVoid } from './useVoid';

export const PAGE = 200;
/** Desde cuántos rem es una tabla. */
const TABLE_MIN = 40;

export interface LedgerViewProps {
  filter: TxFilter;
  /** Hay algo que quitar: sin movimientos se ofrece quitarlo, no anotar el primero. */
  filtered: boolean;
  onClearFilters?: () => void;
  /** Quita solo el límite de fechas (conserva los demás filtros). Sin él no se ofrece. */
  onAllDates?: () => void;
  /** Muestra la barra de totales del filtro. */
  totals?: boolean;
  /** Tocar «Entró» o «Salió» deja solo eso, y tocarlo otra vez lo quita. */
  onFilter?: (filter: TxFilter) => void;
  /** Abre los filtros por uno: las cabeceras de la tabla. */
  onFilterBy?: (section: FilterSection) => void;
  emptyMessage?: string;
  /** Aquí deja cómo empezar a elegir varios, para el ⋯ de la pantalla: en el teléfono no hay otro botón. */
  pick: RefObject<() => void>;
}

/** Lo que necesitan la lista y la tabla. */
export interface LedgerListProps {
  items: readonly LedgerItem[];
  ids: readonly Id[];
  ctx: RowCtx;
  /** La fila que se acaba de anotar. */
  entering: Id | null;
  selection: Selection;
  keys: { ref: RefObject<HTMLElement | null>; scrollTo: RefObject<(index: number) => void> };
  openParts: ReadonlySet<Id>;
  onToggleParts: (id: Id) => void;
  onOpen: (row: TransactionRow) => void;
  onEnd: () => void;
}

export function LedgerView({ filter, filtered, onClearFilters, onAllDates, totals = true, onFilter, onFilterBy, emptyMessage, pick }: LedgerViewProps) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const { accounts, fields } = useLookups();
  // Tabla solo si cabe: con la ficha al lado o la letra grande puede no llegar.
  const [box, width] = useWidthRem();
  const wide = atLeast(useBreakpoint(), 'expanded') && width >= TABLE_MIN;
  const query = useInfiniteTransactions(filter, { limit: PAGE });
  const { askVoid, voidDialog } = useVoid();
  const beside = useOpenDetail() !== null;

  const rows = useMemo(() => collapseTransfers(query.data?.pages.flatMap((p) => p.items) ?? [], filter.accountIds), [query.data, filter.accountIds]);
  // Solo lo que se ve: un día a medias por la paginación todavía no está en la lista.
  const days = useMemo(() => groupByDay(rows, { hasMore: query.hasNextPage }), [rows, query.hasNextPage]);
  const [openParts, setOpenParts] = useState<ReadonlySet<Id>>(() => new Set());
  const items = useMemo(() => withParts(days, openParts), [days, openParts]);
  const ids = useMemo(() => rowItems(days).map((it) => it.row.id), [days]);
  const first = query.data?.pages[0];
  const total = Math.max(first?.totals.count ?? 0, ids.length);
  const selection = useSelection(ids, { total, resetKey: JSON.stringify(filter) });
  useStaleMarks(selection, ids, total);
  // En el teléfono, «Elegir» va en el ⋯ de la pantalla: aquí gastaba un renglón antes del primer movimiento.
  const compact = useBreakpoint() === 'compact';
  useEffect(() => {
    pick.current = selection.start;
  }, [pick, selection.start]);
  const marked = useMarked({ filter, items: days, selection, netMinor: first?.totals.netMinor ?? 0, onVoid: (x) => void askVoid(x) });

  const open = useCallback((row: { id: Id }, options?: { replace: boolean }) => go(`/e/${ws}/movimientos/${row.id}`, options), [go, ws]);
  const scrollTo = useRef<(index: number) => void>(() => undefined);
  const { ref } = useListKeys<HTMLElement>({
    rows: ids,
    selection,
    actions: marked.keys,
    scrollTo: (i) => scrollTo.current(items.findIndex((it) => it.type === 'row' && it.row.id === ids[i])),
    // Con la ficha al lado, `J` y `K` la van cambiando.
    ...(beside ? { onMove: (id) => open({ id }, { replace: true }) } : {}),
  });
  const { hasNextPage, isFetchingNextPage, fetchNextPage } = query;
  const more = useCallback(() => {
    if (hasNextPage && !isFetchingNextPage) void fetchNextPage();
  }, [hasNextPage, isFetchingNextPage, fetchNextPage]);
  const toggleParts = useCallback((id: Id) => setOpenParts((now) => (now.has(id) ? new Set([...now].filter((x) => x !== id)) : new Set([...now, id]))), []);
  const entering = useEntering(rows);

  if (query.isPending)
    return (
      <div ref={box}>
        <Skeleton rows={8} />
      </div>
    );
  if (query.isError)
    return (
      <Banner tone="warn" title={t('ledger.error.load')} action={<Button onClick={() => void query.refetch()}>{t('ledger.retry')}</Button>}>
        {errorMessage(query.error, t)}
      </Banner>
    );

  const list: LedgerListProps = {
    items,
    ids,
    ctx: { accounts, fields, currency, singleAccount: filter.accountIds?.length === 1 },
    entering,
    selection,
    keys: { ref, scrollTo },
    openParts,
    onToggleParts: toggleParts,
    onOpen: open,
    onEnd: more,
  };
  return (
    <div ref={box} className="lg-view">
      {items.length === 0 || (compact && !totals) ? null : (
        <div className="lg-over">
          {totals && first !== undefined ? <TotalsBar cash={first.cash} totals={first.totals} currency={currency} filter={filter} {...(onFilter === undefined ? {} : { onFilter })} /> : null}
          {compact ? null : <ListTools selection={selection} columns={wide} />}
        </div>
      )}
      {items.length === 0 ? (
        <EmptyLedger
          filter={filter}
          filtered={filtered}
          message={emptyMessage ?? t('ledger.start.none')}
          {...(onClearFilters === undefined ? {} : { onClearFilters })}
          {...(onAllDates === undefined ? {} : { onAllDates })}
        />
      ) : wide ? (
        <LedgerTable {...list} width={width} {...(onFilterBy === undefined ? {} : { onFilter: onFilterBy })} />
      ) : (
        <LedgerRows {...list} onVoid={(r) => void askVoid({ id: r.id, label: r.description })} />
      )}
      {isFetchingNextPage ? <p className="lg-more">{t('ledger.loadingMore')}</p> : null}
      {voidDialog}
      {marked.bar}
    </div>
  );
}

/** Lo que mide de ancho un elemento, en rem: cuenta el panel abierto y el texto grande. */
function useWidthRem(): [(el: HTMLElement | null) => (() => void) | undefined, number] {
  const [width, setWidth] = useState(0);
  const ref = useCallback((el: HTMLElement | null) => {
    if (el === null) return undefined;
    const read = () => setWidth(Math.floor(el.clientWidth / parseFloat(getComputedStyle(document.documentElement).fontSize)));
    read();
    const watch = new ResizeObserver(read);
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  return [ref, width];
}

/** Tras un cambio, una fila marcada puede salir del filtro («sin categoría»): entonces no queda nada marcado a ciegas. */
function useStaleMarks(selection: Selection, ids: readonly Id[], total: number) {
  const before = useRef(total);
  const { active, whole, clear } = selection;
  const here = useMemo(() => new Set(ids), [ids]);
  const gone = active && (whole ? before.current !== total : selection.ids.some((id) => !here.has(id)));
  useEffect(() => {
    before.current = total;
    if (gone) clear();
  }, [gone, clear, total]);
}

/** La fila que se acaba de anotar, o `null`. De una transferencia se ve un solo lado, y puede ser cualquiera de los dos. */
function useEntering(rows: readonly TransactionRow[]): Id | null {
  const ids = useMemo(() => new Set(rows.flatMap((r) => (r.counterpart === null ? [r.id] : [r.id, r.counterpart.transactionId]))), [rows]);
  const saved = useMomentIn('record_saved', ids);
  return saved === null ? null : (rows.find((r) => r.id === saved || r.counterpart?.transactionId === saved)?.id ?? null);
}
