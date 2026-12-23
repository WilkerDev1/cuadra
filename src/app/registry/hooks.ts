import { useMutation } from '@tanstack/react-query';
import { useMemo } from 'react';
import type { DomainError } from '../../core';
import { useCuadra } from '../data/CuadraProvider';
import { useSpaceProfile, useWorkspaceId } from '../data/hooks';
import { features } from './collect';
import { usedModules, withModules, type ModuleDef, type ModuleId } from './modules';
import {
  pickHomeCards,
  selectDestinations,
  selectHomeCards,
  selectLockScreen,
  selectNav,
  selectQuickActions,
  selectSettingsSections,
  splitBottomBar,
  type Destination,
} from './select';
import type { FeatureModule, FeatureRoute, HomeCardDef, LockScreenDef, NavEntry, QuickAction, Scope, SettingsSectionDef } from './types';

// El registro es estático (se resuelve en tiempo de compilación con import.meta.glob); lo único que cambia de un espacio a
// otro es qué módulos lleva. Una lista por combinación, siempre la misma entre renders.
const cache = new Map<string, unknown>();
function memo<T>(key: string, make: () => T): T {
  if (!cache.has(key)) cache.set(key, make());
  return cache.get(key) as T;
}
function useRegistry<T>(key: string, make: (visible: FeatureModule[]) => T, wsId?: string): T {
  const { modules } = useSpaceProfile(wsId);
  return memo(`${key}|${modules.join()}`, () => make(memo(`features|${modules.join()}`, () => withModules(features, modules))));
}

// Todos toman el espacio de la ruta o el que se les diga.

/** Los destinos con sus secciones (riel, barra inferior, pestañas y «Más»). */
export function useDestinations(wsId?: string): Destination[] {
  return useRegistry('destinations', selectDestinations, wsId);
}

/** Los destinos de la barra inferior y los que quedan en «Más», según el espacio o su plantilla. */
export function useBottomBar(wsId?: string): { tabs: Destination[]; overflow: Destination[] } {
  const destinations = useDestinations(wsId);
  const { navBar } = useSpaceProfile(wsId);
  return useMemo(() => splitBottomBar(destinations, navBar), [destinations, navBar]);
}

/** Todas las secciones de todos los destinos (búsqueda y atajos). */
export function useNav(): NavEntry[] {
  return useRegistry('nav', selectNav);
}

export function useQuickActions(): QuickAction[] {
  return useRegistry('quick', selectQuickActions);
}

/** Las tarjetas de Inicio que toca enseñar, en su orden. */
export function useHomeCards(): HomeCardDef[] {
  const all = useRegistry('home', selectHomeCards);
  const { homeCards } = useSpaceProfile();
  return useMemo(() => pickHomeCards(all, homeCards), [all, homeCards]);
}

export function useSettingsSections(scope: Scope = 'workspace'): SettingsSectionDef[] {
  return useRegistry(`settings|${scope}`, (visible) => selectSettingsSections(visible, scope));
}

// ── Módulos ─────────────────────────────────────────────────────────────────────────────

/** ¿Lleva este espacio el módulo? Para lo que un módulo cambia por dentro de una pantalla. */
export function useModule(id: ModuleId): boolean {
  return useSpaceProfile().modules.includes(id);
}

/** Los módulos que ya hacen algo, con su estado en este espacio («Qué lleva», buscador). */
export function useModules(): (ModuleDef & { id: ModuleId; on: boolean })[] {
  const { modules } = useSpaceProfile();
  return useMemo(() => memo('modules', () => usedModules(features)).map((m) => ({ ...m, id: m.id as ModuleId, on: modules.includes(m.id as ModuleId) })), [modules]);
}

/** Pone o quita un módulo del espacio de la ruta. Si el espacio tiene sus tarjetas elegidas, las del módulo se suman. */
export function useSetModule() {
  const wsId = useWorkspaceId();
  return useMutation<void, DomainError, { id: ModuleId; on: boolean }>({
    mutationFn: useSetModuleFn(wsId),
  });
}

function useSetModuleFn(wsId: string) {
  const cuadra = useCuadra();
  return async ({ id, on }: { id: ModuleId; on: boolean }) => {
    await cuadra.settings.setWs(wsId, 'modules', { ...(await cuadra.settings.getWs(wsId, 'modules')), [id]: on });
    const chosen = await cuadra.settings.getWs(wsId, 'home.cards');
    if (!on || chosen.length === 0) return;
    const cards = selectHomeCards(features).filter((c) => c.defaultVisible && !chosen.includes(c.id) && belongsTo(c.id, id));
    if (cards.length > 0) await cuadra.settings.setWs(wsId, 'home.cards', [...chosen, ...cards.map((c) => c.id)]);
  };
}

const belongsTo = (cardId: string, module: ModuleId): boolean =>
  features.some((f) => f.homeCards?.some((c) => c.id === cardId && (c.flag ?? f.flag) === module) === true);

/** La pantalla de bloqueo registrada por la feature de autenticación, o `null` si nadie la registró. */
export function useLockScreenDef(): LockScreenDef | null {
  return memo('lock', () => selectLockScreen(features));
}

/** La ruta índice del espacio (`home`), o `null`. El shell la pinta detrás de una hoja abierta por enlace directo. */
export function useWorkspaceIndexRoute(): FeatureRoute | null {
  return memo('ws-index', () => features.flatMap((f) => f.routes ?? []).find((r) => r.scope === 'workspace' && r.path === '') ?? null);
}
