// Las conexiones que se ven, al día: cada vez que un programa llama, se quita una o cambia un espacio, se vuelven a pedir.
import { useQuery } from '@tanstack/react-query';
import { agentLink } from '../../app/data/agentLink';
import { def } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { useConnections, useFresh } from '../../app/proposals/connections';
import type { Connection, Id } from '../../core';
import { SAMPLE_KEY } from './logic';

export { useConnections };

const OUT = 'connections.outgoing';

export const connectionDefs = {
  /** Lo que ha salido por una. */
  outgoing: (id: Id) => def([OUT, undefined, id], ['settings'], (c) => c.connections.outgoing(id)),
};

export function useOutgoing(id: Id) {
  useFresh(OUT);
  return useCuadraQuery(connectionDefs.outgoing(id));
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
