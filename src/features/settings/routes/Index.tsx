// /e/:wsId/ajustes: la lista. En ancho se abre por el espacio, que es lo primero de la lista.
import { SettingsHome } from '../../../app/settings';
import { WorkspacePanel } from './Workspace';

export function Component() {
  return (
    <SettingsHome first="space">
      <WorkspacePanel />
    </SettingsHome>
  );
}
