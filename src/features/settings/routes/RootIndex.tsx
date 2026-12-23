// /ajustes: la misma lista sin un espacio abierto. Con uno, sus grupos salen igual.
import { SettingsHome } from '../../../app/settings';
import { AppearancePanel } from './Appearance';

export function Component() {
  return (
    <SettingsHome first="appearance">
      <AppearancePanel />
    </SettingsHome>
  );
}
