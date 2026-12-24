// ajustes/apariencia: cómo se ve y se siente la app en este aparato. Todo cambia al tocarlo, delante de la persona.
import { SettingGroup, SettingRow, SettingsPage } from '../../../app/settings';
import { useT } from '../../../i18n';

export function Component() {
  return (
    <SettingsPage section="appearance">
      <AppearancePanel />
    </SettingsPage>
  );
}

export function AppearancePanel() {
  const t = useT('settings');
  return (
    <>
      <SettingGroup title={t('appearance.color')}>
        <SettingRow id="appearance.theme" />
        <SettingRow id="appearance.accent" />
        <SettingRow id="appearance.phoneBar" />
      </SettingGroup>
      <SettingGroup title={t('appearance.reading')}>
        <SettingRow id="appearance.text" />
        <SettingRow id="appearance.density" />
      </SettingGroup>
      <SettingGroup title={t('appearance.feel')}>
        <SettingRow id="appearance.motion" />
        <SettingRow id="appearance.haptics" />
      </SettingGroup>
    </>
  );
}
