// Los módulos de Cuadra (PLAN-0.2). Añadir uno es una entrada en `MODULES` y sus tres textos en `i18n/es/common.ts`
// (nombre, qué añade y cómo lo busca la gente): «Módulos» en Ajustes, el buscador, los valores por plantilla y el tipo
// `ModuleId` salen de aquí. Qué módulos pide cada perfil lo dicen las preguntas del principio (`core/profile.ts`).
//
// Un módulo quita o pone pantallas y campos, nunca datos: apagado, lo suyo sigue en el libro, en las sumas y en el
// respaldo, y un enlace directo a algo suyo abre igual. Fiado, fijos, arqueo, conciliación y cierres no son módulos:
// están siempre.
import { ChartPie, Coffee, HandCoins, LibraryBig, Percent, PiggyBank, ReceiptText, Repeat2, type LucideIcon } from 'lucide-react';
import { cardFits, isFreeCard, orderDestinations, pickHomeCards, selectDestinations, selectHomeCards, selectNav, selectQuickActions, selectSettingsSections, splitBottomBar, type Destination } from './select';
import type { DestinationId, FeatureModule, HomeCardDef, NavEntry, Scope } from './types';

/** Para qué sirve, no cómo está hecho: así se agrupan en «Módulos». */
export const MODULE_GROUPS = ['money', 'sell', 'accountant'] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];

export interface ModuleDef {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  group: ModuleGroup;
  /** Plantillas de Cuadra que lo traen puesto. */
  in: readonly ('negocio' | 'despacho' | 'organizacion' | 'personal' | 'blanco')[];
  /** Destino que trae consigo: pasa a la barra del móvil mientras el espacio no haya elegido la suya. */
  brings?: DestinationId;
  /** Sección de Ajustes sin la que no sirve. Al encenderlo se ofrece completarla, si ya existe. */
  asks?: string;
}

export const MODULES = [
  { id: 'invoices', labelKey: 'common.module.invoices', icon: ReceiptText, group: 'sell', in: ['negocio'], brings: 'people', asks: 'documents' },
  { id: 'taxes', labelKey: 'common.module.taxes', icon: Percent, group: 'accountant', in: ['despacho'], asks: 'taxes' },
  { id: 'books', labelKey: 'common.module.books', icon: LibraryBig, group: 'accountant', in: ['despacho', 'organizacion'] },
  { id: 'budget', labelKey: 'common.module.budget', icon: ChartPie, group: 'money', in: ['personal', 'organizacion'] },
  { id: 'goals', labelKey: 'common.module.goals', icon: PiggyBank, group: 'money', in: ['personal', 'organizacion'] },
  { id: 'subscriptions', labelKey: 'common.module.subscriptions', icon: Repeat2, group: 'money', in: ['personal'] },
  { id: 'small_spend', labelKey: 'common.module.small_spend', icon: Coffee, group: 'money', in: ['personal'] },
  { id: 'san', labelKey: 'common.module.san', icon: HandCoins, group: 'money', in: [] },
] as const satisfies readonly ModuleDef[];

export type ModuleId = (typeof MODULES)[number]['id'];

export const isModuleId = (id: string): id is ModuleId => MODULES.some((m) => m.id === id);

export function moduleDef(id: ModuleId): ModuleDef & { id: ModuleId } {
  return MODULES.find((m) => m.id === id) as ModuleDef & { id: ModuleId };
}

/** Los perfiles de partida (AJUSTES §3): de un toque, lo que lleva una forma de usar Cuadra. Los mismos que ponen las preguntas del principio. */
export const PRESETS = [
  { id: 'mine', labelKey: 'common.preset.mine', modules: ['budget', 'goals', 'subscriptions', 'small_spend'] },
  { id: 'solo', labelKey: 'common.preset.solo', modules: ['invoices'] },
  { id: 'team', labelKey: 'common.preset.team', modules: ['invoices', 'taxes'] },
  { id: 'client', labelKey: 'common.preset.client', modules: ['taxes', 'books'] },
  { id: 'all', labelKey: 'common.preset.all', modules: MODULES.map((m): ModuleId => m.id) },
] as const satisfies readonly { id: string; labelKey: string; modules: readonly ModuleId[] }[];

export type PresetId = (typeof PRESETS)[number]['id'];

/** Lo que cambiaría al aplicar un perfil. Lo que esta versión no ofrece ni se enciende ni se apaga. */
export function presetChanges(id: PresetId, on: readonly ModuleId[], offered: readonly ModuleId[]): { on: ModuleId[]; off: ModuleId[] } {
  const wanted: readonly ModuleId[] = PRESETS.find((p) => p.id === id)?.modules ?? [];
  return { on: offered.filter((m) => wanted.includes(m) && !on.includes(m)), off: offered.filter((m) => !wanted.includes(m) && on.includes(m)) };
}

/** El perfil que es justo lo puesto, o `null`: a tu medida. */
export function matchingPreset(on: readonly ModuleId[], offered: readonly ModuleId[]): PresetId | null {
  const same = (p: (typeof PRESETS)[number]) => {
    const changes = presetChanges(p.id, on, offered);
    return changes.on.length === 0 && changes.off.length === 0;
  };
  return PRESETS.find(same)?.id ?? null;
}

/** Los módulos puestos, en el orden del registro: lo que el espacio decidió y, donde no dijo nada, lo de su plantilla. */
export function resolveModules(templateId: string | null, fromTemplate: readonly string[] | undefined, own: Readonly<Record<string, boolean>>): ModuleId[] {
  const born = (m: ModuleDef) => fromTemplate?.includes(m.id) ?? (m.in as readonly string[]).includes(templateId ?? '');
  return MODULES.filter((m) => own[m.id] ?? born(m)).map((m) => m.id);
}

type Flagged = { flag?: ModuleId | readonly ModuleId[] };

/** Los módulos de los que depende algo: con cualquiera puesto, se ve. */
export const flagsOf = (x: Flagged): readonly ModuleId[] => (x.flag === undefined ? [] : typeof x.flag === 'string' ? [x.flag] : x.flag);
export const isShown = (x: Flagged, on: readonly ModuleId[]): boolean => x.flag === undefined || flagsOf(x).some((id) => on.includes(id));

/** El registro tal como lo ve un espacio: sin lo que pertenece a módulos apagados. Las rutas quedan todas. */
export function withModules(features: readonly FeatureModule[], on: readonly ModuleId[]): FeatureModule[] {
  const shown = (x: Flagged) => isShown(x, on);
  return features.map((f) => {
    if (!shown(f)) return { id: f.id, ...(f.routes === undefined ? {} : { routes: f.routes }) };
    const out = { ...f };
    if (f.nav !== undefined) out.nav = f.nav.filter(shown);
    if (f.quickActions !== undefined) out.quickActions = f.quickActions.filter(shown);
    if (f.homeCards !== undefined) out.homeCards = f.homeCards.filter(shown);
    if (f.settingsSections !== undefined) out.settingsSections = f.settingsSections.filter(shown);
    if (f.settings !== undefined) out.settings = f.settings.filter(shown);
    return out;
  });
}

const usesOf = (f: FeatureModule): { module: ModuleId; labelKey: string | null }[] => (f.uses ?? []).map((u) => (typeof u === 'string' ? { module: u, labelKey: null } : u));

/**
 * Los módulos que ya hacen algo: una pantalla, un acceso, una tarjeta o algo por dentro. Los demás no se ofrecen, igual que
 * un destino vacío; tener solo ajustes no cuenta, porque no habría nada que ajustar.
 */
export function usedModules(features: readonly FeatureModule[]): ModuleDef[] {
  const named = new Set(
    features.flatMap((f) => [f, ...(f.nav ?? []), ...(f.quickActions ?? []), ...(f.homeCards ?? [])].flatMap(flagsOf).concat(usesOf(f).map((u) => u.module))),
  );
  return MODULES.filter((m) => named.has(m.id));
}

// ── Dónde se nota ───────────────────────────────────────────────────────────────────────

/** Un sitio donde un módulo pone algo. Con esto «Módulos» enseña el efecto antes de tocarlo. */
export type ModulePlace =
  | { kind: 'tab'; destination: DestinationId; entry: NavEntry }
  | { kind: 'quick' | 'card'; id: string; labelKey: string }
  | { kind: 'setting'; scope: Scope; id: string; labelKey: string }
  /** Solo cambia algo por dentro de una pantalla de esta feature: un campo al anotar, si dice cuál. */
  | { kind: 'inside'; feature: string; labelKey: string | null };

/** Una tarjeta de Inicio de esta versión, con el módulo del que es. */
export type KnownCard = Pick<HomeCardDef, 'id' | 'defaultVisible' | 'in'> & { module: ModuleId | null };

/** Las tarjetas de Inicio que se pueden poner y quitar en esta versión, en su orden y cada una con su módulo. */
export function cardsOf(features: readonly FeatureModule[]): KnownCard[] {
  const owner = new Map(features.flatMap((f) => (f.homeCards ?? []).map((c) => [c.id, c.flag ?? f.flag ?? null] as const)));
  return selectHomeCards(features)
    .filter(isFreeCard)
    .map((c) => ({ id: c.id, module: owner.get(c.id) ?? null, defaultVisible: c.defaultVisible, ...(c.in === undefined ? {} : { in: c.in }) }));
}

/**
 * El Inicio con el que nace un espacio de las preguntas: las tarjetas que pide su plan, en su orden, y cada una de las de
 * siempre donde suele ir. Vacío si es lo que saldría sin decir nada; lo que esta versión no tiene se ignora.
 */
export function plannedCards(known: readonly KnownCard[], wanted: readonly string[], modules: readonly string[], templateId: string): string[] {
  const own = known.filter((c) => cardFits(c, templateId) && (c.module === null || modules.includes(c.module)));
  const rank = (id: string) => own.findIndex((c) => c.id === id);
  const usual = own.filter((c) => c.defaultVisible).map((c) => c.id);
  const out = [...new Set(wanted)].filter((id) => rank(id) >= 0);
  for (const id of usual) {
    if (out.includes(id)) continue;
    const next = out.findIndex((x) => rank(x) > rank(id));
    out.splice(next < 0 ? out.length : next, 0, id);
  }
  return out.join() === usual.join() ? [] : out;
}

/** Tarjetas que llegan con unos módulos recién puestos y que un Inicio elegido a mano aún no lleva. */
export function arrivingCards(known: readonly KnownCard[], chosen: readonly string[], modules: readonly string[]): string[] {
  return chosen.length === 0 ? [] : known.filter((c) => c.module !== null && modules.includes(c.module) && c.defaultVisible && !chosen.includes(c.id)).map((c) => c.id);
}

/** Lo que es de este módulo, sitio a sitio y en el orden en que se ve. */
export function placesOf(features: readonly FeatureModule[], id: ModuleId): ModulePlace[] {
  const own = features.map((f) => {
    const mine = <T extends Flagged>(list: readonly T[] | undefined): T[] => (list ?? []).filter((x) => flagsOf(x.flag === undefined ? f : x).includes(id));
    return { id: f.id, nav: mine(f.nav), quickActions: mine(f.quickActions), homeCards: mine(f.homeCards), settingsSections: mine(f.settingsSections) };
  });
  return [
    ...selectNav(own).map((entry): ModulePlace => ({ kind: 'tab', destination: entry.destination, entry })),
    ...selectHomeCards(own).map((c): ModulePlace => ({ kind: 'card', id: c.id, labelKey: c.titleKey })),
    ...selectQuickActions(own).map((q): ModulePlace => ({ kind: 'quick', id: q.id, labelKey: q.labelKey })),
    ...features.flatMap((f) => usesOf(f).filter((u) => u.module === id).map((u): ModulePlace => ({ kind: 'inside', feature: f.id, labelKey: u.labelKey }))),
    ...(['workspace', 'root'] as const).flatMap((scope) => selectSettingsSections(own, scope).map((s): ModulePlace => ({ kind: 'setting', scope, id: s.id, labelKey: s.labelKey }))),
  ];
}

/** Lo que un espacio decide de su marco. */
export interface FrameChoices {
  templateId: string | null;
  modules: readonly ModuleId[];
  navBar: readonly DestinationId[];
  navOrder: readonly DestinationId[];
  homeCards: readonly string[] | null;
}
export interface Frame {
  destinations: Destination[];
  tabs: Destination[];
  rest: Destination[];
  cards: HomeCardDef[];
}

/** El marco entero que sale de unas decisiones: para enseñar cómo quedaría antes de guardarlas. */
export function frameOf(features: readonly FeatureModule[], { templateId, modules, navBar, navOrder, homeCards }: FrameChoices): Frame {
  const visible = withModules(features, modules);
  const destinations = orderDestinations(selectDestinations(visible), navOrder);
  return { destinations, ...splitBottomBar(destinations, navBar), cards: pickHomeCards(selectHomeCards(visible).filter((c) => cardFits(c, templateId)), homeCards) };
}
