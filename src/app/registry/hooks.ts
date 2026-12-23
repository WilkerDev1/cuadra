import { useCallback, useMemo } from 'react';
import { t } from '../../i18n';
import { useCuadra } from '../data/CuadraProvider';
import { useOptionalWorkspaceId, useSpaceProfile } from '../data/hooks';
import type { SpaceChoices } from '../data/spaceProfile';
import { useReversible, type Undo } from '../data/useReversible';
import { features } from './collect';
import { cardsOf, moduleDef, usedModules, withModules, type ModuleDef, type ModuleId } from './modules';
import { applyPreset, matchPreset, type PresetEffect, type PresetId } from './presets';
import {
  orderDestinations,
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
import type { FeatureModule, FeatureRoute, HomeCardDef, LockScreenDef, NavEntry, QuickAction, Scope, SettingDef, SettingsSectionDef } from './types';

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

/** Los destinos con sus secciones, en el orden del espacio (riel, barra inferior, pestañas y «Más»). */
export function useDestinations(wsId?: string): Destination[] {
  const { navOrder } = useSpaceProfile(wsId);
  const order = navOrder.join();
  return useRegistry(`destinations|${order}`, (visible) => orderDestinations(selectDestinations(visible), navOrder), wsId);
}

/** Los destinos de la barra inferior y los que quedan en «Más», según el espacio o su plantilla. */
export function useBottomBar(wsId?: string): { tabs: Destination[]; overflow: Destination[] } {
  const destinations = useDestinations(wsId);
  const { navBar } = useSpaceProfile(wsId);
  return useMemo(() => splitBottomBar(destinations, navBar), [destinations, navBar]);
}

/** Todas las secciones de todos los destinos (búsqueda y atajos). */
export function useNav(wsId?: string): NavEntry[] {
  return useRegistry('nav', selectNav, wsId);
}

export function useQuickActions(wsId?: string): QuickAction[] {
  return useRegistry('quick', selectQuickActions, wsId);
}

/** Todas las tarjetas que este espacio puede llevar, puestas o no. */
export function useAllHomeCards(wsId?: string): HomeCardDef[] {
  return useRegistry('home', selectHomeCards, wsId);
}

/** Las tarjetas de Inicio que toca enseñar, en su orden. */
export function useHomeCards(wsId?: string): HomeCardDef[] {
  const all = useAllHomeCards(wsId);
  const { homeCards } = useSpaceProfile(wsId);
  return useMemo(() => pickHomeCards(all, homeCards), [all, homeCards]);
}

export function useSettingsSections(scope: Scope = 'workspace', wsId?: string): SettingsSectionDef[] {
  return useRegistry(`settings|${scope}`, (visible) => selectSettingsSections(visible, scope), wsId);
}

/** Un ajuste suelto por su id. El registro es estático: el mismo objeto siempre. */
export function settingDef(id: string): SettingDef {
  const def = memo('setting-defs', () => new Map(features.flatMap((f) => f.settings ?? []).map((d) => [d.id, d]))).get(id);
  if (def === undefined) throw new Error(`No hay ningún ajuste «${id}» en el registro`);
  return def;
}

/** El registro entero: el índice de Ajustes también encuentra lo que pide un módulo apagado. */
export const allFeatures = (): readonly FeatureModule[] => features;

// ── Módulos ─────────────────────────────────────────────────────────────────────────────

/** ¿Lleva este espacio el módulo? Para lo que un módulo cambia por dentro de una pantalla. */
export function useModule(id: ModuleId): boolean {
  return useSpaceProfile().modules.includes(id);
}

const offered = (): (ModuleDef & { id: ModuleId })[] => memo('modules', () => usedModules(features).map((m) => moduleDef(m.id as ModuleId)));

/** Los módulos que ya hacen algo, con su estado en este espacio («Qué lleva», buscador). */
export function useModules(wsId?: string): (ModuleDef & { id: ModuleId; on: boolean })[] {
  const { modules } = useSpaceProfile(wsId);
  return useMemo(() => offered().map((m) => ({ ...m, on: modules.includes(m.id) })), [modules]);
}

const knownCards = () => memo('cards', () => cardsOf(features));

/** Lo que se guarda para poner o quitar un módulo. Con tarjetas elegidas a mano, la suya se suma al final. */
function modulePatch(id: ModuleId, on: boolean, own: SpaceChoices): Partial<SpaceChoices> {
  const chosen = own['home.cards'];
  const added = !on || chosen.length === 0 ? [] : knownCards().filter((c) => c.module === id && c.defaultVisible && !chosen.includes(c.id));
  return { modules: { ...own.modules, [id]: on }, ...(added.length === 0 ? {} : { 'home.cards': [...chosen, ...added.map((c) => c.id)] }) };
}

/** Guarda un cambio del marco y devuelve cómo deshacerlo. Fuera de un espacio no hay marco que cambiar. */
export function useSpaceWriter(id?: string): (make: (own: SpaceChoices) => Partial<SpaceChoices>) => Promise<Undo> {
  const cuadra = useCuadra();
  const routeId = useOptionalWorkspaceId();
  const wsId = id ?? routeId;
  return useCallback(
    async (make) => {
      if (wsId === undefined) throw new Error('useSpaceWriter se usó sin espacio');
      const own = await cuadra.settings.allWs(wsId);
      const patch = make(own);
      await cuadra.settings.patchWs(wsId, patch);
      const before = Object.fromEntries(Object.keys(patch).map((k) => [k, own[k as keyof SpaceChoices]])) as Partial<SpaceChoices>;
      return () => cuadra.settings.patchWs(wsId, before);
    },
    [cuadra, wsId],
  );
}

/** Pone o quita un módulo del espacio, lo dice y deja deshacerlo. Sin diálogo: apagar no borra nada. */
export function useSetModule(wsId?: string): (id: ModuleId, on: boolean) => Promise<boolean> {
  const write = useSpaceWriter(wsId);
  const reversible = useReversible();
  return useCallback(
    (id, on) =>
      reversible(() => write((own) => modulePatch(id, on, own)), { key: on ? 'common.module.activated' : 'common.module.removed', params: { name: t(moduleDef(id).labelKey) } }),
    [write, reversible],
  );
}

/** El perfil de partida que describe este espacio (`null`: a tu medida), lo que haría cada uno, y elegirlo. */
export function usePresets(wsId?: string): { current: PresetId | null; effect(id: PresetId): PresetEffect; choose(id: PresetId): Promise<boolean> } {
  const { modules, homeCards } = useSpaceProfile(wsId);
  const write = useSpaceWriter(wsId);
  const reversible = useReversible();
  return useMemo(() => {
    const state = { modules, chosen: homeCards };
    return {
      current: matchPreset(state, knownCards()),
      effect: (id) => applyPreset(id, state, knownCards()),
      choose: (id) =>
        reversible(
          () =>
            write((own) => {
              const e = applyPreset(id, state, knownCards(), own.modules);
              return { modules: e.modules, 'nav.bar': e.navBar, 'home.cards': e.homeCards };
            }),
          { key: 'common.preset.chosen', params: { name: t(`common.preset.${id}`) } },
        ),
    };
  }, [modules, homeCards, write, reversible]);
}

/** La pantalla de bloqueo registrada por la feature de autenticación, o `null` si nadie la registró. */
export function useLockScreenDef(): LockScreenDef | null {
  return memo('lock', () => selectLockScreen(features));
}

/** La ruta índice del espacio (`home`), o `null`. El shell la pinta detrás de una hoja abierta por enlace directo. */
export function useWorkspaceIndexRoute(): FeatureRoute | null {
  return memo('ws-index', () => features.flatMap((f) => f.routes ?? []).find((r) => r.scope === 'workspace' && r.path === '') ?? null);
}
