// ajustes/formatos: cómo se escriben los montos y las fechas en este aparato. Cada opción es su propia muestra y debajo
// se ve en los últimos movimientos.
import { SettingGroup, SettingRow, SettingsPage } from '../../../app/settings';
import { FormatSample } from '../components/FormatSample';

export function Component() {
  return (
    <SettingsPage section="formats">
      <SettingGroup>
        <SettingRow id="formats.amount" />
        <SettingRow id="formats.date" />
      </SettingGroup>
      <FormatSample />
    </SettingsPage>
  );
}
