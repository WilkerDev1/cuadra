// Lo que hay detrás del nombre del espacio en el teléfono: los destinos que no caben en la barra, con todo lo suyo a un
// toque. Ajustes es uno solo: dentro tiene su lista y su buscador.
import type { Destination } from '../registry/select';
import type { NavEntry, NavNeed, Scope } from '../registry/types';

export interface RestItem {
  id: string;
  scope: Scope;
  to: string;
  labelKey: string;
  icon: NavEntry['icon'];
}

export interface RestGroup {
  id: string;
  /** Sin título: los destinos de una sola pantalla van juntos arriba. */
  labelKey: string | null;
  items: RestItem[];
}

export function restGroups(rest: readonly Destination[], gaps: ReadonlySet<NavNeed> = new Set()): RestGroup[] {
  const single: RestItem[] = [];
  const groups: RestGroup[] = [];
  for (const d of rest) {
    const sections = d.sections.filter((s) => s.needs === undefined || !gaps.has(s.needs));
    if (sections.length === 1) {
      single.push({ id: d.id, scope: 'workspace', to: d.landing.to, labelKey: d.labelKey, icon: d.icon });
    } else {
      groups.push({ id: d.id, labelKey: d.labelKey, items: sections.map(({ id, to, labelKey, icon }) => ({ id, scope: 'workspace', to, labelKey, icon })) });
    }
  }
  return single.length === 0 ? groups : [{ id: 'single', labelKey: null, items: single }, ...groups];
}
