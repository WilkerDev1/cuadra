// Las consultas de lo que propone o hizo una IA. Lo que se enseña antes de aceptar se ensaya contra el libro entero: cualquier
// cambio puede hacer que ya no salga igual, así que se vuelve a ensayar con cualquiera.
import { useCallback, useMemo, useState } from 'react';
import { TABLE_NAMES, type AgentEntered, type AgentProposal, type AgentProposalPreview, type Id, type Minor, type TableName } from '../../core';
import { useT } from '../../i18n';
import { def } from '../data/queryDefs';
import { useWorkspaceSetting } from '../data/hooks';
import { useCuadraQuery } from '../data/useCuadraQuery';
import { useConnections } from './connections';
import { sameDeed } from './read';
import { INSIDE, whoIs, type Who } from './who';

const EVERY: TableName[] = [...TABLE_NAMES];

export interface Sweep {
  broken: Id[];
  /** Las que ya no hacen lo mismo, o ahora avisan de algo. */
  doubtful: Id[];
  ready: { print: string; preview: AgentProposalPreview } | null;
}

export const proposalDefs = {
  waiting: (ws: Id) => def(['agentProposals.list', ws], ['agent_proposals'], (c) => c.agentProposals.list(ws)),
  /** Una que espera; `null` si ya no. */
  one: (ws: Id, id: Id) => def<AgentProposal | null>(['agentProposals.one', ws, id], ['agent_proposals'], async (c) => (await c.agentProposals.list(ws)).find((p) => p.id === id) ?? null),
  review: (ws: Id, ids: readonly Id[]) => def(['agentProposals.review', ws, ids], EVERY, (c) => c.agentProposals.review(ids)),
  /** Todas juntas. Una que ya no se puede no estropea las demás: se aparta y se dice cuál. */
  sweep: (ws: Id, ids: readonly Id[]) =>
    def<Sweep>(['agentProposals.sweep', ws, ids], EVERY, async (c) => {
      const broken: Id[] = [];
      for (let left = [...ids]; left.length > 0; ) {
        const r = await c.agentProposals.review(left);
        if (r.status === 'ready') {
          const doubtful: Id[] = [];
          for (const id of r.changed) {
            const [was, now] = [await c.agentProposals.get(id), await c.agentProposals.review([id])];
            if (now.status !== 'ready' || now.preview.warnings.length > 0 || !sameDeed(was.preview, now.preview)) doubtful.push(id);
          }
          return { broken, doubtful, ready: r };
        }
        if (r.status !== 'broken') return { broken, doubtful: [], ready: null };
        broken.push(r.id);
        left = left.filter((id) => id !== r.id);
      }
      return { broken, doubtful: [], ready: null };
    }),
  entered: (ws: Id) => def(['agentProposals.entered', ws], ['agent_proposals', 'audit_log'], (c) => c.agentProposals.entered(ws)),
  usual: (ws: Id) => def<Minor | null>(['agentProposals.usualLimit', ws], ['transactions'], (c) => c.agentProposals.usualLimit(ws)),
};

/** Lo de una misma conexión, junto y con su nombre. */
export interface FromWho<P> {
  who: Who;
  list: readonly P[];
}
export function byWho<P extends Pick<AgentProposal, 'connectionId' | 'actor'>>(all: readonly P[], who: (p: P) => Who): FromWho<P>[] {
  const out = new Map<string, FromWho<P>>();
  for (const p of all) {
    const w = who(p);
    out.set(w.id, { who: w, list: [...(out.get(w.id)?.list ?? []), p] });
  }
  return [...out.values()];
}

export function useWho(): (p: Pick<AgentProposal, 'connectionId' | 'actor'>) => Who {
  const t = useT();
  const connections = useConnections().data ?? [];
  return (p) => whoIs(p.connectionId, p.actor.client, connections, t);
}

/** Lo que hizo cada una y todavía no se ha mirado. Lo que ya se deshizo no hay que mirarlo. */
export function useUnseen(ws: Id): readonly FromWho<AgentEntered>[] {
  const who = useWho();
  const [seen] = useWorkspaceSetting('agent.seenAt');
  const entered = useCuadraQuery(proposalDefs.entered(ws)).data;
  if (seen === undefined || entered === undefined) return [];
  return byWho(entered.filter((e) => !e.undone && e.createdAt > (seen[e.connectionId ?? INSIDE] ?? '')), who);
}

/**
 * Lo que espera, junto por quien lo propone. Lo que se está aceptando no se quita de su sitio aunque ya no espere: ahí mismo
 * pasa a tinta, y ahí se queda hasta que se sale.
 */
export function useWaiting(ws: Id, only?: string) {
  const who = useWho();
  const q = useCuadraQuery(proposalDefs.waiting(ws));
  const [held, setHeld] = useState<readonly AgentProposal[]>([]);
  const hold = useCallback((p: AgentProposal) => setHeld((now) => [...now.filter((x) => x.id !== p.id), p]), []);
  const release = useCallback((id: Id) => setHeld((now) => now.filter((x) => x.id !== id)), []);
  const all = useMemo(() => {
    const list = q.data ?? [];
    const kept = held.filter((h) => !list.some((p) => p.id === h.id));
    return kept.length === 0 ? list : [...list, ...kept].sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }, [q.data, held]);
  const groups = byWho(all, who).filter((g) => only === undefined || g.who.id === only);
  return { groups, held, waiting: q.data, isError: q.isError, refetch: () => void q.refetch(), hold, release };
}
