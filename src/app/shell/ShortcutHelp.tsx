import { useParams } from 'react-router';
import { useT } from '../../i18n';
import { Sheet } from '../../ui';
import { ShortcutList } from '../settings/ShortcutList';
import { useListKeysStore } from '../state/listKeys';
import { useUiStore } from '../state/uiStore';
import { SingleKeySwitch } from './SingleKeySwitch';

/** Hoja de atajos de teclado («?»). Las filas salen del registro, así que siempre dicen lo que de verdad hay. */
export function ShortcutHelp() {
  const t = useT();
  const { wsId } = useParams();
  const open = useUiStore((s) => s.overlay === 'help');
  const close = useUiStore((s) => s.closeOverlay);
  const list = useListKeysStore((s) => s.shown);
  return (
    <Sheet open={open} onClose={() => close('help')} title={t('common.shortcuts.title')} variant="auto" height="tall">
      <SingleKeySwitch className="shortcut-list__toggle" />
      <ShortcutList wsId={wsId} list={list} />
      <p className="shortcut-list__note">{t('common.shortcuts.note')}</p>
    </Sheet>
  );
}
