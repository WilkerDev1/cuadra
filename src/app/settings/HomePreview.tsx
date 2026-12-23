// Una tarjeta de Inicio en miniatura: la de verdad, con los datos del espacio, sin poder tocarse.
import { Suspense } from 'react';
import type { Id } from '../../core';
import { useT } from '../../i18n';
import { HomeCardView } from '../registry/homeCard';
import type { HomeCardDef } from '../registry/types';
import './mini.css';

export function CardMini({ card, workspaceId }: { card: HomeCardDef; workspaceId: Id }) {
  const t = useT();
  return (
    <div className="ajmini" data-wide={card.wide} data-pinned={card.pinned} inert>
      <div className="ajmini__live">
        <Suspense fallback={null}>
          <HomeCardView card={card} workspaceId={workspaceId} layout={card.wide === true ? 'wide' : 'narrow'} />
        </Suspense>
      </div>
      {/* Una tarjeta callada (hoy no hay nada pendiente) no pinta nada: aquí dice al menos cómo se llama. */}
      <p className="ajmini__name">{t(card.titleKey)}</p>
    </div>
  );
}
