// Las conexiones con otras IA, al día en toda la app: cada vez que un programa llama, se quita una, cambia lo que puede o
// empieza a editar, se vuelven a pedir.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useReducer } from 'react';
import type { Connection } from '../../core';
import { useCuadra } from '../data/CuadraProvider';
import { def } from '../data/queryDefs';
import { useCuadraQuery } from '../data/useCuadraQuery';

const LIST = 'connections.list';
/** Todas, también las quitadas: de la más nueva a la más vieja. */
export const connectionsDef = () => def([LIST], ['settings'], (c) => c.connections.list({ removed: true }));

export function useFresh(name: string): void {
  const cuadra = useCuadra();
  const cache = useQueryClient();
  useEffect(() => cuadra.connections.subscribe(() => void cache.invalidateQueries({ queryKey: [name] })), [cuadra, cache, name]);
}

export function useConnections() {
  useFresh(LIST);
  return useCuadraQuery(connectionsDef());
}

/** Las que pueden editar ahora. `left`: los minutos que le quedan; `null`, hasta que se quite. */
export interface Editing {
  connection: Connection;
  left: number | null;
}
const MINUTE = 60_000;
export const editingNow = (list: readonly Connection[], now: number): Editing[] =>
  list.flatMap((connection) => {
    const { editing } = connection;
    if (editing === undefined || connection.removedAt !== null) return [];
    const left = editing.until === null ? null : Math.ceil((Date.parse(editing.until) - now) / MINUTE);
    return left !== null && left <= 0 ? [] : [{ connection, left }];
  });

/** Al día también con el reloj: los minutos bajan solos y, al acabarse, desaparece. */
export function useEditing(): readonly Editing[] {
  const list = useConnections().data ?? [];
  const some = list.some((c) => c.editing !== undefined);
  const [, tick] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!some) return;
    const id = window.setInterval(tick, 10_000);
    return () => window.clearInterval(id);
  }, [some]);
  return editingNow(list, Date.now());
}
