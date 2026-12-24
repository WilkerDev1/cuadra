// «Cambiar» abre el formulario de siempre con lo propuesto ya puesto. Aquí se dice cuál es el de cada cosa. Lo que no tiene
// uno (anular, cerrar un mes) no ofrece cambiarse: se acepta o se descarta.
import type { Id } from '../../core';
import { hasScreen } from '../registry/entities';
import type { ProposalView } from './read';

export const PROPOSAL_PARAM = 'propuesta';

/** Los datos de una persona que se escriben en su sitio tal como son. De uno en uno: cada uno se guarda solo. */
const IN_PLACE = new Set(['contact:phone', 'contact:email', 'contact:address']);

export function editPath(ws: Id, proposalId: Id, { things }: Pick<ProposalView, 'things'>): string | null {
  const [thing] = things;
  if (thing === undefined) return null;
  const to = (path: string, params: Record<string, string> = {}): string | null => {
    const href = `/e/${ws}/${path}?${new URLSearchParams({ ...params, [PROPOSAL_PARAM]: proposalId }).toString()}`;
    return hasScreen(href) ? href : null;
  };
  const moves = things.every((x) => x.deed === 'add' && x.entityType === 'transaction' && (x.kind === 'income' || x.kind === 'expense'));
  if (things.length > 1) return moves ? to('captura') : null;
  const { deed, entityType: type, entityId, kind } = thing;
  if (deed === 'add') {
    if (type === 'transfer') return to('transferencia');
    if (type === 'transaction' || type === 'split') return kind === 'transfer' ? to('transferencia') : to('nuevo', { tipo: kind === 'income' ? 'entrada' : 'salida' });
    if (type === 'debt' && thing.debt !== null && thing.debt.beforeMinor !== null && thing.minor !== null && entityId !== null) return to('personas/cobrar', { deuda: entityId });
    return null;
  }
  if (deed !== 'edit' || entityId === null) return null;
  if (type === 'transaction') return to('nuevo', { editar: entityId });
  if (type === 'option' && thing.contact && thing.lines.length === 1 && IN_PLACE.has(thing.lines[0]!.path)) return to(`personas/${entityId}`);
  return null;
}
