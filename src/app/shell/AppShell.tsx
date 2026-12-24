import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, matchRoutes, parsePath, useLocation, useMatches, useNavigationType, useOutlet, useParams, type Location, type RouteObject } from 'react-router';
import { useT } from '../../i18n';
import { PageActionsSlot } from '../../ui';
import { useRememberProfile, useWorkspace } from '../data/hooks';
import { SpaceDateRules } from '../data/SpaceDateRules';
import { useDestinations, useQuickActions, useSettingsSections } from '../registry/hooks';
import { InspectorContext } from '../registry/inspector';
import { entryKey, trailOf } from '../registry/trail';
import type { RouteHandle } from '../registry/types';
import { useBreakpoint, type Breakpoint } from '../state/breakpoint';
import { useUiStore } from '../state/uiStore';
import { Anotar } from './Anotar';
import { useArrival } from './leaveTo';
import { NavBar } from './NavBar';
import { locate, tabFor, tabsOf } from './navigation';
import { PageAt } from './PageAt';
import { Rail } from './Rail';
import { RouteSheet } from './RouteSheet';
import { SectionTabs } from './SectionTabs';
import { ShellBanners } from './ShellBanners';
import { ShellChrome } from './ShellChrome';
import { SkipLink } from './SkipLink';
import { TopBar } from './TopBar';
import { useRouteEffects } from './useRouteEffects';
import { useSpaceAccent } from './useSpaceAccent';
import { MarcoBottom, MarcoTop, type MarcoProps } from './muestra/Marco';
import { marco } from './muestra/marco';
import './shell.css';

/**
 * Marco de las rutas de un espacio (`/e/:wsId`): encabezado, barra inferior y botón flotante en móvil; riel desde
 * 600 px (se abre desde 1024) y, desde 1280, inspector fijo. Las rutas con `presentation: 'sheet'` salen como hoja o
 * inspector, con su página detrás: cuál, lo dice el rastro de cada entrada del historial (`registry/trail.ts`).
 */
export function AppShell({ routes }: { routes: RouteObject[] }) {
  const t = useT();
  const { wsId = '' } = useParams();
  const location = useLocation();
  const matches = useMatches();
  const outlet = useOutlet();
  const navigationType = useNavigationType();
  const setLast = useUiStore((s) => s.setLastWorkspaceId);
  const breakpoint = useBreakpoint();
  const main = useRef<HTMLElement>(null);
  const workspace = useWorkspace();
  useRememberProfile(wsId);
  useSpaceAccent(workspace.data);
  useArrival();
  // Un enlace viejo o un espacio eliminado: ni la pantalla ni la hoja tienen nada que leer.
  const missing = workspace.error?.code === 'not_found';

  const handle = matches.at(-1)?.handle as RouteHandle | undefined;
  const isSheet = (handle?.presentation === 'sheet' || handle?.presentation === 'task') && !missing;

  // Panel fijo: el aside existe siempre en ancho amplio; la columna solo se abre mientras alguien lo ocupa.
  const [target, setTarget] = useState<HTMLElement | null>(null);
  // Los botones de la página: en la barra de arriba en el teléfono, en la fila de las pestañas en lo demás.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const bar = breakpoint === 'compact';
  // Lo que se crea en la página flota en la esquina; en el teléfono esa esquina es de «Anotar».
  const [corner, setCorner] = useState<HTMLElement | null>(null);
  const actionsSlot = useMemo(() => ({ at: slot, bar, create: corner }), [slot, bar, corner]);
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const mode = breakpoint === 'wide' ? 'inspector' : 'sheet';
  const open = isSheet ? location.pathname : null;
  const inspector = useMemo(() => ({ mode, target, claim, open }) as const, [mode, target, claim, open]);

  // La página: la de la dirección o, con una hoja encima, la que esa entrada del historial dejó detrás.
  const trail = useMemo(() => (isSheet ? trailOf(routes, location) : null), [isSheet, routes, location]);
  const page = usePageLocation(location, trail);
  const pageMatches = useMemo(() => matchRoutes(routes, page.pathname) ?? [], [routes, page.pathname]);
  const pageHandle = pageMatches.at(-1)?.route.handle as RouteHandle | undefined;

  const loadedId = workspace.data?.id;
  useEffect(() => {
    if (loadedId !== undefined) setLast(loadedId);
  }, [loadedId, setLast]);

  // Dónde está la persona: lo decide la página, no la hoja que tenga encima.
  const destinations = useDestinations();
  const wsSettings = useSettingsSections('workspace');
  const pagePath = page.pathname;
  const place = useMemo(() => locate(destinations, wsSettings, pagePath, wsId), [destinations, wsSettings, pagePath, wsId]);
  const destination = destinations.find((d) => d.id === place?.destination);
  const tabs = tabsOf(destination);
  const inMore = pagePath === `/e/${wsId}/mas`;
  const railOpen = useRailOpen(breakpoint);
  // En Ajustes y en «Más» no se anota nada: el botón solo taparía la lista.
  const canRecord = useQuickActions().length > 0;
  const showFab = pageHandle?.fab !== false && !missing && !inMore && place?.destination !== 'settings' && canRecord;

  useRouteEffects(main, { page, covered: isSheet, titleKey: missing ? 'common.wsMissing.title' : pageHandle?.titleKey });

  // Muestra de las direcciones del marco (`?marco=a|b|c`): solo en desarrollo y solo en el teléfono.
  const sample: MarcoProps | null =
    marco === null || !bar || missing
      ? null
      : { marco, wsId, active: inMore ? 'more' : (place?.destination ?? null), destination, tabs, section: place?.section ?? null, current: place?.section == null ? null : tabFor(tabs, place.section), canRecord: showFab, actions: setSlot };

  return (
    <SpaceDateRules ws={missing ? '' : wsId}>
      <InspectorContext.Provider value={inspector}>
        <div className="shell" data-inspector={claims > 0 ? '' : undefined} data-rail={railOpen ? 'open' : 'closed'} data-fab={showFab && sample === null ? '' : undefined} data-marco={sample?.marco}>
          <SkipLink target={main} />
          {sample === null ? <TopBar {...(bar ? { actions: setSlot } : {})} /> : <MarcoTop {...sample} />}
          <Rail wsId={wsId} active={place?.destination ?? null} open={railOpen} />
          <main id="main" ref={main} className="shell-main" data-sections={place?.section != null && (tabs.length > 0 || sample !== null) ? '' : undefined}>
            <ShellBanners />
            {sample === null && destination !== undefined && place?.section != null && tabs.length > 0 ? (
              <SectionTabs destination={destination} sections={tabs} current={tabFor(tabs, place.section)} wsId={wsId} {...(bar ? {} : { actions: setSlot })} />
            ) : null}
            {bar ? null : <div ref={setCorner} className="shell-create" />}
            <PageActionsSlot value={actionsSlot}>
              {missing ? <WorkspaceMissing /> : <PageAt matches={pageMatches} location={page} navigationType={navigationType} />}
            </PageActionsSlot>
          </main>
          <aside
            ref={setTarget}
            className="inspector"
            aria-label={t('common.inspector.label')}
            hidden={claims === 0}
          />
          {sample === null ? (
            <>
              {showFab ? <Anotar variant="float" /> : null}
              <NavBar wsId={wsId} active={inMore ? 'more' : (place?.destination ?? null)} />
            </>
          ) : (
            <MarcoBottom {...sample} />
          )}
          {trail === null ? null : (
            <RouteSheet trail={trail} handle={handle} main={main}>
              {outlet}
            </RouteSheet>
          )}
          <ShellChrome />
        </div>
      </InspectorContext.Provider>
    </SpaceDateRules>
  );
}

/**
 * La dirección de la página, con o sin hoja encima. Abrir o cerrar una hoja no la cambia (misma entrada del historial,
 * misma identidad), así que la página no se entera.
 */
function usePageLocation(location: Location, trail: ReturnType<typeof trailOf> | null): Location {
  const { pathname, search, hash } = trail === null ? location : { pathname: '/', search: '', hash: '', ...parsePath(trail.bg) };
  const key = trail === null ? entryKey(location) : (trail.key ?? `detras:${trail.bg}`);
  const state: unknown = trail === null ? location.state : null;
  const last = useRef<unknown>(state);
  if (trail === null) last.current = state;
  return useMemo(() => ({ pathname, search, hash, key, state: last.current }) as Location, [pathname, search, hash, key]);
}

/** Riel abierto: lo que la persona eligió o, si no eligió, abierto en pantallas amplias. Por debajo de 1024 px, plegado. */
export function useRailOpen(breakpoint: Breakpoint): boolean {
  const pref = useUiStore((s) => s.railOpen);
  if (breakpoint === 'compact' || breakpoint === 'medium') return false;
  return pref ?? breakpoint === 'wide';
}

/** El espacio de la URL no existe (o se eliminó): se dice y se ofrece volver a la lista. */
function WorkspaceMissing() {
  const t = useT('common');
  return (
    <div className="shell-missing">
      <h1 className="shell-title">{t('wsMissing.title')}</h1>
      <p className="shell-lede">{t('wsMissing.body')}</p>
      <Link className="ui-btn ui-btn--filled" to="/">
        {t('wsMissing.action')}
      </Link>
    </div>
  );
}
