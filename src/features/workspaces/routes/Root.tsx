import { Archive, ArchiveRestore, BookOpen, FolderOpen, Settings, Plus, Trash2, UserPlus } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Navigate, useLocation } from 'react-router';
import { useDemoPending, useWorkspaces } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { PurgeDialog, settingsHome } from '../../../app/settings';
import { useUiStore } from '../../../app/state/uiStore';
import type { WorkspaceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, BootScreen, Button, EmptyState, Input, LeafRows, Segmented, Skeleton, StartLead, Wordmark, type MenuItem, type Tint } from '../../../ui';
import { ActiveRow, ArchivedRow, PendingRow } from '../components/WorkspaceRow';
import { Portfolio } from '../components/Portfolio';
import { filterAndSort, resolveRoot, showsTools, splitWorkspaces, type WorkspaceSort } from '../logic';
import { workspacesDefs } from '../data';
import { workMonth } from '../portfolio';
import '../workspaces.css';

/**
 * ¿Es esta la primera entrada de la sesión (se acaba de abrir la app en `/`)? React Router marca con `idx: 0` el
 * estado del historial en que arrancó; cualquier navegación posterior (el enlace «Ver todos», Atrás desde otra
 * pantalla, un cambio manual del hash) tiene otro valor y debe mostrar el selector, no rebotar al último espacio.
 */
function isAppEntry(): boolean {
  return (window.history.state as { idx?: number } | null)?.idx === 0;
}

export function Component() {
  const t = useT();
  const list = useWorkspaces({ includeArchived: true });
  const lastId = useUiStore((s) => s.lastWorkspaceId);
  const [initialEntry] = useState(isAppEntry);
  // «Llevo cuentas de clientes» viene aquí sin ningún espacio todavía: es donde se abre un libro o se crea un cliente.
  const clients = (useLocation().state as { clients?: boolean } | null)?.clients === true;
  const target = useMemo(
    () => (list.data === undefined ? null : clients ? ({ kind: 'select' } as const) : resolveRoot(list.data, lastId, initialEntry)),
    // `lastId` cambia al visitar un espacio; solo cuenta al abrir la app, y esa decisión se toma una vez por carga.
    [list.data, initialEntry, clients],
  );

  if (list.isError) {
    return (
      <div className="wsp">
        <Banner
          tone="warn"
          action={
            <Button variant="secondary" onClick={() => void list.refetch()}>
              {t('workspaces.retry')}
            </Button>
          }
        >
          {t('workspaces.error')}
        </Banner>
      </div>
    );
  }
  if (list.data === undefined || target === null) {
    // Al abrir la app se sigue viendo la marca de arranque: el esqueleto espera antes de pintarse y dejaba la página en
    // blanco entre las dos.
    if (initialEntry) return <BootScreen />;
    return (
      <div className="wsp">
        <Skeleton label={t('workspaces.loading')} />
      </div>
    );
  }
  // La pantalla de destino aún se está descargando: mientras, la de arranque, no un vacío.
  if (target.kind === 'redirect') return <><BootScreen /><Navigate to={target.to} replace /></>;
  return <Picker list={list.data} />;
}

function Picker({ list }: { list: readonly WorkspaceSummary[] }) {
  const t = useT();
  const go = useGo();
  const [query, setQuery] = useState('');
  const [sort, setSort] = useState<WorkspaceSort>('recent');
  const [purging, setPurging] = useState<{ ws: WorkspaceSummary; open: boolean } | null>(null);

  const month = workMonth(useToday());
  // Con un solo cliente no hay cartera: la lista de siempre.
  const clients = useCuadraQuery(workspacesDefs.portfolio(month)).data ?? [];
  const hasPortfolio = clients.length > 1;

  const { active: all, archived } = useMemo(() => splitWorkspaces(list), [list]);
  const active = useMemo(() => (hasPortfolio ? all.filter((w) => !clients.some((c) => c.workspaceId === w.id)) : all), [all, clients, hasPortfolio]);
  const shown = useMemo(() => filterAndSort(active, query, sort), [active, query, sort]);
  const tools = showsTools(all.length);
  // Los ejemplos que aún vienen de camino: al final de la lista, y fuera mientras se busca.
  const coming = useDemoPending().data ?? [];
  const arriving = query === '' ? coming : [];

  const archive = useCuadraMutation((c, ws: WorkspaceSummary) => c.workspaces.archive(ws.id), {
    successToast: (w) => ({ key: 'workspaces.toast.archived', params: { name: w.name } }),
    undo: (c, w) => c.workspaces.unarchive(w.id),
  });
  const unarchive = useCuadraMutation((c, ws: WorkspaceSummary) => c.workspaces.unarchive(ws.id), {
    successToast: (w) => ({ key: 'workspaces.toast.unarchived', params: { name: w.name } }),
  });

  const menuFor = (ws: WorkspaceSummary, isArchived: boolean): MenuItem[] => [
    { id: 'edit', label: t('workspaces.edit'), icon: Settings, onSelect: () => go(`${settingsHome(ws.id)}/espacio`) },
    isArchived
      ? { id: 'unarchive', label: t('workspaces.unarchive'), icon: ArchiveRestore, onSelect: () => unarchive.mutate(ws) }
      : { id: 'archive', label: t('workspaces.archive'), icon: Archive, onSelect: () => archive.mutate(ws) },
    { id: 'purge', label: t('workspaces.purge'), icon: Trash2, tone: 'danger', onSelect: () => setPurging({ ws, open: true }) },
  ];

  const menuOf = (id: string): MenuItem[] => {
    const ws = all.find((w) => w.id === id);
    return ws === undefined ? [] : menuFor(ws, false);
  };
  const create = () => go('/bienvenida');
  // Si se viene de las preguntas, siguen siendo las mismas: al acabar, Atrás no pasa otra vez por ellas.
  const from = (useLocation().state as { from?: number } | null)?.from;
  const ask = (to: string) => go(to, { state: { from } });
  // Sin ningún espacio a la vista, las piezas son las que crean: la cabecera no las repite.
  const blank = !hasPortfolio && active.length === 0 && coming.length === 0;
  const tile = (id: string, label: string, icon: typeof Plus, tint: Tint, to: string) => ({ id, label, icon, tint, href: hrefOf(to), onOpen: () => ask(to) });
  // Ordena la lista de espacios: con cartera, los que no son de clientes, que ya vienen por urgencia.
  const sorter = showsTools(active.length).sort ? (
    <Segmented
      label={t('workspaces.sort')}
      options={[
        { value: 'recent', label: t('workspaces.sort.recent') },
        { value: 'name', label: t('workspaces.sort.name') },
      ]}
      value={sort}
      onChange={setSort}
    />
  ) : null;

  return (
    <div className={hasPortfolio ? 'wsp wsp--clients' : 'wsp'}>
      <p className="wsp-brand" aria-hidden="true">
        <Wordmark />
      </p>
      <header className="wsp-head">
        <h1 className="wsp-head__title">{t('workspaces.title')}</h1>
        {blank ? null : (
          <div className="wsp-head__acts">
            <Button variant="secondary" icon={BookOpen} onClick={() => go('/abrir')}>
              {t('review.open.title')}
            </Button>
            <Button variant="primary" icon={Plus} onClick={create} className="wsp-new wsp-new--head">
              {t('workspaces.new')}
            </Button>
          </div>
        )}
      </header>

      {tools.search || (!hasPortfolio && sorter !== null) ? (
        <div className="wsp-tools">
          {tools.search ? (
            <Input
              type="search"
              className="wsp-search"
              placeholder={t('workspaces.search')}
              aria-label={t('workspaces.search')}
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
            />
          ) : null}
          {hasPortfolio ? null : sorter}
        </div>
      ) : null}

      {hasPortfolio ? <Portfolio rows={clients} month={month} query={query} onClear={() => setQuery('')} menuFor={menuOf} /> : null}
      {hasPortfolio && active.length > 0 ? (
        <div className="wsp-clients__head">
          <h2 className="wsp-clients__title">{t('workspaces.others')}</h2>
          {sorter}
        </div>
      ) : null}

      {hasPortfolio && active.length === 0 && arriving.length === 0 ? null : blank ? (
        <EmptyState
          kind="start"
          ask={t('workspaces.start')}
          // La cartera en blanco: toda ella abre el primer cliente.
          lead={
            <StartLead label={t('workspaces.start.client')} tint={1} icon={UserPlus} href={hrefOf('/bienvenida?paso=cliente')} onOpen={() => ask('/bienvenida?paso=cliente')}>
              <LeafRows marks blank={3} />
            </StartLead>
          }
          items={[
            tile('book', t('workspaces.start.book'), FolderOpen, 3, '/abrir'),
            ...(list.some((w) => w.isDemo) ? [] : [tile('demo', t('workspaces.start.demo'), BookOpen, 7, '/bienvenida?demo=1')]),
          ]}
        />
      ) : shown.length === 0 && arriving.length === 0 ? (
        <EmptyState message={t('workspaces.noMatch')} action={<Button onClick={() => setQuery('')}>{t('workspaces.search.clear')}</Button>} />
      ) : (
        <ul className="wsp-list" role="list">
          {shown.map((ws) => (
            <ActiveRow key={ws.id} ws={ws} items={menuFor(ws, false)} />
          ))}
          {arriving.map((profile) => (
            <PendingRow key={profile.id} profile={profile} />
          ))}
        </ul>
      )}

      {archived.length > 0 ? (
        <details className="wsp-archived">
          <summary className="wsp-archived__sum">{t('workspaces.archived', { n: archived.length })}</summary>
          <ul className="wsp-list wsp-list--archived" role="list">
            {archived.map((ws) => (
              <ArchivedRow
                key={ws.id}
                ws={ws}
                items={menuFor(ws, true)}
                onRestore={() => unarchive.mutate(ws)}
                restoring={unarchive.isPending && unarchive.variables?.id === ws.id}
              />
            ))}
          </ul>
        </details>
      ) : null}

      {blank ? null : (
        <div className="wsp-newbar">
          <Button variant="primary" icon={Plus} fullWidth onClick={create} className="wsp-new">
            {t('workspaces.new')}
          </Button>
        </div>
      )}

      <PurgeDialog ws={purging?.ws ?? null} open={purging?.open === true} onClose={() => setPurging((p) => (p === null ? p : { ...p, open: false }))} />
    </div>
  );
}
