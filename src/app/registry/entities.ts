// Dónde se abre cada cosa. Una sola tabla: lo relacionado, los enlaces de una ficha y el buscador salen de aquí.
import { matchPath } from 'react-router';
import { CalendarClock, CalendarCheck2, Calculator, FileText, Handshake, Layers, Percent, PiggyBank, Receipt, RotateCw, Scale, UserRound, Wallet, type LucideIcon } from 'lucide-react';
import type { Id } from '../../core';
import { features } from './collect';
import { hrefFor } from './links';

export type EntityKind = 'transaction' | 'contact' | 'account' | 'invoice' | 'debt' | 'schedule' | 'goal' | 'reconciliation' | 'count' | 'closing' | 'batch' | 'san' | 'tax_month';

const ENTITIES: Record<EntityKind, { path: string; icon: LucideIcon }> = {
  transaction: { path: 'movimientos', icon: Receipt },
  contact: { path: 'personas', icon: UserRound },
  account: { path: 'cuentas', icon: Wallet },
  invoice: { path: 'facturas', icon: FileText },
  debt: { path: 'deudas', icon: Handshake },
  schedule: { path: 'fijos', icon: CalendarClock },
  goal: { path: 'apartados', icon: PiggyBank },
  reconciliation: { path: 'conciliaciones', icon: Scale },
  count: { path: 'arqueos', icon: Calculator },
  closing: { path: 'cierres', icon: CalendarCheck2 },
  batch: { path: 'lotes', icon: Layers },
  san: { path: 'personas/sanes', icon: RotateCw },
  tax_month: { path: 'impuestos', icon: Percent },
};

export const entityIcon = (kind: EntityKind): LucideIcon => ENTITIES[kind].icon;

/** Rutas `cosa/:id` o `parte/cosa/:id` que alguna feature registró. Se mira una vez. */
let opened: Set<string> | null = null;
const opens = (path: string): boolean => {
  opened ??= new Set(features.flatMap((f) => (f.routes ?? []).flatMap((r) => (r.scope === 'workspace' && /^[^:]+\/:\w+$/.test(r.path) ? [r.path.slice(0, r.path.indexOf('/:'))] : []))));
  return opened.has(path);
};

/** La ficha de una cosa (`/e/…/personas/…`), o `null` si todavía no tiene pantalla: entonces no es un enlace. */
export function entityPath(wsId: Id, kind: EntityKind, id: Id): string | null {
  // Un mes no es una ficha: es Impuestos puesto en ese mes (`impuestos/:form` es otra cosa).
  if (kind === 'tax_month') return hrefFor({ type: 'tax_month', id }, wsId);
  const { path } = ENTITIES[kind];
  return opens(path) ? `/e/${wsId}/${path}/${id}` : null;
}

/** ¿Hay una pantalla registrada para este enlace? Lo que aún no la tiene no se ofrece como destino. */
export function hasScreen(href: string): boolean {
  const path = href.split('?')[0]!;
  return features.some((f) => f.routes?.some((r) => matchPath(r.scope === 'workspace' ? `/e/:wsId/${r.path}` : `/${r.path}`, path) !== null) === true);
}
