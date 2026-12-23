// Contenido de la página «Más»: los destinos que no caben en la barra inferior, con todo lo suyo a un toque. Ajustes es una
// fila: dentro tiene su lista y su buscador.
import type { Destination } from '../registry/select';
import type { NavEntry, Scope } from '../registry/types';

export interface MoreItem {
  id: string;
  scope: Scope;
  to: string;
  labelKey: string;
  icon: NavEntry['icon'];
}

export interface MoreGroup {
  id: string;
  /** Sin título: los destinos de una sola pantalla van juntos arriba. */
  labelKey: string | null;
  items: MoreItem[];
}

export function buildMoreGroups(overflow: readonly Destination[]): MoreGroup[] {
  const single: MoreItem[] = [];
  const groups: MoreGroup[] = [];
  for (const d of overflow) {
    if (d.sections.length === 1) {
      single.push({ id: d.id, scope: 'workspace', to: d.landing.to, labelKey: d.labelKey, icon: d.icon });
    } else {
      groups.push({ id: d.id, labelKey: d.labelKey, items: d.sections.map(({ id, to, labelKey, icon }) => ({ id, scope: 'workspace', to, labelKey, icon })) });
    }
  }
  return single.length === 0 ? groups : [{ id: 'single', labelKey: null, items: single }, ...groups];
}
