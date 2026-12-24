import { useCallback, useMemo } from 'react';
import type { Cuadra, Mutation, Profile, ProfileChange, SpacePlan } from '../../core';
import { t } from '../../i18n';
import { useCuadra } from '../data/CuadraProvider';
import { useOptionalWorkspaceId, useSpaceProfile, useWorkspace, useWorkspaceId } from '../data/hooks';
import type { SpaceChoices } from '../data/spaceProfile';
import { queryDefs } from '../data/queryDefs';
import { useAsked } from '../data/useAsked';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useReversible, type Undo } from '../data/useReversible';
import { features } from './collect';
import { arrivingCards, cardsOf, moduleDef, plannedCards, usedModules, withModules, type ModuleDef, type ModuleId } from './modules';
import {
  cardFits,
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
import type { FeatureModule, HomeCardDef, LockScreenDef, NavEntry, NavNeed, QuickAction, Scope, SettingDef, SettingsSectionDef } from './types';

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

/** Los destinos con sus secciones, en el orden del espacio (riel, barra inferior y pestañas). */
export function useDestinations(wsId?: string): Destination[] {
  const { navOrder } = useSpaceProfile(wsId);
  const order = navOrder.join();
  return useRegistry(`destinations|${order}`, (visible) => orderDestinations(selectDestinations(visible), navOrder), wsId);
}

/** Los destinos de la barra del teléfono y los que quedan detrás del nombre del espacio, según él o su plantilla. */
export function useBottomBar(wsId?: string): { tabs: Destination[]; rest: Destination[] } {
  const destinations = useDestinations(wsId);
  const { navBar } = useSpaceProfile(wsId);
  return useMemo(() => splitBottomBar(destinations, navBar), [destinations, navBar]);
}

/** Lo que el libro no tiene todavía y alguna pantalla necesita para enseñarse (`NavEntry.needs`). */
export function useNavGaps(wsId: string | undefined): ReadonlySet<NavNeed> {
  const asked = useCuadraQuery({ ...queryDefs.anyQuestion(wsId ?? ''), enabled: wsId !== undefined }).data;
  return asked === true ? NO_GAPS : ASKED_NOTHING;
}
const NO_GAPS: ReadonlySet<NavNeed> = new Set();
const ASKED_NOTHING: ReadonlySet<NavNeed> = new Set<NavNeed>(['questions']);

/** Todas las secciones de todos los destinos (búsqueda y atajos). */
export function useNav(wsId?: string): NavEntry[] {
  return useRegistry('nav', selectNav, wsId);
}

const NO_ACTIONS: QuickAction[] = [];

/** Las formas de anotar de este espacio. En uno archivado no hay ninguna: allí no se puede escribir. */
export function useQuickActions(wsId?: string): QuickAction[] {
  const actions = useRegistry('quick', selectQuickActions, wsId);
  return useWorkspace(wsId).data?.archivedAt != null ? NO_ACTIONS : actions;
}

/** Todas las tarjetas que este espacio puede llevar, puestas o no. */
export function useAllHomeCards(wsId?: string): HomeCardDef[] {
  const { templateId } = useSpaceProfile(wsId);
  return useRegistry(`home|${templateId ?? ''}`, (visible) => selectHomeCards(visible).filter((c) => cardFits(c, templateId)), wsId);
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

/** Los módulos que ya hacen algo, con su estado en este espacio («Módulos», buscador). */
export function useModules(wsId?: string): (ModuleDef & { id: ModuleId; on: boolean })[] {
  const { modules } = useSpaceProfile(wsId);
  return useMemo(() => offered().map((m) => ({ ...m, on: modules.includes(m.id) })), [modules]);
}

const knownCards = () => memo('cards', () => cardsOf(features));

/** Con tarjetas elegidas a mano, las de los módulos que llegan se suman al final. */
function cardsPatch(arriving: readonly string[], own: SpaceChoices): Partial<SpaceChoices> {
  const added = arrivingCards(knownCards(), own['home.cards'], arriving);
  return added.length === 0 ? {} : { 'home.cards': [...own['home.cards'], ...added] };
}

/** Lo que se guarda para poner o quitar un módulo. */
function modulePatch(id: ModuleId, on: boolean, own: SpaceChoices): Partial<SpaceChoices> {
  return { modules: { ...own.modules, [id]: on }, ...(on ? cardsPatch([id], own) : {}) };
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

/**
 * Contestar otra vez para qué es el espacio: lo que cambia lo decide el núcleo; aquí se le dice qué lleva puesto y, si
 * Inicio está elegido a mano, llegan las tarjetas de lo que se enciende.
 */
export function useChangeProfile(): (cuadra: Cuadra, next: Profile) => Promise<Mutation<ProfileChange>> {
  const wsId = useWorkspaceId();
  const { modules } = useSpaceProfile();
  return useCallback(
    async (cuadra, next) => {
      const done = await cuadra.profile.change(wsId, next, { modules });
      const patch = cardsPatch(done.value.turnOn, await cuadra.settings.allWs(wsId));
      if (patch['home.cards'] !== undefined) await cuadra.settings.patchWs(wsId, patch);
      return done;
    },
    [wsId, modules],
  );
}

/** Aplica de una vez lo que cambia un perfil de partida: un solo guardado y un solo «Deshacer». */
export function useApplyPreset(wsId?: string): (changes: { on: readonly ModuleId[]; off: readonly ModuleId[] }, name: string) => Promise<boolean> {
  const write = useSpaceWriter(wsId);
  const reversible = useReversible();
  return useCallback(
    ({ on, off }, name) =>
      reversible(
        () => write((own) => ({ modules: { ...own.modules, ...Object.fromEntries([...on.map((id) => [id, true]), ...off.map((id) => [id, false])]) }, ...cardsPatch(on, own) })),
        { key: 'common.preset.applied', params: { name } },
      ),
    [write, reversible],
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

/** El interruptor de un módulo: `[encendido, poner]`. Se queda como lo dejaste mientras se guarda. */
export function useModuleSwitch({ id, on }: { id: ModuleId; on: boolean }, wsId?: string): readonly [boolean, (on: boolean) => void] {
  const set = useSetModule(wsId);
  const routeId = useOptionalWorkspaceId();
  const space = wsId ?? routeId;
  const { refetch } = useCuadraQuery({ ...queryDefs.spaceProfile(space ?? ''), enabled: space !== undefined });
  const asked = useAsked((_: ModuleId, next: boolean) => set(id, next), refetch);
  return [asked.shown(id, on), (next) => void asked.ask(id, next)];
}

/** La pantalla de bloqueo registrada por la feature de autenticación, o `null` si nadie la registró. */
export function useLockScreenDef(): LockScreenDef | null {
  return memo('lock', () => selectLockScreen(features));
}

/** Las tarjetas de Inicio de un espacio que nace de las preguntas (`plannedCards`). */
export const homeCardsForPlan = (plan: Pick<SpacePlan, 'home' | 'modules' | 'templateId'>): string[] => plannedCards(knownCards(), plan.home, plan.modules, plan.templateId);
