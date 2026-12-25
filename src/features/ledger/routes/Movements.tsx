// /e/:wsId/movimientos: todos los movimientos del espacio, con su total, sus filtros y sus vistas.
import { useEffect, useRef, useState } from 'react';
import { CheckCheck, Layers, List as ListIcon, Table2 } from 'lucide-react';
import type { DateRange, TransactionRow, TxFilter } from '../../../core';
import { ExportButton } from '../../../app/data/ExportButton';
import { useViews, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { normalizeFilter } from '../../../app/data/txFilterUrl';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useCanStart } from '../../../app/registry/start';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useUiStore } from '../../../app/state/uiStore';
import { useT } from '../../../i18n';
import { Banner, FEW, IconButton, Menu } from '../../../ui';
import { FilterBar, Filters } from '../components/FilterBar';
import type { FilterSection } from '../components/FilterSheet';
import { StartLedger } from '../components/Leaf';
import { LedgerView } from '../components/LedgerView';
import { useLedgerRows } from '../components/useLedgerRows';
import { useTypedSearch } from '../components/useTypedSearch';
import { useExportSource, useUrlFilter } from '../data';
import { filterChips } from '../logic/filterChips';
import type { Order } from '../logic/order';
import { within } from '../logic/rhythm';
import '../ledger.css';

const DEFAULT_PERIOD: DateRange = { preset: 'this_month' };

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const workspace = useWorkspace();
  const exportSource = useExportSource();
  const { filter, setFilter, stretch, setStretch, order, setOrder, viewId, invalid } = useUrlFilter({ defaultPeriod: DEFAULT_PERIOD });
  const views = useViews('filter');
  const sheet = useState<FilterSection | null>(null);
  const size = useBreakpoint();
  const compact = size === 'compact';
  const as = useUiStore((s) => s.movementsAs);
  const setAs = useUiStore((s) => s.setMovementsAs);
  const canTable = atLeast(size, 'expanded');
  const pick = useRef<() => void>(() => undefined);
  const search = useRef<HTMLInputElement>(null);
  const typed = useTypedSearch(filter, setFilter, DEFAULT_PERIOD);

  // `?vista=<id>`: abrir la vista y reescribir la URL con su filtro.
  useEffect(() => {
    if (viewId === null || views.data === undefined) return;
    const view = views.data.find((v) => v.id === viewId);
    const f = view?.recipe.filter;
    setFilter(f === undefined ? filter : normalizeFilter({ ...f, period: f.period ?? { preset: 'all' } }), { replace: true });
  }, [viewId, views.data, filter, setFilter]);

  const filtered =
    filterChips(filter, { accounts: [], fields: [], money: String, date: String, t }).length > 0 ||
    JSON.stringify(filter.period) !== JSON.stringify(DEFAULT_PERIOD);
  const leaf = useLeaf(within(filter, stretch), order, filtered);
  const batches = { id: 'batches', label: t('ledger.batches.title'), icon: Layers, onSelect: () => go(`/e/${ws}/lotes`) };
  /** Lo que ya está escrito, cuando cabe en la hoja: se enseña con la invitación a anotar. */
  const start = leaf ?? null;
  const actions =
    leaf === undefined ? null : leaf !== null ? (
      leaf.length === 0 ? null : <Menu label={t('ledger.more')} items={[batches]} />
    ) : (
      <>
        {canTable ? <IconButton icon={as === 'table' ? ListIcon : Table2} label={t(as === 'table' ? 'ledger.table.off' : 'ledger.table')} onClick={() => setAs(as === 'table' ? 'days' : 'table')} /> : null}
        <ExportButton source={exportSource(workspace.data?.name ?? '', { filter: within(filter, stretch) })} />
        <Menu
          label={t('ledger.more')}
          items={[
            ...(compact ? [{ id: 'pick', label: t('ledger.pickMany'), icon: CheckCheck, onSelect: () => pick.current() }] : []),
            batches,
          ]}
        />
      </>
    );

  return (
    <div className="lg">
      {/* Hasta saber si hay algo, sin filtros: aparecían y se iban al abrir un libro sin estrenar. */}
      <FilterBar
        bare={leaf !== null}
        title={t('ledger.title')}
        filter={filter}
        setFilter={setFilter}
        defaultPeriod={DEFAULT_PERIOD}
        search={search}
        typed={typed}
        sheet={sheet}
        actions={actions}
      />
      {start === null ? null : <StartLedger written={start} />}
      {start === null && invalid ? <Banner tone="info">{t('ledger.filter.invalidLink')}</Banner> : null}
      {start !== null ? null : (
        <LedgerView
          filter={filter}
          filtered={filtered}
          pick={pick}
          stretch={stretch}
          onStretch={setStretch}
          order={order}
          onOrder={setOrder}
          onFilter={setFilter}
          onFilterBy={sheet[1]}
          onClearFilters={() => setFilter({ period: DEFAULT_PERIOD })}
          onAllDates={() => setFilter({ ...filter, period: { preset: 'all' } })}
        >
          <Filters filter={filter} setFilter={setFilter} typed={typed} onSection={sheet[1]} onSearch={() => search.current?.focus()} />
        </LedgerView>
      )}
    </div>
  );
}

const EVERYTHING: TxFilter = { period: { preset: 'all' }, status: 'all' };

/** Los del libro entero cuando caben en una hoja, ninguno incluido. `null` si son más; `undefined` mientras no se sabe. */
function useLeaf(filter: TxFilter, order: Order, filtered: boolean): readonly TransactionRow[] | null | undefined {
  // La misma consulta que la lista: si ya trae de sobra, la del libro entero no se pide (suma sus totales: en un libro
  // grande era lo más caro de abrir Movimientos).
  const list = useLedgerRows(filter, order).data;
  const here = list?.pages[0]?.items.length ?? 0;
  const few = !filtered && list !== undefined && here <= FEW;
  const all = useCuadraQuery({ ...queryDefs.transactions(useWorkspaceId(), EVERYTHING, { limit: FEW + 1 }), enabled: few }).data;
  // A quien no se le invita a anotar, la lista de siempre.
  const can = useCanStart();
  if (filtered || here > FEW) return null;
  if (all === undefined || can === null) return undefined;
  if (all.items.length === 0) return [];
  return !can || all.items.length > FEW || all.totals.voidedCount > 0 ? null : all.items;
}
