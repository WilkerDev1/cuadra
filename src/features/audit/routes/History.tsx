// Historial: qué cambió en el libro, contado por días. Lo primero son los cambios; arriba, una sola fila con el periodo, los
// filtros y lo que un contador mira primero.
import { useCallback, useMemo, useState, type RefObject } from 'react';
import { useSearchParams } from 'react-router';
import { SlidersHorizontal } from 'lucide-react';
import { keepPreviousData, useInfiniteQuery } from '@tanstack/react-query';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useAccounts, useSpaceProfile, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { exportTranslate } from '../../../app/data/sheets';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useChangeContext } from '../../../app/record/ChangeHistory';
import { useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { placeOf } from '../../../app/state/dayList';
import { useListKeys } from '../../../app/state/useListKeys';
import { useTokenPx, useVirtualDays } from '../../../app/state/useVirtualDays';
import { useGo } from '../../../app/registry/navigation';
import { errorMessage } from '../../../app/data/errorMessage';
import { useUiStore } from '../../../app/state/uiStore';
import type { AuditEntry } from '../../../core';
import { useT } from '../../../i18n';
import { formatDayTitle } from '../../../i18n/format';
import { Banner, Button, Chip, cx, EmptyState, FilterChips, PageHeader, PeriodPicker, Skeleton } from '../../../ui';
import { HistoryFilters } from '../components/HistoryFilters';
import { auditDefs } from '../data';
import { BundleRow, StoryRow, type RowContext } from '../components/StoryRow';
import { historySheet } from '../exportAudit';
import { AUDIT_PERIODS, changedSince, filtersFromParams, filtersToParams, isFiltered, localDay, mergePages, NO_FILTERS, quickFilters, quickOf, sinceClosed, toQuery, undoReport, groupUndone, WHOLE_GROUP, type AuditFilters, type ChangeContext, type Quick } from '../model';
import { flatten, tell, type Story, type StoryItem } from '../story';
import '../audit.css';

const PAGE = 100;
const EXPORT_PAGE = 500;
const EXPORT_MAX_PAGES = 40;

export function Component() {
  const t = useT('auditlog');
  const tAll = useT();
  const wsId = useWorkspaceId();
  const cuadra = useCuadra();
  const today = useToday();
  const { rules, modules } = useSpaceProfile();
  const [params, setParams] = useSearchParams();
  const filters = useMemo(() => filtersFromParams(params), [params]);
  const query = useMemo(() => toQuery(filters, today, rules), [filters, today, rules]);
  const setFilters = (next: AuditFilters) => setParams(filtersToParams(next), { replace: true, preventScrollReset: true });
  const [choosing, setChoosing] = useState(false);

  const accounts = useAccounts({ includeArchived: true }).data;
  const workspace = useWorkspace().data;
  const closing = useCuadraQuery(queryDefs.closing(wsId)).data?.closing ?? null;
  const closedOn = closing === null ? null : localDay(closing.closedAt);
  const quick = quickOf(filters, closedOn);
  const ctx = useChangeContext();
  // Solo se mira al abrir los filtros: quien no usa asistente no lo ve ni lo paga.
  const assisted = useCuadraQuery({ ...queryDefs.audit(wsId, { assisted: true, limit: 1 }), enabled: choosing }).data;

  const listed = auditDefs.history(wsId, query, PAGE);
  const pages = useInfiniteQuery({
    queryKey: listed.key,
    queryFn: ({ pageParam }) => listed.fn(cuadra, pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => last.nextCursor ?? undefined,
    placeholderData: keepPreviousData,
    meta: { tables: listed.tables },
  });
  const closedAt = closing?.closedAt ?? null;
  const entries = useMemo(() => sinceClosed(mergePages(pages.data?.pages ?? []), quick, closedAt), [pages.data, quick, closedAt]);

  const source: ExportSource = {
    name: `${t('title')} ${workspace?.name ?? ''} ${today}`,
    sheets: async () => {
      if (workspace === undefined) return [];
      const all: AuditEntry[] = [];
      let cursor: string | undefined;
      for (let i = 0; i < EXPORT_MAX_PAGES; i += 1) {
        const page = await cuadra.audit.list(wsId, { ...query, limit: EXPORT_PAGE, ...(cursor === undefined ? {} : { cursor }) });
        all.push(...page.items);
        if (page.nextCursor === null) break;
        cursor = page.nextCursor;
      }
      return [historySheet(sinceClosed(all, quick, closedAt), { accounts: accounts ?? [], currency: workspace.currency, amountHeader: t('export.amount'), change: ctx, emptyValue: t('empty.value') }, exportTranslate(tAll))];
    },
  };

  const accountName = useMemo(() => new Map((accounts ?? []).map((a) => [a.id, a.name])), [accounts]);
  // Lo que un atajo ya dice no se repite debajo.
  const chips = quick === 'voided' ? [] : [
    ...(filters.group === null ? [] : [{ id: 'group', label: t('filter.action'), value: t(`group.${filters.group}`), without: { ...filters, group: null } }]),
    ...(filters.thing === null ? [] : [{ id: 'thing', label: t('filter.thing'), value: t(`thing.${filters.thing}`), without: { ...filters, thing: null } }]),
    ...(filters.accountId === null ? [] : [{ id: 'account', label: t('filter.account'), value: accountName.get(filters.accountId) ?? '', without: { ...filters, accountId: null } }]),
    ...(filters.assisted ? [{ id: 'who', label: t('filter.who'), value: filters.via === null ? t('who.assistant') : t(`via.${filters.via}`), without: { ...filters, assisted: false, via: null } }] : []),
  ];
  // El atajo puesto queda a la vista: en el teléfono la fila se desliza y puede haber quedado fuera.
  const chosen = useCallback((el: HTMLButtonElement | null) => {
    const strip = el?.parentElement;
    if (el != null && strip != null) strip.scrollTo({ left: el.offsetLeft + el.offsetWidth / 2 - strip.clientWidth / 2 });
  }, []);
  // «Desde el cierre» solo pone y quita su corte: lo demás que esté filtrado se queda.
  const toggle = (id: Quick): AuditFilters => {
    if (id === 'voided') return quick === id ? NO_FILTERS : quickFilters(id, today);
    const { period } = quick === id ? NO_FILTERS : quickFilters(id, closedOn ?? today);
    return { ...filters, period };
  };
  const shortcut = (id: Quick) => (
    <Chip ref={quick === id ? chosen : undefined} selected={quick === id} onClick={() => setFilters(toggle(id))}>
      {t(`quick.${id}`)}
    </Chip>
  );

  // Junto al título solo donde caben los dos: antes, las pestañas se quedarían a medias.
  const beside = useBreakpoint() === 'wide';
  const tools = (
    <div className="aud-tools" role="group" aria-label={t('filter.group')}>
      <PeriodPicker value={filters.period} onChange={(period) => setFilters({ ...filters, period })} today={today} presets={AUDIT_PERIODS} />
      <Chip icon={SlidersHorizontal} onClick={() => setChoosing(true)} aria-haspopup="dialog">
        {t('filter.group')}
      </Chip>
      {shortcut('voided')}
      {closedOn === null ? null : shortcut('sinceClosing')}
    </div>
  );

  return (
    <div className="aud">
      <PageHeader
        title={t('title')}
        actions={<ExportButton source={source} disabled={workspace === undefined || entries.length === 0} />}
        {...(beside ? { tools } : {})}
      />
      {beside ? null : tools}
      {chips.length === 0 ? null : (
        <FilterChips
          filters={chips.map(({ without, ...c }) => ({ ...c, onOpen: () => setChoosing(true), onRemove: () => setFilters(without) }))}
          onClear={() => setFilters({ ...NO_FILTERS, period: filters.period })}
        />
      )}
      {pages.isError ? (
        <Banner tone="warn" action={<Button onClick={() => void pages.refetch()}>{t('retry')}</Button>}>
          {t('error')}
        </Banner>
      ) : pages.data === undefined ? (
        <Skeleton label={t('loading')} rows={6} />
      ) : entries.length === 0 ? (
        <EmptyState
          message={t(quick === 'voided' ? 'emptyVoided' : isFiltered(filters) ? 'emptyFiltered' : 'empty')}
          {...(isFiltered(filters) ? { action: <Button onClick={() => setFilters(NO_FILTERS)}>{t('clear')}</Button> } : {})}
        />
      ) : (
        <Days
          entries={entries}
          more={pages.hasNextPage}
          loadMore={() => {
            if (pages.hasNextPage && !pages.isFetching) void pages.fetchNextPage();
          }}
          row={{ ws: wsId, ctx, accountName: (id) => (id === null ? null : (accountName.get(id) ?? null)) }}
        />
      )}
      <HistoryFilters open={choosing} filters={filters} accounts={accounts ?? []} modules={modules} assisted={filters.assisted || (assisted?.items.length ?? 0) > 0} onChange={setFilters} onClose={() => setChoosing(false)} />
    </div>
  );
}

function Days({ entries, more, loadMore, row }: { entries: readonly AuditEntry[]; more: boolean; loadMore: () => void; row: Pick<RowContext, 'ws' | 'ctx' | 'accountName'> }) {
  const t = useT('auditlog');
  const today = useToday();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const stories = useMemo(() => tell(entries), [entries]);
  const items = useMemo(() => flatten(stories, open), [stories, open]);
  const undo = useUndo(row.ws, row.ctx);

  const rows = useMemo(() => items.filter((it) => it.type !== 'day'), [items]);
  const px = useTokenPx({ row: 'calc(var(--row-h) + 1.5rem)', day: 'var(--ctl-h)', above: 'var(--sticky-top)' });
  const scrollTo = (i: number) => v.scrollToIndex(items.indexOf(rows[i]!));
  const keys = useListKeys({ rows: rows.map((it) => rowId(it)), scrollTo });
  const { v, virtual, margin, active } = useVirtualDays(items, { ref: keys.ref, ...px, onEnd: loadMore });
  const toggle = useCallback((key: string) => setOpen((now) => new Set(now.has(key) ? [...now].filter((k) => k !== key) : [...now, key])), []);
  // El botón se apaga mientras deshace y luego se va: el foco vuelve a la entrada que se deshizo.
  const onUndo = (story: Story) => undo.mutate(story, { onSuccess: () => { if (document.activeElement === document.body) keys.ref.current?.querySelector<HTMLElement>(`[data-row="${CSS.escape(story.key)}"] .ui-row__main`)?.focus({ preventScroll: true }); } });
  const ctx: RowContext = { ...row, undoing: undo.isPending ? undo.variables.key : null, onUndo };

  return (
    <>
      <div ref={keys.ref as RefObject<HTMLDivElement | null>} role="list" aria-label={t('listLabel')} className="aud-list" style={{ blockSize: v.getTotalSize() }}>
        {virtual.map((vi) => {
          const item = items[vi.index];
          if (item === undefined) return null;
          const stuck = vi.index === active;
          const at = { ref: v.measureElement, 'data-index': vi.index, role: 'listitem', ...(stuck ? {} : { style: { transform: `translateY(${vi.start - margin}px)` } }) };
          if (item.type === 'day')
            return (
              <div key={vi.key} {...at} className={cx('aud-day', stuck ? 'aud-day--stuck' : 'aud-at')}>
                <h2>{formatDayTitle(item.day, today)}</h2>
              </div>
            );
          const place = placeOf(items, vi.index);
          return (
            <div key={vi.key} {...at} className="aud-at">
              {item.type === 'story' && item.story.parts.length > 0 ? (
                <BundleRow story={item.story} place={place} open={open.has(item.key)} onToggle={toggle} row={ctx} />
              ) : (
                <StoryRow story={item.story} place={place} part={item.type === 'part'} said={item.type === 'part' && item.said} row={ctx} />
              )}
            </div>
          );
        })}
      </div>
      {more ? <Skeleton rows={2} /> : null}
    </>
  );
}

const rowId = (it: StoryItem): string => (it.type === 'day' ? it.key : it.story.key);

/** Deshacer lo que se hizo de una vez. Lo que se tocó después se respeta: eso lo decide el núcleo. */
function useUndo(ws: string, ctx: ChangeContext) {
  const t = useT();
  const go = useGo();
  const pushToast = useUiStore((s) => s.pushToast);
  const refused = (error: unknown, whole: readonly AuditEntry[]) => {
    const what = changedSince(error, whole, ctx, ws);
    if (what === null) return void pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    const to = what.to;
    pushToast({ message: 'auditlog.undo.changed', params: { what: what.name }, tone: 'warn', ...(to === null ? {} : { action: { label: 'auditlog.undo.see', run: () => go(to) } }) });
  };
  return useCuadraMutation(
    async (c, story: Story) => {
      const { id, group } = story.head;
      // El grupo entero, no lo que la fila enseña: de ahí salen lo que queda a la vista y lo que cambió.
      let whole: readonly AuditEntry[] = [];
      try {
        if (group === undefined) {
          const done = await c.undo.action(id);
          return { ...done, value: undoReport(done.value.done, done.value.kept, t) };
        }
        whole = (await c.audit.list(ws, { group, limit: WHOLE_GROUP })).items;
        const { filed } = await c.undo.outlook(ws, group);
        const run = await c.undo.group(null, ws, group);
        return { value: run.status === 'already' ? undoReport(0, [], t) : groupUndone(whole, t, filed), warnings: [], auditActionId: null };
      } catch (error) {
        refused(error, whole);
        throw error;
      }
    },
    { successToast: (said) => said, errorToast: false },
  );
}
