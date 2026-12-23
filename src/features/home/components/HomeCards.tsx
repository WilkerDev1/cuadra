// Las tarjetas que cada feature aporta a Inicio (`homeCards` del registro), en el orden del espacio.
import { useWorkspaceId } from '../../../app/data/hooks';
import { HomeCardView } from '../../../app/registry/homeCard';
import { useHomeCards } from '../../../app/registry/hooks';
import type { HomeCardDef, HomeLayout } from '../../../app/registry/types';
import { useT } from '../../../i18n';

/**
 * En un libro en blanco solo salen las de paso (lo que queda por poner) y Pendientes: un fijo puede vencer antes del primer
 * movimiento.
 */
export function BlankCards() {
  const workspaceId = useWorkspaceId();
  return useHomeCards()
    .filter((c) => c.passing === true || c.id === 'attention')
    .map((c) => <HomeCardView key={c.id} card={c} workspaceId={workspaceId} layout="narrow" />);
}

/** Cada tarjeta decide si tiene algo que decir: la que no, no ocupa sitio. En el panel van en dos columnas. */
export function HomeCards({ layout }: { layout: HomeLayout }) {
  const t = useT();
  const workspaceId = useWorkspaceId();
  const cards = useHomeCards();
  const view = (card: HomeCardDef) => <HomeCardView key={card.id} card={card} workspaceId={workspaceId} layout={layout} />;
  if (layout === 'narrow') return cards.filter((c) => c.wide !== true).map(view);
  // La pizarra ocupa el ancho; lo demás, cada cosa en su columna, y lo de paso primero.
  const free = cards.filter((c) => c.pinned !== true);
  return (
    <>
      {cards.filter((c) => c.pinned === true).map(view)}
      <div className="home-grid">
        <div className="home-main">{free.filter((c) => c.size === 'full').map(view)}</div>
        <aside className="home-side" aria-label={t('home.side')}>
          {free.filter((c) => c.size === 'half').map(view)}
        </aside>
      </div>
    </>
  );
}
