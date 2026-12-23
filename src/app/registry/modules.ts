// Los módulos de Cuadra (PLAN-0.2). Añadir uno es una entrada en `MODULES` y sus tres textos en `i18n/es/common.ts`
// (nombre, qué añade y cómo lo busca la gente): «Qué lleva» en Ajustes, los perfiles de partida, el buscador, los
// valores por plantilla y el tipo `ModuleId` salen de aquí.
//
// Un módulo quita o pone pantallas y campos, nunca datos: apagado, lo suyo sigue en el libro, en las sumas y en el
// respaldo, y un enlace directo a algo suyo abre igual. Fiado, fijos, arqueo, conciliación y cierres no son módulos:
// están siempre.
import { ChartPie, Coffee, HandCoins, LibraryBig, Percent, PiggyBank, ReceiptText, Repeat2, type LucideIcon } from 'lucide-react';
import type { KnownCard, PresetId } from './presets';
import { orderDestinations, pickHomeCards, selectDestinations, selectHomeCards, selectNav, selectQuickActions, selectSettingsSections, splitBottomBar, type Destination } from './select';
import type { DestinationId, FeatureModule, HomeCardDef, NavEntry, Scope } from './types';

/** Para qué sirve, no cómo está hecho: así se agrupan en «Qué lleva». */
export const MODULE_GROUPS = ['money', 'sell', 'accountant'] as const;
export type ModuleGroup = (typeof MODULE_GROUPS)[number];

export interface ModuleDef {
  id: string;
  labelKey: string;
  icon: LucideIcon;
  group: ModuleGroup;
  /** Plantillas de Cuadra que lo traen puesto. */
  in: readonly ('negocio' | 'despacho' | 'organizacion' | 'personal' | 'blanco')[];
  /** Perfiles de partida que lo ponen. «Todo» los pone todos y no se nombra. */
  for: readonly Exclude<PresetId, 'all'>[];
  /** Destino que trae consigo: pasa a la barra del móvil mientras el espacio no haya elegido la suya. */
  brings?: DestinationId;
  /** Sección de Ajustes sin la que no sirve. Al encenderlo se ofrece completarla, si ya existe. */
  asks?: string;
}

export const MODULES = [
  { id: 'invoices', labelKey: 'common.module.invoices', icon: ReceiptText, group: 'sell', in: ['negocio'], for: ['solo', 'team'], brings: 'people', asks: 'documents' },
  { id: 'taxes', labelKey: 'common.module.taxes', icon: Percent, group: 'accountant', in: ['despacho'], for: ['client'], asks: 'taxes' },
  { id: 'books', labelKey: 'common.module.books', icon: LibraryBig, group: 'accountant', in: ['despacho', 'organizacion'], for: ['client'] },
  { id: 'budget', labelKey: 'common.module.budget', icon: ChartPie, group: 'money', in: ['personal', 'organizacion'], for: ['money'] },
  { id: 'goals', labelKey: 'common.module.goals', icon: PiggyBank, group: 'money', in: ['personal', 'organizacion'], for: ['money'] },
  { id: 'subscriptions', labelKey: 'common.module.subscriptions', icon: Repeat2, group: 'money', in: ['personal'], for: ['money'] },
  { id: 'small_spend', labelKey: 'common.module.small_spend', icon: Coffee, group: 'money', in: ['personal'], for: ['money'] },
  { id: 'san', labelKey: 'common.module.san', icon: HandCoins, group: 'money', in: [], for: [] },
] as const satisfies readonly ModuleDef[];

export type ModuleId = (typeof MODULES)[number]['id'];

export const isModuleId = (id: string): id is ModuleId => MODULES.some((m) => m.id === id);

export function moduleDef(id: ModuleId): ModuleDef & { id: ModuleId } {
  return MODULES.find((m) => m.id === id) as ModuleDef & { id: ModuleId };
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

/** Los módulos que ya hacen algo: alguna feature los nombra. Los demás no se ofrecen, igual que un destino vacío. */
export function usedModules(features: readonly FeatureModule[]): ModuleDef[] {
  const named = new Set(
    features.flatMap((f) => [f, ...(f.nav ?? []), ...(f.quickActions ?? []), ...(f.homeCards ?? []), ...(f.settingsSections ?? []), ...(f.settings ?? [])].flatMap(flagsOf).concat(usesOf(f).map((u) => u.module))),
  );
  return MODULES.filter((m) => named.has(m.id));
}

// ── Dónde se nota ───────────────────────────────────────────────────────────────────────

/** Un sitio donde un módulo pone algo. Con esto «Qué lleva» enseña el efecto antes de tocarlo. */
export type ModulePlace =
  | { kind: 'tab'; destination: DestinationId; entry: NavEntry }
  | { kind: 'quick' | 'card'; id: string; labelKey: string }
  | { kind: 'setting'; scope: Scope; id: string; labelKey: string }
  /** Solo cambia algo por dentro de una pantalla de esta feature: un campo al anotar, si dice cuál. */
  | { kind: 'inside'; feature: string; labelKey: string | null };

/** Las tarjetas de Inicio que se pueden poner y quitar en esta versión, cada una con su módulo. */
export function cardsOf(features: readonly FeatureModule[]): KnownCard[] {
  const owner = new Map(features.flatMap((f) => (f.homeCards ?? []).map((c) => [c.id, c.flag ?? f.flag ?? null] as const)));
  return selectHomeCards(features).filter((c) => c.pinned !== true).map((c) => ({ id: c.id, module: owner.get(c.id) ?? null, defaultVisible: c.defaultVisible }));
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
  modules: readonly ModuleId[];
  navBar: readonly DestinationId[];
  navOrder: readonly DestinationId[];
  homeCards: readonly string[] | null;
}
export interface Frame {
  destinations: Destination[];
  tabs: Destination[];
  overflow: Destination[];
  cards: HomeCardDef[];
}

/** El marco entero que sale de unas decisiones: para enseñar cómo quedaría antes de guardarlas. */
export function frameOf(features: readonly FeatureModule[], { modules, navBar, navOrder, homeCards }: FrameChoices): Frame {
  const visible = withModules(features, modules);
  const destinations = orderDestinations(selectDestinations(visible), navOrder);
  return { destinations, ...splitBottomBar(destinations, navBar), cards: pickHomeCards(selectHomeCards(visible), homeCards) };
}
