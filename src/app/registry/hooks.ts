import { useMemo } from 'react';
import { useSpaceProfile } from '../data/hooks';
import { features } from './collect';
import {
  selectDestinations,
  selectHomeCards,
  selectLockScreen,
  selectNav,
  selectQuickActions,
  selectSettingsSections,
  splitBottomBar,
  type Destination,
} from './select';
import type { FeatureRoute, HomeCardDef, LockScreenDef, NavEntry, QuickAction, Scope, SettingsSectionDef } from './types';

// El registro es estático (se resuelve en tiempo de compilación con import.meta.glob), así que
// estos hooks devuelven siempre las mismas listas ya ordenadas y estables entre renders.
const cache = new Map<string, unknown>();
function memo<T>(key: string, make: () => T): T {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
}

/** Los destinos con sus secciones (riel, barra inferior, pestañas y «Más»). */
export function useDestinations(): Destination[] {
  return memo('destinations', () => selectDestinations(features));
}

/** Los destinos de la barra inferior y los que quedan en «Más», según la plantilla del espacio. */
export function useBottomBar(wsId?: string): { tabs: Destination[]; overflow: Destination[] } {
  const destinations = useDestinations();
  const { navBar } = useSpaceProfile(wsId);
  return useMemo(() => splitBottomBar(destinations, navBar), [destinations, navBar]);
}

/** Todas las secciones de todos los destinos (búsqueda y atajos). */
export function useNav(): NavEntry[] {
  return memo('nav', () => selectNav(features));
}

export function useQuickActions(): QuickAction[] {
  return memo('quick', () => selectQuickActions(features));
}

export function useHomeCards(): HomeCardDef[] {
  return memo('home', () => selectHomeCards(features));
}

export function useSettingsSections(scope: Scope = 'workspace'): SettingsSectionDef[] {
  return memo(`settings|${scope}`, () => selectSettingsSections(features, scope));
}

/** La ruta índice del espacio (`home`), o `null`. El shell la pinta detrás de una hoja abierta por enlace directo. */
export function useWorkspaceIndexRoute(): FeatureRoute | null {
  return memo('ws-index', () => features.flatMap((f) => f.routes ?? []).find((r) => r.scope === 'workspace' && r.path === '') ?? null);
}

/** La pantalla de bloqueo registrada por la feature de autenticación, o `null` si nadie la registró. */
export function useLockScreenDef(): LockScreenDef | null {
  return memo('lock', () => selectLockScreen(features));
}
