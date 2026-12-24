// Las conexiones con otras IA, al día en toda la app: cada vez que un programa llama, se quita una, cambia lo que puede o
// empieza a editar, se vuelven a pedir.
import { useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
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
