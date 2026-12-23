import { lazy, type ComponentType } from 'react';
import { createHashRouter, createPath, Navigate, parsePath, resolvePath, useParams, type DataRouter, type RouteObject } from 'react-router';
import { useAuth } from './data/auth';
import { features as collected } from './registry/collect';
import { nextTrail, spotOf } from './registry/trail';
import type { FeatureModule, FeatureRoute, RouteHandle } from './registry/types';
import { AppShell } from './shell/AppShell';
import { LentShell } from './shell/LentShell';
import { LoadingScreen } from './shell/LoadingScreen';
import { MorePage } from './shell/MorePage';
import { NotFound } from './shell/NotFound';
import { PageFailed } from './shell/PageFailed';
import { RootShell } from './shell/RootShell';
import { WorkspaceStatus } from './shell/WorkspaceStatus';
import { SHARE_PATH } from './state/sharedText';
import { useUiStore } from './state/uiStore';

/** Falló el propio marco: no hay navegación que conservar. */
const Crash = () => (
  <main className="shell-center">
    <PageFailed />
  </main>
);

function toRoute(route: FeatureRoute): RouteObject {
  let ready: ComponentType | null = null;
  let screen: ComponentType | null = null;
  const load = async () => {
    ready = (await route.lazy()).Component;
    return { Component: ready };
  };
  const { titleKey, sheetHeight, fab, behind } = route;
  const handle: RouteHandle = {
    presentation: route.presentation ?? 'page',
    // El mismo componente siempre: si cambiara de «por cargar» a «cargado», la página se volvería a montar.
    screen: () => (screen ??= ready ?? lazy(async () => ({ default: (await load()).Component }))),
    ...(titleKey === undefined ? {} : { titleKey }),
    ...(sheetHeight === undefined ? {} : { sheetHeight }),
    ...(fab === undefined ? {} : { fab }),
    ...(behind === undefined ? {} : { behind }),
  };
  // El fallo de una pantalla se queda en su sitio: el marco sigue.
  const errorElement = <PageFailed />;
  if (route.path === '') return { index: true, lazy: load, handle, errorElement };
  return { path: route.path, lazy: load, handle, errorElement };
}

/** Solo si ninguna feature reclama `/` (la dueña es `workspaces`): abre el último espacio o la bienvenida. */
function RootRedirect() {
  const last = useUiStore((s) => s.lastWorkspaceId);
  return <Navigate to={last === null ? '/bienvenida' : `/e/${last}`} replace />;
}

/** Destino de los atajos de la PWA (`#/atajo/entrada`): abre «Nuevo» en el último espacio usado. */
function ShortcutRedirect() {
  const { tipo } = useParams();
  const last = useUiStore((s) => s.lastWorkspaceId);
  if (last === null) return <Navigate to="/" replace />;
  return <Navigate to={`/e/${last}/nuevo?tipo=${encodeURIComponent(tipo ?? 'entrada')}`} replace />;
}

/**
 * Texto compartido desde otra app: con contraseña espera al desbloqueo y luego abre «Nuevo», que lo recoge. Sin ningún
 * espacio todavía, va a la bienvenida y el texto sigue esperando.
 */
function SharedRedirect() {
  const last = useUiStore((s) => s.lastWorkspaceId);
  const { mustLock } = useAuth();
  if (mustLock) return <LoadingScreen />;
  return <Navigate to={last === null ? '/' : `/e/${last}/nuevo`} replace />;
}

/** Una dirección sin pantalla, con el marco de donde se escribió. */
const lost: RouteObject = {
  path: '*',
  element: <NotFound />,
  handle: { presentation: 'page', titleKey: 'common.notFound.title', screen: () => NotFound, lost: true } satisfies RouteHandle,
};

export function buildRoutes(features: readonly FeatureModule[]): RouteObject[] {
  const all = features.flatMap((f) => f.routes ?? []);
  const rootRoutes = all.filter((r) => r.scope === 'root').map(toRoute);
  const workspaceRoutes = all.filter((r) => r.scope === 'workspace').map(toRoute);
  const claimsRoot = all.some((r) => r.scope === 'root' && r.path === '');
  const claimsWorkspaceIndex = all.some((r) => r.scope === 'workspace' && r.path === '');
  // «Más» es del shell (la página móvil con lo que no cabe en la barra inferior): ninguna feature la define.
  const more: RouteObject = {
    path: 'mas',
    element: <MorePage />,
    handle: { presentation: 'page', titleKey: 'common.more.title', screen: () => MorePage } satisfies RouteHandle,
  };
  const status: RouteObject = { index: true, element: <WorkspaceStatus />, handle: { presentation: 'page', screen: () => WorkspaceStatus } satisfies RouteHandle };
  const workspaceChildren: RouteObject[] = claimsWorkspaceIndex ? [more, ...workspaceRoutes, lost] : [status, more, ...workspaceRoutes, lost];
  const workspace: RouteObject = { path: '/e/:wsId', children: workspaceChildren };
  return [
    {
      path: '/',
      errorElement: <Crash />,
      // Las rutas de las features son lazy: mientras carga la primera, el arranque se ve igual que boot.
      hydrateFallbackElement: <LoadingScreen />,
      children: [
        // Las rutas de la raíz comparten el marco sin navegación de espacio (avisos, atajos, paleta, toasts).
        {
          element: <RootShell />,
          children: [...(claimsRoot ? [] : [{ index: true, element: <RootRedirect /> } satisfies RouteObject]), ...rootRoutes, lost],
        },
        { path: 'atajo/:tipo', element: <ShortcutRedirect /> },
        { path: SHARE_PATH.slice(1), element: <SharedRedirect /> },
        { ...workspace, element: <AppShell routes={[workspace]} /> },
      ],
    },
  ];
}

/**
 * Cada navegación lleva en su entrada qué página queda detrás (`registry/trail.ts`), venga de `useGo`, de un `<Link>` o
 * de un `<Navigate>`: ninguna pantalla tiene que acordarse.
 */
function withTrail(router: DataRouter, routes: RouteObject[]): DataRouter {
  const navigate = router.navigate.bind(router);
  router.navigate = (async (to: Parameters<DataRouter['navigate']>[0] | number | null, opts?: Parameters<DataRouter['navigate']>[1]) => {
    if (to === null) return navigate(to, opts);
    if (typeof to === 'number') return navigate(to);
    const here = router.state.location;
    const from = spotOf(routes, here);
    let target: string | typeof to = to;
    const parts = typeof to === 'string' ? parsePath(to) : to;
    // Cambiar el filtro de la lista con una ficha al lado: la dirección que cambia es la de la lista, no la de la ficha.
    if (parts.pathname === undefined && parts.search !== undefined && from.trail !== null && opts?.fromRouteId !== router.state.matches.at(-1)?.route.id) {
      target = createPath({ ...parts, pathname: parsePath(from.trail.bg).pathname ?? '/' });
    }
    const { pathname } = parts.pathname === undefined ? { pathname: typeof target === 'string' ? (parsePath(target).pathname ?? here.pathname) : here.pathname } : resolvePath(to, here.pathname);
    const trail = nextTrail(routes, from, pathname, opts?.replace === true);
    if (trail === null) return navigate(target, opts);
    const { state, ...rest } = opts ?? {};
    // De ficha a ficha se mueve solo el contenido de la hoja (AppShell): la página entera no hace transición.
    const inside = from.trail !== null ? { viewTransition: false } : {};
    return navigate(target, { ...rest, ...inside, state: { ...(state as object | null | undefined), trail } });
  }) as DataRouter['navigate'];
  return router;
}

export function createRouter(features: readonly FeatureModule[] = collected) {
  const routes = buildRoutes(features);
  return withTrail(createHashRouter(routes), routes);
}

function ToLent() {
  const { lent } = useAuth();
  return lent === null ? null : <Navigate to={`/e/${lent.workspaceId}`} replace />;
}

/** Con el aparato prestado no hay más pantallas que estas. Cualquier otra dirección lleva a la de anotar. */
export function buildLentRoutes(features: readonly FeatureModule[]): RouteObject[] {
  const open = features.flatMap((f) => f.routes ?? []).filter((r) => r.scope === 'workspace' && r.whileLent === true).map(toRoute);
  const workspace: RouteObject = { path: '/e/:wsId', children: [{ index: true, element: null, handle: { presentation: 'page' } satisfies RouteHandle }, ...open] };
  return [
    {
      path: '/',
      errorElement: <Crash />,
      hydrateFallbackElement: <LoadingScreen />,
      children: [
        { ...workspace, element: <LentShell routes={[workspace]} /> },
        // El índice hace falta: sin él «/» se queda en el marco vacío, sin llegar a «*».
        { index: true, element: <ToLent /> },
        { path: '*', element: <ToLent /> },
      ],
    },
  ];
}

export function createLentRouter(features: readonly FeatureModule[] = collected) {
  const routes = buildLentRoutes(features);
  return withTrail(createHashRouter(routes), routes);
}
