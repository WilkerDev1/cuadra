import { Search } from 'lucide-react';
import { useT } from '../../i18n';
import { IconButton } from '../../ui';
import { useUiStore } from '../state/uiStore';
import { PeekButton } from './PeekButton';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

/** Encabezado del móvil: el espacio abierto (toca para cambiar), los botones de la pantalla y buscar. */
export function TopBar({ wsId, actions }: { wsId?: string; actions?: (slot: HTMLElement | null) => void }) {
  const t = useT();
  const open = useUiStore((s) => s.openOverlay);
  return (
    <header className="topbar">
      <WorkspaceSwitcher presentation="sheet" {...(wsId === undefined ? {} : { wsId })} />
      {actions === undefined ? null : <div ref={actions} className="topbar__actions" />}
      <PeekButton variant="bar" />
      <IconButton data-search="" label={t('common.nav.search')} icon={Search} onClick={() => open('palette')} />
    </header>
  );
}
