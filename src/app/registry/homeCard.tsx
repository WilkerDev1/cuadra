// Una tarjeta de Inicio del registro, pintada por quien la necesite: Inicio y su miniatura en Ajustes.
import { lazy, type ComponentType, type LazyExoticComponent } from 'react';
import type { HomeCardDef, HomeCardProps } from './types';

const loaded = new Map<string, LazyExoticComponent<ComponentType<HomeCardProps>>>();

/** Se carga sola: quien la pinta pone el `Suspense`, uno para todas, y así aparecen juntas. */
export function HomeCardView({ card, ...props }: HomeCardProps & { card: HomeCardDef }) {
  let Card = loaded.get(card.id);
  if (Card === undefined) loaded.set(card.id, (Card = lazy(async () => ({ default: (await card.lazy()).Component }))));
  return <Card {...props} />;
}
