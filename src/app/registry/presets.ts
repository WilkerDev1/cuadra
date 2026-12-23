// Perfiles de partida de «Qué lleva»: de un toque, los módulos y el marco que cada quien suele necesitar. Qué módulos
// pone cada uno lo dice el propio módulo (`ModuleDef.for`). Un perfil no se guarda: se reconoce por lo que hay puesto, y
// en cuanto se toca algo pasa a ser «A tu medida».
import { BriefcaseBusiness, Calculator, LayoutGrid, Store, Wallet, type LucideIcon } from 'lucide-react';
import { MODULES, type ModuleId } from './modules';
import type { DestinationId } from './types';

export type PresetId = 'money' | 'solo' | 'team' | 'client' | 'all';

export interface PresetDef {
  id: PresetId;
  labelKey: string;
  icon: LucideIcon;
  /** Los cuatro sitios de la barra del móvil. */
  navBar: readonly DestinationId[];
  /** Tarjetas de Inicio que añade a las de siempre. Las que esta versión no tenga se ignoran. */
  cards: readonly string[];
}

const bar = (fourth: DestinationId): readonly DestinationId[] => ['home', 'movements', 'upcoming', fourth];

export const PRESETS: readonly PresetDef[] = [
  { id: 'money', labelKey: 'common.preset.money', icon: Wallet, navBar: bar('analysis'), cards: [] },
  { id: 'solo', labelKey: 'common.preset.solo', icon: Store, navBar: bar('people'), cards: [] },
  { id: 'team', labelKey: 'common.preset.team', icon: BriefcaseBusiness, navBar: bar('people'), cards: ['close_day', 'lend'] },
  { id: 'client', labelKey: 'common.preset.client', icon: Calculator, navBar: bar('analysis'), cards: [] },
  { id: 'all', labelKey: 'common.preset.all', icon: LayoutGrid, navBar: bar('people'), cards: ['close_day', 'lend'] },
];

export const presetModules = (id: PresetId): ModuleId[] =>
  MODULES.filter((m) => id === 'all' || (m.for as readonly string[]).includes(id)).map((m) => m.id);

/** Una tarjeta de Inicio de esta versión, con el módulo del que es. */
export interface KnownCard {
  id: string;
  module: ModuleId | null;
  defaultVisible: boolean;
}

export interface SpaceState {
  modules: readonly ModuleId[];
  /** Tarjetas elegidas a mano, o `null` si el espacio lleva las de siempre. */
  chosen: readonly string[] | null;
}

const sameSet = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((x) => b.includes(x));
const born = (known: readonly KnownCard[], modules: readonly ModuleId[]): string[] =>
  known.filter((c) => c.defaultVisible && (c.module === null || modules.includes(c.module))).map((c) => c.id);
/** Las tarjetas que añade algún perfil, de las que esta versión tiene. */
const extrasIn = (known: readonly KnownCard[]): string[] => [...new Set(PRESETS.flatMap((p) => p.cards))].filter((id) => known.some((c) => c.id === id));

/**
 * El perfil que describe lo que hay puesto, o `null` («A tu medida»). Dos perfiles con los mismos módulos se distinguen
 * por las tarjetas que añaden.
 */
export function matchPreset(state: SpaceState, known: readonly KnownCard[]): PresetId | null {
  const extras = extrasIn(known);
  const has = (state.chosen ?? born(known, state.modules)).filter((id) => extras.includes(id));
  return PRESETS.find((p) => sameSet(presetModules(p.id), state.modules) && sameSet(p.cards.filter((id) => extras.includes(id)), has))?.id ?? null;
}

export interface PresetEffect {
  /** Lo que se guarda en el espacio: cada módulo dicho, para que la plantilla ya no decida por él. */
  modules: Record<string, boolean>;
  navBar: DestinationId[];
  /** Vacío: las de siempre. */
  homeCards: string[];
  turnsOn: ModuleId[];
  turnsOff: ModuleId[];
}

/**
 * Lo que pasa al elegir un perfil. De las tarjetas solo mueve las que algún perfil añade y las de los módulos que
 * enciende: el resto del Inicio es de la persona. Los módulos que esta versión no conoce no se tocan (`own`).
 */
export function applyPreset(id: PresetId, state: SpaceState, known: readonly KnownCard[], own: Readonly<Record<string, boolean>> = {}): PresetEffect {
  const preset = PRESETS.find((p) => p.id === id)!;
  const wanted = presetModules(id);
  const turnsOn = wanted.filter((m) => !state.modules.includes(m));
  const extras = extrasIn(known);
  const added = preset.cards.filter((c) => extras.includes(c));
  const homeCards = (): string[] => {
    if (state.chosen === null && added.length === 0) return [];
    const kept = (state.chosen ?? born(known, wanted)).filter((c) => !extras.includes(c) || added.includes(c));
    return [...new Set([...kept, ...born(known, turnsOn).filter((c) => known.some((k) => k.id === c && k.module !== null)), ...added])];
  };
  return {
    modules: { ...own, ...Object.fromEntries(MODULES.map((m) => [m.id, wanted.includes(m.id)])) },
    navBar: [...preset.navBar],
    homeCards: homeCards(),
    turnsOn,
    turnsOff: state.modules.filter((m) => !wanted.includes(m)),
  };
}
