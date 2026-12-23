// Un módulo: se enciende en su fila y, al tocar el nombre, enseña dónde se nota y cuánto hay guardado.
import { ChevronDown } from 'lucide-react';
import { useId } from 'react';
import type { Id, StoredModule } from '../../../core';
import { useSetModule, useSettingsSections } from '../../../app/registry/hooks';
import type { ModuleDef, ModuleId } from '../../../app/registry/modules';
import { DESTINATIONS } from '../../../app/registry/destinations';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { sectionPath, useSpaceSetting } from '../../../app/settings';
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
  const body = useId();
  const { id, on, icon: Icon, labelKey } = module;
  const name = t(labelKey);
  const n = stored?.[id as StoredModule] ?? 0;
  const kept = n === 0 ? null : t(`settings.mod.stored.${id}`, { n });
  return (
    <div role="listitem" className="set-mod" data-on={on || undefined} data-open={open || undefined}>
      <div className="set-mod__head">
        <button type="button" className="set-mod__main" aria-expanded={open} aria-controls={body} onClick={() => onOpen(!open)}>
          <Icon aria-hidden="true" className="set-mod__icon" />
          <span className="ajrow__text">
            <span className="ajrow__title">{name}</span>
            <span className="ajrow__hint">{!on && kept !== null ? t('settings.mod.kept', { what: kept }) : t(`${labelKey}.adds`)}</span>
          </span>
          <ChevronDown aria-hidden="true" className="set-mod__go" />
        </button>
        <Switch layout="inline" label={<span className="visually-hidden">{name}</span>} checked={on} onChange={(next) => void set(id, next)} />
      </div>
      <div id={body} className="set-mod__body" inert={!open}>
        <div className="set-mod__in">
          {/* Solo se monta abierto: las miniaturas consultan datos. */}
          {open ? (
            <div className="set-mod__detail">
              {on && kept !== null ? <p className="set-mod__fact">{kept}</p> : null}
              <ModulePlaces id={id} wsId={wsId} />
              <Asks module={module} wsId={wsId} />
            </div>
          ) : null}
        </div>
      </div>
    </div>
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
      {brings === undefined ? null : <p className="set-mod__fact">{t('settings.mod.brings', { name: t(brings.labelKey) })}</p>}
      {asks === undefined ? null : (
        <List>
          <ListItem icon={asks.icon} title={t(asks.labelKey)} chevron href={hrefOf(sectionPath(asks, wsId))} onOpen={() => go(sectionPath(asks, wsId))} />
        </List>
      )}
    </>
  );
}
