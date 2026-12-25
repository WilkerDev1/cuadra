// «Cambiar» abre el formulario de siempre con lo propuesto ya puesto. Aquí se dice cuál es el de cada cosa. Lo que no tiene
// uno (anular, cerrar un mes) no ofrece cambiarse: se acepta o se descarta.
import type { Id } from '../../core';
import { hasScreen } from '../registry/entities';
import type { ProposalView, ProposedThing } from './read';

export const PROPOSAL_PARAM = 'propuesta';

type Way = (x: ProposedThing) => [path: string, params?: Record<string, string>] | null;
const own = (path: (id: Id) => string): Way => (x) => (x.entityId === null ? null : [path(x.entityId)]);
const at = (path: string, params?: Record<string, string>): Way => () => (params === undefined ? [path] : [path, params]);
const count: Way = (x) => (x.accountId === null ? null : [`cuentas/${x.accountId}/contar`]);

/** Lo que no es un movimiento, cada cosa a su formulario. */
const FORMS: Readonly<Record<string, Way>> = {
  'audit.schedule.create': at('por-venir/fijos/nuevo'),
  'audit.subscription.create': at('por-venir/fijos/nuevo', { suscripcion: '1' }),
  'audit.schedule.edit': own((id) => `fijos/${id}/editar`),
  'audit.budget.set': at('por-venir/presupuesto'),
  'audit.budget.set_goal': at('por-venir/presupuesto'),
  'audit.goal.create': at('por-venir/apartados/nuevo'),
  'audit.account.create': at('cuentas/nueva'),
  'audit.account.rename': own((id) => `cuentas/${id}/editar`),
  'audit.account.edit': own((id) => `cuentas/${id}/editar`),
  'audit.opening.create': (x) => (x.accountId === null ? null : [`cuentas/${x.accountId}/editar`]),
  'audit.opening.edit': (x) => (x.accountId === null ? null : [`cuentas/${x.accountId}/editar`]),
  'audit.san.create': at('personas/sanes/nuevo'),
  'audit.invoice.create': at('facturas/nueva'),
  'audit.quote.create': at('facturas/nueva', { tipo: 'cotizacion' }),
  'audit.invoice.edit': own((id) => `facturas/${id}/editar`),
  'audit.quote.edit': own((id) => `facturas/${id}/editar`),
  'audit.cash.match': count,
  'audit.cash.count': count,
  'audit.cash.adjusted': count,
};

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
  const form = FORMS[thing.message];
  if (form !== undefined) {
    const way = thing.wontFit ? null : form(thing);
    return way === null ? null : to(...way);
  }
  // Lo demás de las herramientas (pausar, cerrar, desactivar) no tiene formulario.
  if (thing.what !== null) return null;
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
