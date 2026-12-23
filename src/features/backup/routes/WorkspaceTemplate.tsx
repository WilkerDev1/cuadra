import { PackagePlus } from 'lucide-react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useGo } from '../../../app/registry/navigation';
import { SettingsPage } from '../../../app/settings';
import { useT } from '../../../i18n';
import { List, ListItem } from '../../../ui';
import { TemplateExport } from '../components/TemplateExport';
import '../backup.css';

/** `/e/:wsId/ajustes/plantilla`: guardar este espacio como plantilla y, al revés, crear uno con el archivo de otra. */
export function Component() {
  const t = useT();
  const go = useGo();
  const wsId = useWorkspaceId();
  return (
    <SettingsPage section="template">
      <TemplateExport workspaceId={wsId} title={t('backup.tpl.nav')} />
      <List>
        <ListItem icon={PackagePlus} title={t('backup.tpl.importTitle')} chevron href="#/plantillas" onOpen={() => go('/plantillas')} />
      </List>
    </SettingsPage>
  );
}
