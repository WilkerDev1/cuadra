import { Search } from 'lucide-react';
import { useT } from '../../i18n';
import { IconButton } from '../../ui';
import { useUiStore } from '../state/uiStore';
import { PeekButton } from './PeekButton';
import { WorkspaceSwitcher } from './WorkspaceSwitcher';

/** Encabezado del móvil: el espacio abierto (toca para cambiar) y buscar. */
export function TopBar({ wsId }: { wsId?: string }) {
  const t = useT();
  const open = useUiStore((s) => s.openOverlay);
  return (
    <header className="topbar">
      <WorkspaceSwitcher presentation="sheet" {...(wsId === undefined ? {} : { wsId })} />
      <PeekButton variant="bar" />
      <IconButton label={t('common.nav.search')} icon={Search} onClick={() => open('palette')} />
    </header>
  );
}
