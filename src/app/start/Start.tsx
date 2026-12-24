// Una pantalla sin nada, o casi: lo que se pregunta y las piezas que lo contestan. Aquí se decide lo que es igual en todas:
// cada pieza lleva a una pantalla que existe en este espacio, y a quien no puede o no debe anotar no se le invita.
import type { ReactNode } from 'react';
import { useAmountsHidden } from '../../ui/domain/hidden';
import { EmptyState, type StartTile } from '../../ui';
import { useAuth } from '../data/auth';
import { useSpaceProfile, useWorkspace } from '../data/hooks';
import { hrefOf } from '../registry/links';
import type { ModuleId } from '../registry/modules';
import { useGo } from '../registry/navigation';
import { canStart, inSpace } from './rules';

export type StartItem = Omit<StartTile, 'href' | 'onOpen'> & {
  /** Solo si este espacio lo lleva encendido. */
  module?: ModuleId;
} & (
    | {
        /** La ruta, con el formulario ya empezado (`?cual=…`). */
        to: string;
      }
    | { onOpen: () => void }
  );

export interface StartProps {
  /** «¿En qué san estás?». */
  ask: string;
  /** Lo mismo sin invitar: «Ningún san». Sale con los montos escondidos o el espacio archivado. */
  said?: string;
  items: readonly StartItem[];
  lead?: ReactNode;
  leadLast?: boolean;
  /** Debajo de lo poco que ya hay. */
  more?: boolean;
}

/** Si aquí se invita a crear. `null` mientras no se sabe: entonces no se pinta ni una cosa ni la otra. */
export function useCanStart(): boolean | null {
  const hidden = useAmountsHidden();
  const { lent } = useAuth();
  const ws = useWorkspace().data;
  return ws === undefined ? null : canStart({ hidden, lent: lent !== null, archived: ws.archivedAt !== null });
}

function tileOf({ module: _, ...item }: StartItem, go: (to: string) => void): StartTile {
  if (!('to' in item)) return item;
  const { to, ...tile } = item;
  return { ...tile, href: hrefOf(to), onOpen: () => go(to) };
}

export function Start({ ask, said, items, ...rest }: StartProps) {
  const go = useGo();
  const { modules } = useSpaceProfile();
  const can = useCanStart();
  if (can === null) return null;
  if (!can) return said === undefined ? null : <EmptyState message={said} />;
  return <EmptyState kind="start" ask={ask} items={inSpace(items, modules).map((item) => tileOf(item, go))} {...rest} />;
}
