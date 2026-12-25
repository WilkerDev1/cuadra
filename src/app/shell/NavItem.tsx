import { Link } from 'react-router';
import { useT } from '../../i18n';
import { setNavDirection } from '../../ui';
import { resolveTo } from '../registry/links';
import type { Destination } from '../registry/select';

/** Cuántas cosas esperan ahí. Se lee después del nombre: «Cuentas, 2 cosas por atender». */
export function NavBadge({ n }: { n: number }) {
  const t = useT();
  if (n === 0) return null;
  return (
    <>
      <span className="navitem__badge num" aria-hidden>
        {n > 99 ? '99+' : n}
      </span>
      <span className="visually-hidden">, {t('attention.badge', { n })}</span>
    </>
  );
}

/** Un destino del riel o de la barra inferior: icono en su pastilla y nombre, siempre a la vista. */
export function NavItem({ destination, wsId, active, backwards, axis, waiting = 0 }: { destination: Destination; wsId: string | undefined; active: boolean; backwards: boolean; axis: 'x' | 'y'; waiting?: number | undefined }) {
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
        <NavBadge n={waiting} />
      </Link>
    </li>
  );
}
