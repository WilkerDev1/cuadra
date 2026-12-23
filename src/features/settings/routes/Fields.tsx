// ajustes/campos: los campos del espacio, para entrar en cada uno. Cuáles salen y en qué orden se decide en Al anotar.
import { Plus, SquarePen } from 'lucide-react';
import { useState } from 'react';
import type { Field } from '../../../core';
import { useFields, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { SettingGroup, SettingsPage } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Button, EmptyState, FIELD_TYPE_ICON, List, ListItem, setNavDirection } from '../../../ui';
import { Load } from '../components/Load';
import { NewFieldDialog } from '../components/NewFieldDialog';
import { splitActive } from '../lib/fieldRules';
import '../settings.css';

export function Component() {
  const t = useT('settings');
  const query = useFields({ includeInactive: true });
  const [creating, setCreating] = useState(false);
  const create = { label: t('fields.new'), onSelect: () => setCreating(true) };
  const none = query.data?.length === 0;
  return (
    <SettingsPage section="fields" {...(none ? {} : { create })}>
      <Load query={query}>
        {(fields) => (
          <>
            {none ? (
              <EmptyState
                message={t('fields.empty')}
                action={
                  <Button variant="filled" icon={Plus} onClick={create.onSelect}>
                    {create.label}
                  </Button>
                }
              />
            ) : (
              <FieldList fields={fields} />
            )}
            <NewFieldDialog open={creating} onClose={() => setCreating(false)} fields={fields} />
          </>
        )}
      </Load>
    </SettingsPage>
  );
}

function FieldList({ fields }: { fields: Field[] }) {
  const t = useT('settings');
  const { active, inactive } = splitActive(fields);
  return (
    <>
      {active.length === 0 ? null : (
        <List label={t('sec.fields')}>
          {active.map((f) => (
            <FieldRow key={f.id} field={f} />
          ))}
        </List>
      )}
      {inactive.length === 0 ? null : (
        <SettingGroup title={t('fields.inactive')}>
          {inactive.map((f) => (
            <FieldRow key={f.id} field={f} />
          ))}
        </SettingGroup>
      )}
      <List>
        <Row to="anotar" icon={SquarePen} title={t('sec.capture')} meta={t('fields.order')} />
      </List>
    </>
  );
}

function FieldRow({ field }: { field: Field }) {
  const t = useT('settings');
  const meta = [field.type === 'list' ? t('fields.optionsN', { n: field.options.filter((o) => o.active).length }) : t(`type.${field.type}`)];
  if (field.appliesTo !== 'both') meta.push(t(`applies.${field.appliesTo}`));
  return <Row to={`campos/${field.id}`} icon={FIELD_TYPE_ICON[field.type]} title={field.label} meta={meta.join(' · ')} />;
}

function Row({ to, ...row }: { to: string; icon: typeof Plus; title: string; meta: string }) {
  const go = useGo();
  const path = `/e/${useWorkspaceId()}/ajustes/${to}`;
  return (
    <ListItem
      {...row}
      chevron
      href={hrefOf(path)}
      onOpen={() => {
        setNavDirection('forward', 'x');
        go(path);
      }}
    />
  );
}
