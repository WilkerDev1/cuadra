import { SettingsPage } from '../../../app/settings';
import { TemplateImport } from '../components/TemplateImport';
import '../backup.css';

/** `/plantillas`: crear un espacio con el archivo de una plantilla. Guardarla es de cada espacio (`ajustes/plantilla`). */
export function Component() {
  return (
    <SettingsPage section="template-import">
      <TemplateImport />
    </SettingsPage>
  );
}
