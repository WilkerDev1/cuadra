import { Lock, PanelLeftClose, PanelLeftOpen, Search } from 'lucide-react';
import { useT } from '../../i18n';
import { IconButton, setNavDirection, withTransition, Wordmark } from '../../ui';
import { attentionBadges } from '../data/attention';
import { useAuth } from '../data/auth';
import { useAttention } from '../data/hooks';
import { useDestinations } from '../registry/hooks';
import type { DestinationId } from '../registry/types';
import { useUiStore } from '../state/uiStore';
import { Anotar } from './Anotar';
import { NavItem } from './NavItem';
import { PeekButton } from './PeekButton';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

/**
 * Riel (desde 600 px): espacio, Anotar, Buscar, los ocho destinos (Ajustes, al pie) y bloquear. Plegado lleva el nombre bajo el icono;
 * abierto (desde 1024 px, se recuerda), al lado. Cabe entero en 720 px de alto.
 */
export function Rail({ wsId, active, open }: { wsId: string; active: DestinationId | null; open: boolean }) {
  const t = useT();
  const auth = useAuth();
  const destinations = useDestinations(wsId);
  const openOverlay = useUiStore((s) => s.openOverlay);
  const setRailOpen = useUiStore((s) => s.setRailOpen);
  const { data: badges } = useAttention(attentionBadges, wsId);
  const at = destinations.findIndex((d) => d.id === active);
  const toggle = () => {
    setNavDirection('none');
    void withTransition(() => setRailOpen(!open));
  };
  return (
    <header className="rail">
      <div className="rail__brand">
        <IconButton
          className="rail__toggle"
          icon={open ? PanelLeftClose : PanelLeftOpen}
          label={t(open ? 'common.nav.collapse' : 'common.nav.expand')}
          aria-expanded={open}
          onClick={toggle}
        />
        {open ? <Wordmark /> : null}
      </div>
      <WorkspaceSwitcher presentation="popover" wsId={wsId} />
      <Anotar variant="rail" extended={open} wsId={wsId} />
      <button type="button" className="navitem rail__search" data-search="" aria-keyshortcuts="Control+K" onClick={() => openOverlay('palette')}>
        <span className="navitem__pill">
          <Search aria-hidden />
        </span>
        <span className="navitem__label">{t('common.nav.search')}</span>
        <kbd aria-hidden>Ctrl K</kbd>
      </button>
      <nav className="rail__nav" aria-label={t('common.nav.primary')}>
        <ul>
          {destinations.map((d, i) => (
            <NavItem key={d.id} destination={d} wsId={wsId} active={d.id === active} backwards={i < at} axis="y" waiting={badges?.[d.id]} />
          ))}
        </ul>
      </nav>
      <div className="rail__foot">
        <PeekButton variant="rail" />
        {auth.enabled ? (
          <button type="button" className="navitem" onClick={() => void auth.lock()}>
            <span className="navitem__pill">
              <Lock aria-hidden />
            </span>
            <span className="navitem__label">{t('common.lock.action')}</span>
          </button>
        ) : null}
      </div>
    </header>
  );
}
