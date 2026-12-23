// /e/:wsId/movimientos: todos los movimientos del espacio, con su total, sus filtros y sus vistas.
import { useEffect, useState } from 'react';
import { Layers } from 'lucide-react';
import type { DateRange } from '../../../core';
import { ExportButton, exportItems, useExport } from '../../../app/data/ExportButton';
import { useViews, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { normalizeFilter } from '../../../app/data/txFilterUrl';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useT } from '../../../i18n';
import { Banner, Menu, PageHeader } from '../../../ui';
import { FilterBar } from '../components/FilterBar';
import type { FilterSection } from '../components/FilterSheet';
import { LedgerView } from '../components/LedgerView';
import { useExportSource, useUrlFilter } from '../data';
import { filterChips } from '../logic/filterChips';
import '../ledger.css';

const DEFAULT_PERIOD: DateRange = { preset: 'this_month' };

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const workspace = useWorkspace();
  const exportSource = useExportSource();
  const roomy = atLeast(useBreakpoint(), 'medium');
  const { filter, setFilter, viewId, invalid } = useUrlFilter({ defaultPeriod: DEFAULT_PERIOD });
  const views = useViews('filter');
  const sheet = useState<FilterSection | null>(null);

  const source = exportSource(workspace.data?.name ?? '', { filter });
  // En el móvil, exportar va dentro del ⋯: el sitio de la cabecera es del título.
  const file = useExport(source);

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

  return (
    <div className="lg">
      <PageHeader
        title={t('ledger.title')}
        actions={
          <>
            {roomy ? <ExportButton source={source} /> : null}
            <Menu label={t('ledger.more')} items={[...(roomy ? [] : exportItems(file, t)), { id: 'batches', label: t('ledger.batches.title'), icon: Layers, onSelect: () => go(`/e/${ws}/lotes`) }]} />
          </>
        }
      />
      {file.print}
      {invalid ? <Banner tone="info">{t('ledger.filter.invalidLink')}</Banner> : null}
      <FilterBar filter={filter} setFilter={setFilter} defaultPeriod={DEFAULT_PERIOD} views sheet={sheet} />
      <LedgerView
        filter={filter}
        filtered={filtered}
        onFilter={setFilter}
        onFilterBy={sheet[1]}
        onClearFilters={() => setFilter({ period: DEFAULT_PERIOD })}
        onAllDates={() => setFilter({ ...filter, period: { preset: 'all' } })}
      />
    </div>
  );
}
