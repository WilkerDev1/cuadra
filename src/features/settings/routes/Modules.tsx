// ajustes/modulos, «Qué lleva»: arriba, para qué se usa el espacio (las preguntas del principio) y debajo una fila por módulo. Quitar uno esconde lo suyo y no
// borra nada; por eso no pregunta y se deshace desde el aviso.
import { useState } from 'react';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModules } from '../../../app/registry/hooks';
import { MODULE_GROUPS, type ModuleId } from '../../../app/registry/modules';
import { SettingGroup, SettingsPage } from '../../../app/settings';
import { useT } from '../../../i18n';
import { ModuleRow } from '../components/ModuleRow';
import { PurposeRow } from '../components/PurposeRow';
import '../settings.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const modules = useModules();
  const { data: stored } = useCuadraQuery(queryDefs.moduleUsage(ws));
  const [open, setOpen] = useState<ModuleId | null>(null);
  return (
    <SettingsPage section="modules">
      <PurposeRow />
      {MODULE_GROUPS.map((group) => ({ group, items: modules.filter((m) => m.group === group) }))
        .filter((g) => g.items.length > 0)
        .map(({ group, items }) => (
          <SettingGroup key={group} title={t(`common.module.group.${group}`)}>
            {items.map((m) => (
              <ModuleRow key={m.id} module={m} stored={stored} wsId={ws} open={open === m.id} onOpen={(next) => setOpen(next ? m.id : null)} />
            ))}
          </SettingGroup>
        ))}
    </SettingsPage>
  );
}
