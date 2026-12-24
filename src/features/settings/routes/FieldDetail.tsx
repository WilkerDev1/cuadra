// ajustes/campos/:fieldId: un campo. Primero sus opciones, que es a lo que se viene; después, cómo se llama y dónde sale.
import { SquarePen, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { useParams } from 'react-router';
import type { Field, FieldRole } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useFields, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useAsked } from '../../../app/data/useAsked';
import { useReversible } from '../../../app/data/useReversible';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { AutoText, ChoiceRow, ControlRow, SettingGroup, SettingsPage, SwitchRow, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import { Dialog, EmptyState, ListItem, Select } from '../../../ui';
import { Load } from '../components/Load';
import { OptionsEditor } from '../components/OptionsEditor';
import { settingsDefs } from '../data';
import { APPLIES_OPTIONS, canDeleteField, findDuplicateLabel, rolesFor, valuesBefore } from '../lib/fieldRules';
import '../settings.css';

export function Component() {
  const t = useT('settings');
  const { fieldId = '' } = useParams();
  const query = useFields({ includeInactive: true });
  const back = { to: `/e/${useWorkspaceId()}/ajustes/campos`, label: t('sec.fields') };
  const field = query.data?.find((f) => f.id === fieldId);
  if (field !== undefined && query.data !== undefined) return <FieldEditor key={field.id} field={field} fields={query.data} back={back} />;
  return (
    <SettingsPage section="fields" back={back}>
      <Load query={query}>{() => <EmptyState message={t('field.notFound')} />}</Load>
    </SettingsPage>
  );
}

type Patch = Partial<Pick<Field, 'label' | 'appliesTo' | 'showInList' | 'role'>>;

function FieldEditor({ field, fields, back }: { field: Field; fields: Field[]; back: { to: string; label: string } }) {
  const t = useT('settings');
  const go = useGo();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const [deleting, setDeleting] = useState(false);
  const [required] = useSpaceSetting(field.workspaceId, 'capture.required');
  const usage = useCuadraQuery(settingsDefs.fieldUsage(field.workspaceId, field.id)).data;
  const roles = rolesFor(field, fields);
  const capture = `/e/${field.workspaceId}/ajustes/anotar`;

  const save = (patch: Patch, toast?: Parameters<typeof reversible>[1]) =>
    reversible(async () => {
      const before = valuesBefore<Patch>(field, patch);
      await cuadra.fields.update(field.id, patch);
      return () => cuadra.fields.update(field.id, before);
    }, toast);
  const { refetch } = useFields({ includeInactive: true });
  const listed = useAsked((_: 'showInList', showInList: boolean) => save({ showInList }), refetch);
  const remove = async () => {
    setDeleting(false);
    // Se preguntó antes: borrar lo que nunca se usó no ofrece deshacer.
    const ok = await reversible(async () => {
      await cuadra.fields.delete(field.id);
      return () => Promise.resolve();
    });
    if (ok) go(back.to, { replace: true });
  };

  return (
    <SettingsPage section="fields" title={field.label} back={back} meta={[t(`type.${field.type}`), ...(usage === undefined ? [] : [usage.total === 0 && usage.elsewhere === true ? t('options.usedElsewhere') : t('field.usage', { n: usage.total })])].join(' · ')}>
      {field.type === 'list' ? <OptionsEditor field={field} /> : null}

      <SettingGroup title={t('field.rules')}>
        <div role="listitem" className="ajrow set-textrow">
          <AutoText
            label={t('field.name')}
            value={field.label}
            check={(v) => (v === '' ? t('new.nameRequired') : field.active && findDuplicateLabel(v, fields, field.id) ? t('new.duplicate') : null)}
            onSave={(label) => save({ label }, { key: 'settings.field.renamed', params: { label } })}
          />
        </div>
        <ListItem
          icon={SquarePen}
          title={t('sec.capture')}
          trailing={t(!field.active ? 'field.capture.off' : required?.includes(field.id) === true ? 'field.capture.required' : 'field.capture.on')}
          chevron
          href={hrefOf(capture)}
          onOpen={() => go(capture)}
        />
        <ChoiceRow
          title={t('field.applies')}
          options={APPLIES_OPTIONS.map((a) => ({ value: a, label: t(`appliesShort.${a}`) }))}
          value={field.appliesTo}
          onChange={(appliesTo) => void save({ appliesTo })}
        />
        <SwitchRow title={t('field.showInList')} checked={listed.shown('showInList', field.showInList)} onChange={(on) => void listed.ask('showInList', on)} />
        {roles.length === 0 ? null : (
          <ControlRow title={t('field.role')}>
            <Select
              aria-label={t('field.role')}
              options={[{ value: '', label: t('role.none') }, ...roles.map((r) => ({ value: r, label: t(`role.${r}`) }))]}
              value={field.role ?? ''}
              onChange={(role) => void save({ role: role === '' ? null : (role as FieldRole) })}
            />
          </ControlRow>
        )}
      </SettingGroup>

      {canDeleteField(usage) ? (
        <SettingGroup>
          <ListItem className="set-destroy" icon={Trash2} title={t('field.delete')} onOpen={() => setDeleting(true)} />
        </SettingGroup>
      ) : null}
      <Dialog
        open={deleting}
        onClose={() => setDeleting(false)}
        variant="destructive"
        title={t('field.deleteTitle', { label: field.label })}
        description={t('field.deleteBody')}
        confirmLabel={t('field.delete')}
        onConfirm={() => void remove()}
      />
    </SettingsPage>
  );
}
