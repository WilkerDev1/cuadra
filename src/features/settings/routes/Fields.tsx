// ajustes/campos: los campos del espacio, para entrar en cada uno. Cuáles salen y en qué orden se decide en Al anotar.
import { HandCoins, Hash, MapPin, Plus, SquarePen, Users } from 'lucide-react';
import { useState } from 'react';
import type { Field, FieldRole, FieldType } from '../../../core';
import { useFields, useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start } from '../../../app/registry/start';
import { SettingGroup, SettingsPage } from '../../../app/settings';
import { useT } from '../../../i18n';
import { FIELD_TYPE_ICON, List, ListItem, setNavDirection, type Tint } from '../../../ui';
import { Load } from '../components/Load';
import { NewFieldDialog, type FieldStart } from '../components/NewFieldDialog';
import { findDuplicateLabel, splitActive } from '../lib/fieldRules';
import '../settings.css';

/** Con más campos que estos, ya se sabe cómo se hacen: no se proponen. */
const MANY = 6;

export function Component() {
  const t = useT('settings');
  const query = useFields({ includeInactive: true });
  const [creating, setCreating] = useState<FieldStart | true | null>(null);
  return (
    <SettingsPage section="fields" create={{ label: t('fields.new'), short: t('fields.new.short'), onSelect: () => setCreating(true) }}>
      <Load query={query}>
        {(fields) => (
          <>
            {fields.length === 0 ? null : <FieldList fields={fields} />}
            <Suggested fields={fields} onPick={setCreating} />
            <NewFieldDialog open={creating !== null} initial={creating === true || creating === null ? undefined : creating} onClose={() => setCreating(null)} fields={fields} />
          </>
        )}
      </Load>
    </SettingsPage>
  );
}

/** Lo que más se quiere apuntar aparte, cada uno con el papel que lo daría ya por puesto. */
const SUGGESTED: ReadonlyArray<{ id: 'who' | 'where' | 'how' | 'number'; icon: typeof Plus; tint: Tint; type: FieldType; role?: FieldRole }> = [
  { id: 'who', icon: Users, tint: 5, type: 'list', role: 'contact' },
  { id: 'where', icon: MapPin, tint: 3, type: 'list' },
  { id: 'how', icon: HandCoins, tint: 7, type: 'list', role: 'payment_method' },
  { id: 'number', icon: Hash, tint: 8, type: 'text', role: 'reference' },
];

function Suggested({ fields, onPick }: { fields: readonly Field[]; onPick: (start: FieldStart) => void }) {
  const t = useT('settings');
  const items = SUGGESTED.filter((s) => !findDuplicateLabel(t(`fields.sug.${s.id}`), fields) && !(s.role !== undefined && fields.some((f) => f.active && f.role === s.role))).map((s) => {
    const label = t(`fields.sug.${s.id}`);
    return { id: s.id, label, icon: s.icon, tint: s.tint, onOpen: () => onPick({ label, type: s.type, role: s.role }) };
  });
  const some = fields.length > 0;
  if (some && (items.length === 0 || splitActive(fields).active.length > MANY)) return null;
  return <Start ask={t('fields.suggest')} items={items} {...(some ? { more: true } : { said: t('fields.none') })} />;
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
