import { createContext, useContext, useId, useLayoutEffect, useState } from 'react';
import type { MenuItem } from './Overlay';

/**
 * El único ⋯ de la cabecera del teléfono. Lo que en ancho son varios botones (Exportar) y el menú de la pantalla, aquí se
 * juntan: cada uno deja sus acciones y el marco las enseña en un solo menú, siempre en el mismo sitio.
 */
export interface BarItems {
  put(id: string, group: { order: number; label: string; items: readonly MenuItem[] }): void;
  drop(id: string): void;
  subscribe(listener: () => void): () => void;
  version(): number;
  groups(): { order: number; label: string; items: readonly MenuItem[] }[];
}

const looks = (g: { order: number; label: string; items: readonly MenuItem[] }) => [g.order, g.label, ...g.items.map((i) => `${i.id}/${i.label}/${i.disabled === true}/${i.tone ?? ''}`)].join('|');

export function createBarItems(): BarItems {
  const all = new Map<string, { order: number; label: string; items: readonly MenuItem[] }>();
  const listeners = new Set<() => void>();
  let version = 0;
  const tell = () => {
    version += 1;
    for (const l of [...listeners]) l();
  };
  return {
    // Lo que hace cada acción cambia en cada pintada; el menú solo se vuelve a pintar si cambia lo que se lee en él.
    put(id, group) {
      const before = all.get(id);
      all.set(id, group);
      if (before === undefined || looks(before) !== looks(group)) tell();
    },
    drop(id) {
      if (all.delete(id)) tell();
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    version: () => version,
    groups: () => [...all.values()].sort((a, b) => a.order - b.order),
  };
}

/** Lo que hay en la barra del teléfono; `null` fuera de ella. Ahí solo caben iconos. */
export const ActionsInBar = createContext<BarItems | null>(null);

/** Deja estas acciones en el ⋯ de la barra. `true` si se está en ella: entonces quien llama no pinta su botón. */
export function useInBarMenu(label: string, items: readonly MenuItem[], order = 0, enabled = true): boolean {
  const bar = useContext(ActionsInBar);
  const id = useId();
  const on = bar !== null && enabled;
  useLayoutEffect(() => {
    if (on) bar.put(id, { order, label, items });
  });
  useLayoutEffect(() => (on ? () => bar.drop(id) : undefined), [bar, id, on]);
  return on;
}

export function useBarItems(): BarItems {
  return useState(createBarItems)[0];
}
