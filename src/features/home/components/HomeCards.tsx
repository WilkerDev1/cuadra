// Las tarjetas que cada feature aporta a Inicio (`homeCards` del registro), en el orden del espacio.
import { lazy, Suspense, type ComponentType, type LazyExoticComponent } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useHomeCards } from '../../../app/registry/hooks';
import type { HomeCardDef } from '../../../app/registry/types';
import type { Id } from '../../../core';

const loaded = new Map<string, LazyExoticComponent<ComponentType<{ workspaceId: Id }>>>();
function componentOf(card: HomeCardDef) {
  let found = loaded.get(card.id);
  if (found === undefined) loaded.set(card.id, (found = lazy(async () => ({ default: (await card.lazy()).Component }))));
  return found;
}

/** Cada tarjeta decide si tiene algo que decir: la que no, no ocupa sitio. */
export function HomeCards({ skip }: { skip?: string }) {
  const workspaceId = useWorkspaceId();
  return useHomeCards().filter((c) => c.id !== skip).map((card) => {
    const Card = componentOf(card);
    return (
      <Suspense key={card.id} fallback={null}>
        <Card workspaceId={workspaceId} />
      </Suspense>
    );
  });
}
