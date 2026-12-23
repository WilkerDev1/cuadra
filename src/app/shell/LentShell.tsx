import { lazy, Suspense, useEffect, useMemo, useRef } from 'react';
import { Navigate, useLocation, useMatches, useOutlet, useParams, type RouteObject } from 'react-router';
import { t } from '../../i18n';
import { useAuth } from '../data/auth';
import { useRememberProfile, useWorkspace } from '../data/hooks';
import { SpaceDateRules } from '../data/SpaceDateRules';
import { useLockScreenDef } from '../registry/hooks';
import { trailOf } from '../registry/trail';
import type { RouteHandle } from '../registry/types';
import { RouteSheet } from './RouteSheet';
import { ToastHost } from './ToastHost';
import { setDocumentTitle } from './useRouteEffects';
import { useSpaceAccent } from './useSpaceAccent';
import './shell.css';

/**
 * Marco con el aparato prestado: una pantalla y las rutas `whileLent` encima. Sin riel, barra, búsqueda ni atajos. Lo
 * demás no está tapado: en su router (`createLentRouter`) no existe, así que ninguna dirección lo abre.
 */
export function LentShell({ routes }: { routes: RouteObject[] }) {
  const { lent } = useAuth();
  const { wsId = '' } = useParams();
  const location = useLocation();
  const handle = useMatches().at(-1)?.handle as RouteHandle | undefined;
  const outlet = useOutlet();
  const main = useRef<HTMLElement>(null);
  const def = useLockScreenDef();
  const Screen = useMemo(() => {
    const load = def?.lent;
    return load === undefined ? null : lazy(async () => ({ default: (await load()).Component }));
  }, [def]);
  const trail = useMemo(() => (handle?.presentation === 'sheet' ? trailOf(routes, location) : null), [handle, routes, location]);
  useRememberProfile(wsId);
  useSpaceAccent(useWorkspace().data);
  useEffect(() => {
    if (trail === null) setDocumentTitle(t('auth.lent.title'));
  }, [trail]);

  if (lent === null || Screen === null) return null;
  if (wsId !== lent.workspaceId) return <Navigate to={`/e/${lent.workspaceId}`} replace />;
  return (
    // Quien tiene el aparato tampoco puede elegir un día ya cerrado.
    <SpaceDateRules ws={wsId}>
      <div className="shell shell--root">
        <main id="main" ref={main} className="shell-main shell-main--root">
          <Suspense fallback={null}>
            <Screen />
          </Suspense>
        </main>
        {trail === null ? null : (
          <RouteSheet trail={trail} handle={handle} main={main}>
            {outlet}
          </RouteSheet>
        )}
        <ToastHost />
      </div>
    </SpaceDateRules>
  );
}
