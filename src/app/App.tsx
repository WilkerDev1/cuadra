import { useEffect, useLayoutEffect, useMemo, useState } from 'react';
import { matchRoutes, type DataRouter } from 'react-router';
import { RouterProvider } from 'react-router/dom';
import type { Cuadra } from '../core';
import type { BootInfo } from './boot';
import { DayWatcher } from './day/DayWatcher';
import { useAuth } from './data/auth';
import { CuadraProvider } from './data/CuadraProvider';
import { createQueryClient } from './data/queryClient';
import { buildRoutes, createLentRouter, createRouter } from './router';
import { features } from './registry/collect';
import { BootInfoContext } from './data/bootInfo';
import { MomentProvider } from './moments';
import { serveAgents } from './agents';
import { LoadingScreen } from './shell/LoadingScreen';
import { followLinks } from './shell/linkClicks';
import { LockGate } from './shell/LockGate';
import { shareThrough } from './state/sharedText';
import { useUiStore } from './state/uiStore';
import { isSkippedTransition } from '../ui';

/** React Router solo calla las transiciones reemplazadas; las demás que el navegador abandona llegan como error suelto. */
function quietSkippedTransition(event: PromiseRejectionEvent): void {
  if (isSkippedTransition(event.reason)) event.preventDefault();
}

export function App({ cuadra, info }: { cuadra: Cuadra; info: BootInfo }) {
  const router = useMemo(() => createRouter(), []);
  useEffect(() => {
    window.addEventListener('unhandledrejection', quietSkippedTransition);
    return () => window.removeEventListener('unhandledrejection', quietSkippedTransition);
  }, []);
  useEffect(() => serveAgents(cuadra, () => router), [cuadra, router]);
  // Una caché por fachada: si el libro se cede y se vuelve a abrir, no quedan datos de la conexión vieja.
  const queryClient = useMemo(() => createQueryClient(), [cuadra]);
  return (
    <BootInfoContext.Provider value={info}>
      <CuadraProvider cuadra={cuadra} queryClient={queryClient}>
        <DayWatcher />
        <MomentProvider>
          <LockGate>
            <Screens main={router} />
          </LockGate>
        </MomentProvider>
      </CuadraProvider>
    </BootInfoContext.Provider>
  );
}

/**
 * La app entera o, con el aparato prestado, un router que solo conoce lo que se puede tocar. Antes de cambiar de uno a
 * otro el principal vuelve al inicio del espacio: al devolverlo no se ve un instante la pantalla desde la que se prestó.
 */
function Screens({ main }: { main: DataRouter }) {
  const wsId = useAuth().lent?.workspaceId ?? null;
  const [lentRouter, setLentRouter] = useState<DataRouter | null>(null);
  useLayoutEffect(() => useUiStore.getState().setLent(wsId !== null), [wsId]);
  useEffect(() => {
    if (wsId === null) return;
    const home = () => main.navigate(`/e/${wsId}`, { replace: true });
    let own: DataRouter | null = null;
    let over = false;
    void home().then(() => {
      if (over) return;
      own = createLentRouter();
      setLentRouter(own);
    });
    return () => {
      over = true;
      own?.dispose();
      void home().then(() => setLentRouter((r) => (r === own ? null : r)));
    };
  }, [main, wsId]);
  // Los enlaces sueltos van por el router que se está viendo: prestado, el principal no pinta nada.
  const shown = lentRouter ?? main;
  useEffect(() => followLinks(shown), [shown]);
  useEffect(() => shareThrough((path) => void shown.navigate(path)), [shown]);
  if ((wsId === null) !== (lentRouter === null)) return <LoadingScreen />;
  return <RouterProvider router={shown} />;
}

/**
 * Pide ya el código de la ruta con la que se abre la app (`#/e/…/movimientos`), sin esperar a que la base esté
 * lista ni a que el router la cargue: el router hará el mismo import() y lo encontrará resuelto.
 */
export function prefetchInitialRoute(hash: string): void {
  const path = hash.replace(/^#/, '').split('?')[0] || '/';
  for (const match of matchRoutes(buildRoutes(features), path) ?? []) {
    const lazy = match.route.lazy;
    if (typeof lazy === 'function') void lazy().catch(() => undefined);
  }
}
