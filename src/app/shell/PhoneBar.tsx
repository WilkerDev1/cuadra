import { useMemo } from 'react';
import { useT } from '../../i18n';
import { attentionBadges } from '../data/attention';
import { useAttention, useSpaceProfileKnown } from '../data/hooks';
import { useBottomBar, useQuickActions } from '../registry/hooks';
import type { DestinationId } from '../registry/types';
import type { PhoneBar as Layout } from '../state/prefs';
import { Anotar } from './Anotar';
import { NavItem } from './NavItem';
import { barPlaces } from './phone';

export interface PhoneBarProps {
  wsId: string;
  layout: Layout;
  active: DestinationId | null;
}

/**
 * Abajo (menos de 600 px): cuatro sitios, los que eligió el espacio, y «Anotar». «Al centro» lo pone entre ellos;
 * «Pastilla», al lado, y al bajar deja el nombre de donde se está. Donde se está, siempre encendido.
 */
export function PhoneBar({ wsId, layout, active }: PhoneBarProps) {
  const t = useT();
  const { tabs, rest } = useBottomBar(wsId);
  const { data: badges } = useAttention(attentionBadges, wsId);
  // En un espacio archivado no se escribe: los cuatro sitios se reparten la barra.
  const writes = useQuickActions(wsId).length > 0;
  // Sin su perfil, los sitios esperan con la barra en su sitio.
  const known = useSpaceProfileKnown(wsId);
  const places = useMemo(() => (known ? barPlaces(tabs, rest, active) : []), [known, tabs, rest, active]);
  const at = places.findIndex((d) => d.id === active);
  const items = places.map((d, i) => <NavItem key={d.id} destination={d} wsId={wsId} active={i === at} backwards={i < at} axis="x" waiting={badges?.[d.id]} />);
  const half = Math.ceil(items.length / 2);
  const here = places[at];

  if (layout === 'center')
    return (
      <nav className="navbar" aria-label={t('common.nav.primary')}>
        <ul>
          {items.slice(0, half)}
          {writes ? (
            <li className="navbar__mid">
              <Anotar variant="bar" wsId={wsId} />
            </li>
          ) : null}
          {items.slice(half)}
        </ul>
      </nav>
    );
  return (
    <div className="dock">
      <nav className="navbar" aria-label={t('common.nav.primary')}>
        <ul>{items}</ul>
      </nav>
      {here === undefined ? null : (
        <button
          type="button"
          className="dock__here ui-state"
          onClick={(e) => {
            const nav = e.currentTarget.previousElementSibling;
            window.scrollTo({ top: 0 });
            // El botón se va al llegar arriba: el foco pasa al mismo sitio, en la pastilla.
            nav?.querySelector<HTMLElement>('[aria-current]')?.focus({ preventScroll: true });
          }}
        >
          <here.icon aria-hidden />
          <span>{t(here.labelKey)}</span>
        </button>
      )}
      {writes ? <Anotar variant="bar" wsId={wsId} /> : null}
    </div>
  );
}
