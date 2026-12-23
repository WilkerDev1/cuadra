// ajustes/atajos: los atajos que de verdad hay en este espacio, con búsqueda, y el interruptor de los de una tecla.
import { useState } from 'react';
import { SettingGroup, SettingRow, SettingsPage, ShortcutList, useSettingsSpace } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Input } from '../../../ui';
import '../settings.css';

export function Component() {
  const t = useT('settings');
  const wsId = useSettingsSpace()?.id;
  const [query, setQuery] = useState('');
  return (
    <SettingsPage section="shortcuts">
      <SettingGroup>
        <SettingRow id="shortcuts.singleKey" />
      </SettingGroup>
      <div className="set-shortcuts">
        <Input type="search" placeholder={t('shortcuts.search')} aria-label={t('shortcuts.search')} value={query} autoComplete="off" onChange={(e) => setQuery(e.target.value)} />
        <ShortcutList wsId={wsId} query={query} />
      </div>
    </SettingsPage>
  );
}
