// ajustes/formatos: cómo se escriben los montos y las fechas en este aparato. Cada opción es su propia muestra.
import { SettingGroup, SettingRow, SettingsPage } from '../../../app/settings';

export function Component() {
  return (
    <SettingsPage section="formats">
      <SettingGroup>
        <SettingRow id="formats.amount" />
        <SettingRow id="formats.date" />
      </SettingGroup>
    </SettingsPage>
  );
}
