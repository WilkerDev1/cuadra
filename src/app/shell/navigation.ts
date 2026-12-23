// Dónde está la persona: destino y sección de una ruta. Lógica pura, probada en navigation.test.ts.
import { resolveTo } from '../registry/links';
import { pickActiveNav, type Destination } from '../registry/select';
import type { DestinationId, NavEntry, SettingsSectionDef } from '../registry/types';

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
    ...settings.map((s) => ({ path: resolveTo(s.scope, s.to, wsId), index: false, destination: 'settings' as const, entry: null })),
  ];
  const active = candidates[pickActiveNav(candidates.map((c) => c.path), pathname, candidates.map((c) => c.index))];
  if (active === undefined) return null;
  const exact = pathname.replace(/\/+$/, '') === active.path;
  return { destination: active.destination, section: exact ? active.entry : null };
}

/** Las secciones que se enseñan como pestañas. Ajustes tiene su propia lista y un destino de una sola pestaña no lleva. */
export function tabsOf(destination: Destination | undefined): NavEntry[] {
  if (destination === undefined || destination.id === 'settings') return [];
  const tabs = destination.sections.filter((s) => s.tab !== false);
  return tabs.length < 2 ? [] : tabs;
}
