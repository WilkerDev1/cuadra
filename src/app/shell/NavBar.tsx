import { Ellipsis } from 'lucide-react';
import { Link } from 'react-router';
import { useT } from '../../i18n';
import { setNavDirection } from '../../ui';
import { useDestinations } from '../registry/hooks';
import { resolveTo } from '../registry/links';
import { splitBottomBar } from '../registry/select';
import type { DestinationId } from '../registry/types';
import { NavItem } from './NavItem';

/** Barra inferior (menos de 600 px): hasta cinco sitios; lo que no cabe está en «Más». */
export function NavBar({ wsId, active }: { wsId: string; active: DestinationId | 'more' | null }) {
  const t = useT();
  const { tabs, overflow } = splitBottomBar(useDestinations());
  const inMore = active === 'more' || overflow.some((d) => d.id === active);
  const at = tabs.findIndex((d) => d.id === active);
  return (
    <nav className="navbar" aria-label={t('common.nav.primary')}>
      <ul>
        {tabs.map((d, i) => (
          <NavItem key={d.id} destination={d} wsId={wsId} active={d.id === active} backwards={at === -1 ? inMore : i < at} axis="x" />
        ))}
        {overflow.length === 0 ? null : (
          <li>
            <Link className="navitem" to={resolveTo('workspace', 'mas', wsId)} aria-current={inMore ? (active === 'more' ? 'page' : 'true') : undefined} viewTransition onClick={() => setNavDirection('forward', 'x')}>
              <span className="navitem__pill">
                <Ellipsis aria-hidden />
              </span>
              <span className="navitem__label">{t('common.nav.more')}</span>
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
