import { Suspense, useMemo, type ComponentType } from 'react';
import { UNSAFE_LocationContext as LocationContext, UNSAFE_RouteContext as RouteContext, type Location, type NavigationType, type RouteMatch } from 'react-router';
import type { RouteHandle } from '../registry/types';
import { PageBoundary } from './PageFailed';

/**
 * La página en su propia dirección, tenga o no una hoja encima. Con la hoja abierta, la dirección del navegador es la de
 * la hoja; la página de detrás sigue leyendo la suya (parámetros y filtro) y no se vuelve a montar al abrirla ni al
 * cerrarla. Pintarla así, y no con el `Outlet`, es también lo que permite rehacerla al recargar o en un enlace directo.
 */
export function PageAt({ matches, location, navigationType }: { matches: RouteMatch[]; location: Location; navigationType: NavigationType }) {
  const screen = (matches.at(-1)?.route.handle as RouteHandle | undefined)?.screen;
  const Screen: ComponentType | null = screen === undefined ? null : screen();
  const place = useMemo(() => ({ location, navigationType }), [location, navigationType]);
  const route = useMemo(() => ({ outlet: null, matches, isDataRoute: true }), [matches]);
  if (Screen === null) return null;
  return (
    <LocationContext.Provider value={place}>
      <RouteContext.Provider value={route}>
        <PageBoundary at={location.key}>
          <Suspense fallback={null}>
            <Screen />
          </Suspense>
        </PageBoundary>
      </RouteContext.Provider>
    </LocationContext.Provider>
  );
}
