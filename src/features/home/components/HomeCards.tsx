// Las tarjetas que cada feature aporta a Inicio (`homeCards` del registro), en el orden del espacio.
import { useWorkspaceId } from '../../../app/data/hooks';
import { HomeCardView } from '../../../app/registry/homeCard';
import { useHomeCards } from '../../../app/registry/hooks';
import type { HomeCardDef, HomeLayout } from '../../../app/registry/types';
import type { DashboardData } from '../../../core';
import { useT } from '../../../i18n';
import { FirstMovements, OpeningSlab } from './Opening';

/** Con el libro empezando, lo que estas cuentan ya está en la pizarra y en la hoja, o necesita más de tres movimientos. */
const GROWN = new Set(['balance', 'month', 'flow', 'breakdown', 'accounts', 'movements']);

/**
 * El principio: la pizarra con sus cuentas y lo que falta por poner. En blanco, además, solo Pendientes: un fijo puede vencer
 * antes del primer movimiento. Con los primeros, también lo que las demás features ya tengan que decir.
 */
export function StartCards({ d, layout }: { d: DashboardData; layout: HomeLayout }) {
  const workspaceId = useWorkspaceId();
  const cards = useHomeCards();
  const stage = d.isEmpty ? 'blank' : 'young';
  const view = (card: HomeCardDef) => <HomeCardView key={card.id} card={card} workspaceId={workspaceId} layout={layout} stage={stage} />;
  const rest = cards.filter((c) => c.passing !== true && !GROWN.has(c.id) && (layout === 'wide' || c.wide !== true) && (!d.isEmpty || c.id === 'attention'));
  return (
    <>
      <OpeningSlab d={d} layout={layout} />
      <div className="home-few">
        {rest.filter((c) => c.id === 'attention').map(view)}
        {!d.isEmpty && cards.some((c) => c.id === 'movements') ? <FirstMovements d={d} /> : null}
        {cards.filter((c) => c.passing === true).map(view)}
        {rest.filter((c) => c.id !== 'attention').map(view)}
      </div>
    </>
  );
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
