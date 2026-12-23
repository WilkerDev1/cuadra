import { Link } from 'react-router';
import { useT } from '../../i18n';
import { setNavDirection } from '../../ui';
import { resolveTo } from '../registry/links';
import type { Destination } from '../registry/select';

/** Un destino del riel o de la barra inferior: icono en su pastilla y nombre, siempre a la vista. */
export function NavItem({ destination, wsId, active, backwards, axis }: { destination: Destination; wsId: string | undefined; active: boolean; backwards: boolean; axis: 'x' | 'y' }) {
  const t = useT();
  const { icon: Icon, labelKey, landing } = destination;
  return (
    <li data-destination={destination.id}>
      <Link
        className="navitem"
        to={resolveTo('workspace', landing.to, wsId)}
        aria-current={active ? 'page' : undefined}
        viewTransition
        onClick={() => setNavDirection(backwards ? 'back' : 'forward', axis)}
      >
        <span className="navitem__pill">
          <Icon aria-hidden />
        </span>
        <span className="navitem__label">{t(labelKey)}</span>
      </Link>
    </li>
  );
}
