// Dónde está la persona: destino y sección de una ruta. Lógica pura, probada en navigation.test.ts.
import { resolveTo } from '../registry/links';
import { pickActiveNav, type Destination } from '../registry/select';
import type { DestinationId, NavEntry, NavNeed, SettingsSectionDef } from '../registry/types';

export interface NavPlace {
  destination: DestinationId;
  /** La sección, solo si la ruta es exactamente su pantalla (no un detalle dentro de ella). */
  section: NavEntry | null;
}

/** Destino al que pertenece `pathname`: gana la ruta registrada más larga; las secciones de Ajustes cuentan como Ajustes. */
export function locate(
  destinations: readonly Destination[],
  settings: readonly SettingsSectionDef[],
  pathname: string,
  wsId: string | undefined,
): NavPlace | null {
  const entries = destinations.flatMap((d) => d.sections);
  const candidates = [
    ...entries.map((entry) => ({ path: resolveTo('workspace', entry.to, wsId), index: entry.to === '', destination: entry.destination, entry })),
    ...entries.flatMap((e) => (e.covers ?? []).map((to) => ({ path: resolveTo('workspace', to, wsId), index: false, destination: e.destination, entry: null }))),
    ...settings.map((s) => ({ path: resolveTo(s.scope, s.to, wsId), index: false, destination: 'settings' as const, entry: null })),
  ];
  const active = candidates[pickActiveNav(candidates.map((c) => c.path), pathname, candidates.map((c) => c.index))];
  if (active === undefined) return null;
  const exact = pathname.replace(/\/+$/, '') === active.path;
  return { destination: active.destination, section: exact ? active.entry : null };
}

/** A dónde lleva una pestaña, con lo que el destino comparte entre las suyas (el periodo de Análisis). */
export function tabHref(destination: Destination, section: NavEntry, wsId: string | undefined, search: URLSearchParams): string {
  const kept = new URLSearchParams((destination.carries ?? []).flatMap((key) => search.getAll(key).map((value) => [key, value])));
  const path = resolveTo('workspace', section.to, wsId);
  return kept.size === 0 ? path : `${path}?${kept.toString()}`;
}

const NO_GAPS: ReadonlySet<NavNeed> = new Set();

/** Las secciones que se enseñan como pestañas. Ajustes tiene su propia lista y un destino de una sola pestaña no lleva. */
export function tabsOf(destination: Destination | undefined, gaps: ReadonlySet<NavNeed> = NO_GAPS, current: NavEntry | null = null): NavEntry[] {
  if (destination === undefined || destination.id === 'settings') return [];
  const tabs = destination.sections.filter((s) => s.tab !== false && s.within === undefined && (s === current || s.needs === undefined || !gaps.has(s.needs)));
  return tabs.length < 2 ? [] : tabs;
}

/** La pestaña que queda marcada: la propia o, en una pantalla que vive dentro de otra, la de esa otra. */
export function tabFor(tabs: readonly NavEntry[], section: NavEntry): NavEntry {
  return tabs.find((s) => s.id === (section.within ?? section.id)) ?? section;
}
