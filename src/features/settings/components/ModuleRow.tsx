// Un módulo: se enciende en su fila y, al tocar el nombre, enseña dónde se nota y cuánto hay guardado.
import type { Id, StoredModule } from '../../../core';
import { useSetModule, useSettingsSections } from '../../../app/registry/hooks';
import type { ModuleDef, ModuleId } from '../../../app/registry/modules';
import { DESTINATIONS } from '../../../app/registry/destinations';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { FoldRow, sectionPath, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import { List, ListItem, Switch } from '../../../ui';
import { ModulePlaces } from './ModulePlaces';

export interface ModuleRowProps {
  module: ModuleDef & { id: ModuleId; on: boolean };
  /** Lo guardado; `undefined` mientras se cuenta. */
  stored: Partial<Record<StoredModule, number>> | undefined;
  wsId: Id;
  open: boolean;
  onOpen: (open: boolean) => void;
}

export function ModuleRow({ module, stored, wsId, open, onOpen }: ModuleRowProps) {
  const t = useT();
  const set = useSetModule();
  const { id, on, icon: Icon, labelKey } = module;
  const name = t(labelKey);
  const n = stored?.[id as StoredModule] ?? 0;
  const kept = n === 0 ? null : t(`settings.mod.stored.${id}`, { n });
  return (
    <FoldRow
      lead={<Icon aria-hidden="true" className="ajfold__icon" />}
      title={name}
      hint={!on && kept !== null ? t('settings.mod.kept', { what: kept }) : t(`${labelKey}.adds`)}
      on={on}
      open={open}
      onOpen={onOpen}
      control={<Switch layout="inline" label={<span className="visually-hidden">{name}</span>} checked={on} onChange={(next) => void set(id, next)} />}
    >
      {on && kept !== null ? <p className="ajfold__fact">{kept}</p> : null}
      <ModulePlaces id={id} wsId={wsId} />
      <Asks module={module} wsId={wsId} />
    </FoldRow>
  );
}

/** Lo que trae consigo y lo que pide para servir. */
function Asks({ module, wsId }: { module: ModuleRowProps['module']; wsId: Id }) {
  const t = useT();
  const go = useGo();
  const [own] = useSpaceSetting(wsId, 'nav.bar');
  const sections = useSettingsSections('workspace');
  const brings = own !== undefined && own.length === 0 ? DESTINATIONS.find((d) => d.id === module.brings) : undefined;
  const asks = module.on ? sections.find((s) => s.id === module.asks) : undefined;
  return (
    <>
      {brings === undefined ? null : <p className="ajfold__fact">{t('settings.mod.brings', { name: t(brings.labelKey) })}</p>}
      {asks === undefined ? null : (
        <List>
          <ListItem icon={asks.icon} title={t(asks.labelKey)} chevron href={hrefOf(sectionPath(asks, wsId))} onOpen={() => go(sectionPath(asks, wsId))} />
        </List>
      )}
    </>
  );
}
