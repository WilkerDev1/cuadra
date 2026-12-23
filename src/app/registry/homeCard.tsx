// Una tarjeta de Inicio del registro, pintada por quien la necesite: Inicio y su miniatura en Ajustes.
import { lazy, useState, type ComponentType } from 'react';
import type { HomeCardDef, HomeCardProps } from './types';

type Card = ComponentType<HomeCardProps>;
const ready = new Map<string, Card>();
const waiting = new Map<string, Card>();

/** Las trae antes de pintar: así Inicio entra entero y no pasa por el esqueleto. */
export async function loadHomeCards(cards: readonly HomeCardDef[]): Promise<void> {
  await Promise.all(cards.map(async (card) => void ready.set(card.id, (await card.lazy()).Component)));
}

function componentOf(card: HomeCardDef): Card {
  const found = ready.get(card.id) ?? waiting.get(card.id);
  if (found !== undefined) return found;
  const later = lazy(async () => {
    await loadHomeCards([card]);
    return { default: ready.get(card.id) as Card };
  });
  waiting.set(card.id, later);
  return later;
}

/** Si aún no está cargada, espera en el `Suspense` de quien la pinta: uno para todas, y así aparecen juntas. */
export function HomeCardView({ card, ...props }: HomeCardProps & { card: HomeCardDef }) {
  const [Card] = useState(() => componentOf(card));
  return <Card {...props} />;
}
