// Las conexiones que se ven, al día: cada vez que un programa llama, se quita una o cambia un espacio, se vuelven a pedir.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect } from 'react';
import { agentLink } from '../../app/data/agentLink';
import { useCuadra } from '../../app/data/CuadraProvider';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import type { Connection } from '../../core';
import { SAMPLE_KEY } from './logic';

const LIST = 'connections.list';
const OUT = 'connections.outgoing';

function useFresh(name: string): void {
  const cuadra = useCuadra();
  const cache = useQueryClient();
  useEffect(() => cuadra.connections.subscribe(() => void cache.invalidateQueries({ queryKey: [name] })), [cuadra, cache, name]);
}

/** Todas, también las quitadas: de la más nueva a la más vieja. */
export function useConnections() {
  useFresh(LIST);
  return useCuadraQuery({ key: [LIST], tables: ['settings'], fn: (c) => c.connections.list({ removed: true }) });
}
export function useOutgoing(id: string) {
  useFresh(OUT);
  return useCuadraQuery({ key: [OUT, undefined, id], tables: ['settings'], fn: (c) => c.connections.outgoing(id) });
}

export const isLive = (c: Connection): boolean => c.removedAt === null;

export function useConnectionsValue(): string | undefined {
  const live = useConnections().data?.filter(isLive).length ?? 0;
  return live === 0 ? undefined : String(live);
}

/** Qué programas hay y qué se escribiría en cada uno. Se vuelve a mirar al volver a la ventana: pudo instalarse uno. */
export function usePrograms() {
  const link = agentLink();
  return useQuery({
    queryKey: ['connections.programs'],
    queryFn: () => link!.look(SAMPLE_KEY),
    enabled: link !== null,
    staleTime: 0,
    gcTime: 0,
    refetchOnMount: 'always',
    refetchOnWindowFocus: true,
  });
}
