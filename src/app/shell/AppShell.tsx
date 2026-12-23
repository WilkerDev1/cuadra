import { lazy, Suspense, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { Link, useBlocker, useLocation, useMatches, useNavigate, useOutlet, useParams, type BlockerFunction } from 'react-router';
import { useT } from '../../i18n';
import { Dialog } from '../../ui';
import { useRememberProfile, useWorkspace } from '../data/hooks';
import { useDestinations, useSettingsSections, useWorkspaceIndexRoute } from '../registry/hooks';
import { InspectorContext, InspectorPanel } from '../registry/inspector';
import { SheetContext, type SheetApi } from '../registry/sheet';
import type { RouteHandle } from '../router';
import { useBreakpoint, type Breakpoint } from '../state/breakpoint';
import { useUiStore } from '../state/uiStore';
import { Anotar } from './Anotar';
import { NavBar } from './NavBar';
import { locate, tabsOf } from './navigation';
import { Rail } from './Rail';
import { SectionTabs } from './SectionTabs';
import { ShellBanners } from './ShellBanners';
import { ShellChrome } from './ShellChrome';
import { SkipLink } from './SkipLink';
import { TopBar } from './TopBar';
import { useDocumentTitle, useRouteEffects } from './useRouteEffects';
import { useSpaceAccent } from './useSpaceAccent';
import './shell.css';

interface Background {
  wsId: string;
  element: ReactNode;
  to: string;
}

/**
 * Marco de las rutas de un espacio (`/e/:wsId`): encabezado, barra inferior y botón flotante en móvil; riel desde
 * 600 px (se abre desde 1024) y, desde 1280, inspector fijo. Las rutas con `presentation: 'sheet'` salen como hoja o
 * inspector y la página anterior queda detrás.
 */
export function AppShell() {
  const t = useT();
  const { wsId = '' } = useParams();
  const location = useLocation();
  const matches = useMatches();
  const outlet = useOutlet();
  const setLast = useUiStore((s) => s.setLastWorkspaceId);
  const breakpoint = useBreakpoint();
  const main = useRef<HTMLElement>(null);
  const workspace = useWorkspace();
  useRememberProfile(wsId);
  useSpaceAccent(workspace.data);
  // Un enlace viejo o un espacio eliminado: ni la pantalla ni la hoja tienen nada que leer.
  const missing = workspace.error?.code === 'not_found';

  const handle = matches.at(-1)?.handle as RouteHandle | undefined;
  const isSheet = handle?.presentation === 'sheet' && !missing;

  // Panel fijo: el aside existe siempre en ancho amplio; la columna solo se abre mientras alguien lo ocupa.
  const [target, setTarget] = useState<HTMLElement | null>(null);
  const [claims, setClaims] = useState(0);
  const claim = useCallback(() => {
    setClaims((n) => n + 1);
    return () => setClaims((n) => n - 1);
  }, []);
  const mode = breakpoint === 'wide' ? 'inspector' : 'sheet';
  const inspector = useMemo(() => ({ mode, target, claim }) as const, [mode, target, claim]);

  // La última página (no hoja) se conserva para pintarla detrás de la hoja o del inspector.
  const background = useRef<Background | null>(null);
  if (!isSheet) background.current = { wsId, element: outlet, to: location.pathname + location.search };
  const hasBackground = background.current?.wsId === wsId;
  const behind = isSheet && hasBackground ? background.current?.element : null;

  const loadedId = workspace.data?.id;
  useEffect(() => {
    if (loadedId !== undefined) setLast(loadedId);
  }, [loadedId, setLast]);

  // Dónde está la persona: lo decide la página, no la hoja que tenga encima.
  const destinations = useDestinations();
  const wsSettings = useSettingsSections('workspace');
  const pagePath = isSheet ? (hasBackground ? (background.current?.to ?? '').split('?')[0] ?? '' : `/e/${wsId}`) : location.pathname;
  const place = useMemo(() => locate(destinations, wsSettings, pagePath, wsId), [destinations, wsSettings, pagePath, wsId]);
  const destination = destinations.find((d) => d.id === place?.destination);
  const tabs = tabsOf(destination);
  const inMore = pagePath === `/e/${wsId}/mas`;
  const railOpen = useRailOpen(breakpoint);
  const pageFab = useRef(true);
  if (!isSheet) pageFab.current = handle?.fab !== false;
  // En Ajustes y en «Más» no se anota nada: el botón solo taparía la lista.
  const showFab = pageFab.current && !missing && !inMore && place?.destination !== 'settings';

  useRouteEffects(main, { enabled: !isSheet, titleKey: missing ? 'common.wsMissing.title' : handle?.titleKey });

  return (
    <InspectorContext.Provider value={inspector}>
      <div className="shell" data-inspector={claims > 0 ? '' : undefined} data-rail={railOpen ? 'open' : 'closed'} data-fab={showFab ? '' : undefined}>
        <SkipLink target={main} />
        <TopBar />
        <Rail wsId={wsId} active={place?.destination ?? null} open={railOpen} />
        <main id="main" ref={main} className="shell-main" data-sections={place?.section != null && tabs.length > 0 ? '' : undefined}>
          <ShellBanners />
          {destination !== undefined && place?.section != null && tabs.length > 0 ? (
            <SectionTabs destination={destination} sections={tabs} current={place.section} wsId={wsId} />
          ) : null}
          {missing ? <WorkspaceMissing /> : isSheet ? (hasBackground ? behind : <IndexBehind />) : outlet}
        </main>
        <aside
          ref={setTarget}
          className="inspector"
          aria-label={t('common.inspector.label')}
          hidden={claims === 0}
        />
        {showFab ? <Anotar variant="float" /> : null}
        <NavBar wsId={wsId} active={inMore ? 'more' : (place?.destination ?? null)} />
        {isSheet ? (
          <RouteSheet
            key={location.pathname}
            titleKey={handle?.titleKey}
            height={handle?.sheetHeight ?? 'tall'}
            to={background.current?.to ?? null}
            wsId={wsId}
          >
            {outlet}
          </RouteSheet>
        ) : null}
        <ShellChrome />
      </div>
    </InspectorContext.Provider>
  );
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

/** Enlace directo a una hoja (sin página anterior): detrás va el inicio del espacio, no una página vacía. */
function IndexBehind() {
  const route = useWorkspaceIndexRoute();
  const Index = useMemo(() => (route === null ? null : lazy(async () => ({ default: (await route.lazy()).Component }))), [route]);
  if (Index === null) return null;
  return (
    <Suspense fallback={null}>
      <Index />
    </Suspense>
  );
}

/** Hoja o inspector de una ruta `presentation: 'sheet'`: el shell pone el marco, el título y el cierre. */
function RouteSheet({
  titleKey,
  height,
  to,
  wsId,
  children,
}: {
  titleKey: string | undefined;
  height: 'half' | 'tall' | 'full';
  to: string | null;
  wsId: string;
  children: ReactNode;
}) {
  const t = useT();
  const navigate = useNavigate();
  const [dirty, setDirtyState] = useState(false);
  const [title, setTitle] = useState<string | null>(null);
  const { mode } = useContext(InspectorContext);
  // El bloqueador lee refs: `setDirty(false)` seguido de `navigate()` en el mismo tic (guardar y seguir) no debe preguntar.
  const dirtyRef = useRef(false);
  const leaving = useRef(false);
  const setDirty = useCallback((value: boolean) => {
    dirtyRef.current = value;
    setDirtyState(value);
  }, []);

  const close = useCallback(() => {
    // Cerrar desde la hoja (×, Esc, «Descartar» o tras guardar) ya resolvió los cambios: no se vuelve a preguntar.
    leaving.current = true;
    const idx = (window.history.state as { idx?: number } | null)?.idx ?? 0;
    if (to !== null && idx > 0) void navigate(-1);
    else void navigate(to ?? `/e/${wsId}`, { replace: true });
  }, [navigate, to, wsId]);
  const api = useMemo<SheetApi>(() => ({ mode, close, setDirty, setTitle }), [mode, close, setDirty]);

  // Salir de la hoja con cambios sin guardar por otro camino (selector de espacios, barra lateral, Atrás del
  // navegador) pregunta como lo hace la ×. Cambiar solo la búsqueda (?tipo=…) no sale de la hoja.
  const shouldBlock = useCallback<BlockerFunction>(
    ({ currentLocation, nextLocation }) => dirtyRef.current && !leaving.current && currentLocation.pathname !== nextLocation.pathname,
    [],
  );
  const blocker = useBlocker(shouldBlock);
  const shownTitle = title ?? t(titleKey ?? 'common.sheet.default');
  // La página de detrás no cambia, pero la pestaña dice lo que está abierto («Nuevo movimiento · Cuadra»).
  useDocumentTitle(shownTitle);

  // Al cerrar una hoja el foco vuelve a lo que la abrió (el unmount no lo hace solo).
  const opener = useRef<Element | null>(document.activeElement);
  useEffect(
    () => () => {
      const el = opener.current;
      if (el instanceof HTMLElement && el.isConnected) el.focus({ preventScroll: true });
    },
    [],
  );

  return (
    <SheetContext.Provider value={api}>
      <InspectorPanel title={shownTitle} onClose={close} dirty={dirty} height={height}>
        {children}
      </InspectorPanel>
      <Dialog
        open={blocker.state === 'blocked'}
        variant="destructive"
        title={t('ui.unsaved.title')}
        description={t('ui.unsaved.body')}
        confirmLabel={t('ui.unsaved.discard')}
        cancelLabel={t('ui.unsaved.keep')}
        onClose={() => blocker.reset?.()}
        onConfirm={() => {
          leaving.current = true;
          blocker.proceed?.();
        }}
      />
    </SheetContext.Provider>
  );
}
