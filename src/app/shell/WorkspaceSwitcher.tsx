import { ChevronsUpDown, LayoutGrid, Plus } from 'lucide-react';
import { useId, useMemo, useRef, useState, type CSSProperties } from 'react';
import { useToday } from '../state/day';
import { useT } from '../../i18n';
import { formatRelativeDay } from '../../i18n/format';
import { AmountText, Banner, ButtonGroup, EmptyState, Input, List, ListItem, SpaceMark } from '../../ui';
import { htmlAttrs } from '../../ui/lib';
import { useOptionalWorkspaceId, useWorkspaces } from '../data/hooks';
import { hrefOf } from '../registry/links';
import { useGo } from '../registry/navigation';
import { filterAndSortWorkspaces, type SwitcherSort } from './switcher';

/** Con menos espacios que estos, buscar y ordenar estorban más de lo que ayudan. */
const TOOLS_FROM = 7;

/** Cambio de espacio en el riel: el disparador enseña el abierto y la lista sale pegada a él. En el teléfono, `SpaceDoor`. */
export function WorkspaceSwitcher({ wsId: given }: { wsId?: string }) {
  const t = useT();
  const go = useGo();
  const routeId = useOptionalWorkspaceId();
  const wsId = given ?? routeId;
  const list = useWorkspaces();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<SwitcherSort>('recent');
  const popRef = useRef<HTMLDivElement>(null);
  const popId = useId();
  const anchor = `--ws${useId().replace(/[^a-zA-Z0-9]/g, '')}`;

  const current = list.data?.find((w) => w.id === wsId);
  const shown = useMemo(() => filterAndSortWorkspaces(list.data ?? [], query, sort), [list.data, query, sort]);
  const today = useToday();

  const close = () => {
    setQuery('');
    if (popRef.current?.matches(':popover-open') === true) popRef.current.hidePopover();
  };
  // Mientras se leen los espacios no se dice «Sin espacio»: eso queda para cuando la lista ya llegó y el id no está.
  const loading = list.data === undefined && !list.isError;
  const triggerLabel = loading && current === undefined ? t('common.switcher.triggerLoading') : t('common.switcher.trigger', { name: current?.name ?? t('common.switcher.none') });

  const open = (to: string) => {
    close();
    go(to);
  };
  const tools = (list.data?.length ?? 0) >= TOOLS_FROM;
  const body = (
    <div className="switcher">
      {tools ? (
        <div className="switcher__tools">
          <Input type="search" placeholder={t('common.switcher.search')} aria-label={t('common.switcher.search')} value={query} onChange={(e) => setQuery(e.target.value)} autoComplete="off" />
          <ButtonGroup
            label={t('common.switcher.sort')}
            options={[
              { value: 'recent', label: t('common.switcher.recent') },
              { value: 'name', label: t('common.switcher.az') },
            ]}
            value={sort}
            onChange={setSort}
          />
        </div>
      ) : null}
      {list.isError ? (
        <Banner tone="error" title={t('common.switcher.error')} />
      ) : list.data !== undefined && shown.length === 0 ? (
        <EmptyState message={t(list.data.length === 0 ? 'common.switcher.empty' : 'common.switcher.noMatch')} />
      ) : (
        <List label={t('common.switcher.title')}>
          {shown.map((ws) => (
            <ListItem
              key={ws.id}
              lead={<SpaceMark id={ws.id} name={ws.name} color={ws.color} />}
              title={ws.name}
              meta={
                <>
                  <AmountText minor={ws.balanceMinor} currency={ws.currency} />
                  {ws.isDemo ? ` · ${t('common.switcher.demo')}` : null}
                  {' · '}
                  {ws.lastMovementDate === null ? t('common.switcher.accounts', { n: ws.accountCount }) : t('common.switcher.last', { when: formatRelativeDay(ws.lastMovementDate, today) })}
                </>
              }
              selected={ws.id === wsId}
              href={hrefOf(`/e/${ws.id}`)}
              onOpen={() => open(`/e/${ws.id}`)}
            />
          ))}
        </List>
      )}
      <List>
        <ListItem icon={LayoutGrid} title={t('common.switcher.all')} href={hrefOf('/')} onOpen={() => open('/')} />
        <ListItem icon={Plus} title={t('common.switcher.new')} href={hrefOf('/bienvenida')} onOpen={() => open('/bienvenida')} />
      </List>
    </div>
  );

  const trigger = (
    <button
      type="button"
      className="ws-trigger"
      aria-label={triggerLabel}
      title={triggerLabel}
      style={{ anchorName: anchor } as CSSProperties}
      popoverTarget={popId}
    >
      <SpaceMark id={current?.id ?? ''} name={current?.name ?? ''} color={current?.color ?? null} size="2.5rem" />
      {current === undefined && loading ? (
        <span className="ws-trigger__name ws-trigger__name--loading" aria-hidden />
      ) : (
        <span className="ws-trigger__name">{current?.name ?? t('common.switcher.none')}</span>
      )}
      <ChevronsUpDown aria-hidden className="ws-trigger__caret" />
    </button>
  );

  return (
    <>
      {trigger}
      <div
        ref={popRef}
        id={popId}
        className="ui-pop switcher-pop"
        style={{ positionAnchor: anchor } as CSSProperties}
        aria-label={t('common.switcher.title')}
        {...htmlAttrs({ popover: 'auto' })}
        onToggle={(e) => {
          if ((e as unknown as ToggleEvent).newState !== 'open') setQuery('');
          else requestAnimationFrame(() => popRef.current?.querySelector<HTMLElement>('input, [aria-current], a')?.focus());
        }}
      >
        {body}
      </div>
    </>
  );
}
