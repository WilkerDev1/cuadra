import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, matchRoutes, parsePath, useLocation, useMatches, useNavigationType, useOutlet, useParams, type Location, type RouteObject } from 'react-router';
import { useT } from '../../i18n';
import { PageActionsSlot } from '../../ui';
import { useRememberProfile, useWorkspace } from '../data/hooks';
import { SpaceDateRules } from '../data/SpaceDateRules';
import { useDestinations, useNavGaps, useSettingsSections } from '../registry/hooks';
import { InspectorContext } from '../registry/inspector';
import { entryKey, trailOf } from '../registry/trail';
import type { RouteHandle } from '../registry/types';
import { useBreakpoint, type Breakpoint } from '../state/breakpoint';
import { useUiStore } from '../state/uiStore';
import { useArrival } from './leaveTo';
import { locate, tabFor, tabsOf } from './navigation';
import { PageAt } from './PageAt';
import { PhoneBar } from './PhoneBar';
import { PhoneTop, type PhoneSpot } from './PhoneTop';
import { Rail } from './Rail';
import { RouteSheet } from './RouteSheet';
import { SectionTabs } from './SectionTabs';
import { ShellBanners } from './ShellBanners';
import { ShellChrome } from './ShellChrome';
import { SkipLink } from './SkipLink';
import { usePhoneFrame } from './usePhoneFrame';
import { useRouteEffects } from './useRouteEffects';
import { useRememberOpened } from '../data/recent';
import { useSpaceAccent } from './useSpaceAccent';
import './shell.css';

/**
 * Marco de las rutas de un espacio (`/e/:wsId`): cabecera y barra en el teléfono (`PhoneTop`, `PhoneBar`); riel desde
 * 600 px (se abre desde 1024) y, desde 1280, inspector fijo. Las rutas con `presentation: 'sheet'` salen como hoja o
 * inspector, con su página detrás: cuál, lo dice el rastro de cada entrada del historial (`registry/trail.ts`).
 */
export function AppShell({ routes }: { routes: RouteObject[] }) {
  const t = useT();
  const { wsId = '' } = useParams();
  const location = useLocation();
  useRememberOpened(location.pathname);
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
  const shell = useRef<HTMLDivElement>(null);
  // Los botones de la página: en la cabecera en el teléfono, en la fila de las pestañas en lo demás.
  const [slot, setSlot] = useState<HTMLElement | null>(null);
  const bar = breakpoint === 'compact';
  const layout = useUiStore((s) => s.prefs.phoneBar);
  // Lo que se crea en la página: en la esquina o, en el teléfono, al final de la fila del título.
  const [corner, setCorner] = useState<HTMLElement | null>(null);
  const [heading, setHeading] = useState<HTMLElement | null>(null);
  const actionsSlot = useMemo(() => ({ at: slot, bar, create: corner, title: heading }), [slot, bar, corner, heading]);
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
  const gaps = useNavGaps(wsId || undefined);
  const tabs = tabsOf(destination, gaps, place?.section);
  const active = place?.destination ?? null;
  // En el teléfono el título lo pone el marco, menos en Inicio, que es el propio espacio.
  const spot: PhoneSpot | null = destination === undefined || place?.section == null || destination.id === 'home' ? null : { destination, tabs, current: tabFor(tabs, place.section) };
  const titled = bar ? spot !== null : place?.section != null && tabs.length > 0;
  const railOpen = useRailOpen(breakpoint);

  useRouteEffects(main, { page, covered: isSheet, titleKey: missing ? 'common.wsMissing.title' : pageHandle?.titleKey });

  usePhoneFrame(shell, bar, pagePath);

  return (
    <SpaceDateRules ws={missing ? '' : wsId}>
      <InspectorContext.Provider value={inspector}>
        <div ref={shell} className="shell" data-inspector={claims > 0 ? '' : undefined} data-rail={railOpen ? 'open' : 'closed'} data-bar={layout} data-rows={spot === null ? 1 : 2}>
          <SkipLink target={main} />
          {bar ? <PhoneTop wsId={wsId} layout={layout} active={active} spot={missing ? null : spot} actions={setSlot} own={setCorner} heading={setHeading} /> : null}
          <Rail wsId={wsId} active={active} open={railOpen} />
          <main id="main" ref={main} className="shell-main" data-sections={titled ? '' : undefined}>
            <ShellBanners />
            {bar || !titled || destination === undefined || place?.section == null ? null : <SectionTabs destination={destination} sections={tabs} current={tabFor(tabs, place.section)} wsId={wsId} actions={setSlot} />}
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
          {bar ? <PhoneBar wsId={wsId} layout={layout} active={active} /> : null}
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
