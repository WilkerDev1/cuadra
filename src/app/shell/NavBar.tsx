import { Ellipsis } from 'lucide-react';
import { Link } from 'react-router';
import { useT } from '../../i18n';
import { setNavDirection } from '../../ui';
import { attentionBadges } from '../data/attention';
import { useAttention } from '../data/hooks';
import { useBottomBar } from '../registry/hooks';
import { resolveTo } from '../registry/links';
import type { DestinationId } from '../registry/types';
import { NavBadge, NavItem } from './NavItem';

/** Barra inferior (menos de 600 px): hasta cinco sitios, los de la plantilla del espacio; lo que no cabe está en «Más». */
export function NavBar({ wsId, active }: { wsId: string; active: DestinationId | 'more' | null }) {
  const t = useT();
  const { tabs, overflow } = useBottomBar(wsId);
  const inMore = active === 'more' || overflow.some((d) => d.id === active);
  const { data: badges } = useAttention(attentionBadges, wsId);
  const at = tabs.findIndex((d) => d.id === active);
  return (
    <nav className="navbar" aria-label={t('common.nav.primary')}>
      <ul>
        {tabs.map((d, i) => (
          <NavItem key={d.id} destination={d} wsId={wsId} active={d.id === active} backwards={at === -1 ? inMore : i < at} axis="x" waiting={badges?.[d.id]} />
        ))}
        {overflow.length === 0 ? null : (
          <li>
            <Link className="navitem" to={resolveTo('workspace', 'mas', wsId)} aria-current={inMore ? (active === 'more' ? 'page' : 'true') : undefined} viewTransition onClick={() => setNavDirection('forward', 'x')}>
              <span className="navitem__pill">
                <Ellipsis aria-hidden />
              </span>
              <span className="navitem__label">{t('common.nav.more')}</span>
              <NavBadge n={overflow.reduce((n, d) => n + (badges?.[d.id] ?? 0), 0)} />
            </Link>
          </li>
        )}
      </ul>
    </nav>
  );
}
