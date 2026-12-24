import { ChevronDown, Search } from 'lucide-react';
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useT } from '../../i18n';
import { IconButton, LinkTile, LinkTiles, setNavDirection, Sheet } from '../../ui';
import { hrefOf } from '../registry/links';
import { useGo } from '../registry/navigation';
import type { Destination } from '../registry/select';
import type { DestinationId, NavEntry } from '../registry/types';
import type { PhoneBar } from '../state/prefs';
import { useUiStore } from '../state/uiStore';
import { tabHref } from './navigation';
import { PeekButton } from './PeekButton';
import { siblingNames } from './phone';
import { SectionTabs } from './SectionTabs';
import { SpaceDoor } from './SpaceDoor';

/** Dónde se está, con las pantallas hermanas. Solo en las pantallas de un destino: las de dentro llevan su título. */
export interface PhoneSpot {
  destination: Destination;
  /** Vacío si el destino es de una sola pantalla. */
  tabs: readonly NavEntry[];
  current: NavEntry;
}

export interface PhoneTopProps {
  wsId?: string;
  layout: PhoneBar;
  active: DestinationId | null;
  spot?: PhoneSpot | null;
  /** Los huecos de la pantalla: sus iconos (vista en tabla y ⋯) y lo que se crea en ella. */
  actions?: (slot: HTMLElement | null) => void;
  own?: (slot: HTMLElement | null) => void;
  /** El nombre de la pantalla, si ella lo trae como menú. */
  heading?: (slot: HTMLElement | null) => void;
}

/**
 * Cabecera del teléfono, igual en las dos disposiciones. Arriba, el espacio y los iconos, siempre en el mismo orden:
 * tabla, ⋯ y buscar. Debajo, el título de la pantalla y, al final de esa misma fila, lo que se crea en ella: no hace
 * falta ninguna fila más y no cambia de sitio de una pantalla a otra. Con «Al centro» el título son las pestañas; con
 * «Pastilla», el nombre en grande, que abre las hermanas.
 */
export function PhoneTop({ wsId, layout, active, spot = null, actions, own, heading }: PhoneTopProps) {
  const t = useT();
  const openOverlay = useUiStore((s) => s.openOverlay);
  return (
    <header className="topbar">
      <div className="topbar__book">
        <SpaceDoor wsId={wsId} active={active} />
        {actions === undefined ? null : <div ref={actions} className="topbar__actions" />}
        <PeekButton variant="bar" />
        <IconButton data-search="" label={t('common.nav.search')} icon={Search} onClick={() => openOverlay('palette')} />
      </div>
      {spot === null || wsId === undefined ? null : (
        <div className="topbar__here">
          {spot.tabs.length === 0 ? (
            <div ref={heading} className="topbar__title">
              <span aria-hidden>{t(spot.current.labelKey)}</span>
            </div>
          ) : layout === 'pill' ? (
            <Siblings {...spot} wsId={wsId} />
          ) : (
            <SectionTabs destination={spot.destination} sections={spot.tabs} current={spot.current} wsId={wsId} fit />
          )}
          <div ref={own} className="topbar__own" />
        </div>
      )}
    </header>
  );
}

/** El título en grande y, debajo, los nombres de sus hermanas: se ve que hay más y cuáles. */
function Siblings({ destination, tabs, current, wsId }: PhoneSpot & { wsId: string }) {
  const t = useT();
  const go = useGo();
  const [search] = useSearchParams();
  const [open, setOpen] = useState(false);
  const others = tabs.filter((s) => s !== current).map((s) => t(s.tabKey ?? s.labelKey));
  const at = tabs.indexOf(current);
  return (
    <>
      <button type="button" className="topbar__title topbar__title--door ui-state" aria-haspopup="dialog" aria-label={t('common.nav.siblings', { name: t(current.labelKey), others: others.join(', ') })} onClick={() => setOpen(true)}>
        <span className="topbar__name">{t(current.labelKey)}</span>
        <ChevronDown aria-hidden />
        <span className="topbar__others">{siblingNames(others, (n) => t('common.nav.others', { n }))}</span>
      </button>
      <Sheet open={open} onClose={() => setOpen(false)} title={t(destination.labelKey)} variant="bottom" height="auto">
        <LinkTiles label={t('common.nav.sections', { name: t(destination.labelKey) })}>
          {tabs.map((s, i) => {
            const to = tabHref(destination, s, wsId, search);
            return (
              <LinkTile
                key={s.id}
                icon={s.icon}
                label={t(s.labelKey)}
                current={s === current}
                href={hrefOf(to)}
                onOpen={() => {
                  setOpen(false);
                  if (s === current) return;
                  setNavDirection(i < at ? 'back' : 'forward', 'x');
                  go(to);
                }}
              />
            );
          })}
        </LinkTiles>
      </Sheet>
    </>
  );
}
