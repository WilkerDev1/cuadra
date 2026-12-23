// ajustes/anotar: Nuevo por dentro. Con qué abre, y sus campos sobre el formulario mismo: se arrastran, se quitan y se
// marca cuáles no pueden faltar.
import { CalendarDays, Check, Minus, Plus } from 'lucide-react';
import type { AccountWithBalance, Field, Id } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useAccounts, useFields, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { ControlRow, SettingGroup, SettingRow, SettingsPage, SortGrip, useSortable, useSpaceSetting } from '../../../app/settings';
import { useT } from '../../../i18n';
import { ACCOUNT_ICON, AmountText, Button, Chip, DateField, IconButton, Input, List, Select, Switch } from '../../../ui';
import { Gate } from '../components/Load';
import { hasTouch } from '../lib/controls';
import { bornShape, sameShape, shapeOf, type FormShape } from '../lib/form';
import '../settings.css';

export function Component() {
  const t = useT();
  const fields = useFields({ includeInactive: true });
  const accounts = useAccounts();
  const reset = useReset(fields.data);
  return (
    <SettingsPage
      section="capture"
      actions={
        reset === null ? undefined : (
          <Button variant="ghost" onClick={reset}>
            {t('common.sort.reset')}
          </Button>
        )
      }
    >
      <Gate queries={[fields, accounts]}>
        <SettingGroup title={t('settings.capture.opens')}>
          <SettingRow id="capture.kind" />
          <AccountRow accounts={accounts.data ?? []} />
        </SettingGroup>
        <FormEditor fields={fields.data ?? []} accounts={accounts.data ?? []} />
        {hasTouch() ? (
          <SettingGroup title={t('settings.capture.device')}>
            <SettingRow id="capture.keypad" />
          </SettingGroup>
        ) : null}
      </Gate>
    </SettingsPage>
  );
}

function AccountRow({ accounts }: { accounts: readonly AccountWithBalance[] }) {
  const t = useT('settings');
  const [value, save] = useSpaceSetting(useWorkspaceId(), 'capture.accountId');
  const open = accounts.filter((a) => a.archivedAt === null);
  return (
    <ControlRow title={t('capture.account')} anchor="capture.account">
      <Select
        aria-label={t('capture.account')}
        value={open.some((a) => a.id === value) ? (value ?? '') : ''}
        onChange={(id) => void save(id === '' ? null : id)}
        options={[{ value: '', label: t('capture.account.last') }, ...open.map((a) => ({ value: a.id, label: a.name }))]}
      />
    </ControlRow>
  );
}

function FormEditor({ fields, accounts }: { fields: readonly Field[]; accounts: readonly AccountWithBalance[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const { shown, hidden } = shapeOf(fields);
  const named = shown.flatMap((id) => fields.find((f) => f.id === id) ?? []).map((field) => ({ id: field.id, name: field.label, field }));
  const [required, setRequired] = useSpaceSetting(ws, 'capture.required');
  const order = (next: string[]) =>
    reversible(async () => {
      await cuadra.fields.reorder(ws, [...next, ...hidden]);
      return () => cuadra.fields.reorder(ws, [...shown, ...hidden]);
    });
  const toggle = (id: Id, on: boolean) =>
    void reversible(async () => {
      await (on ? cuadra.fields.reactivate(id) : cuadra.fields.deactivate(id));
      return () => (on ? cuadra.fields.deactivate(id) : cuadra.fields.reactivate(id));
    });
  const ask = (id: Id, on: boolean) => void setRequired(on ? [...(required ?? []), id] : (required ?? []).filter((x) => x !== id));
  const sort = useSortable({ items: named, onOrder: order });

  return (
    <section className="ajgroup" aria-labelledby="set-form-h">
      <div className="ajgroup__head">
        <h2 id="set-form-h" className="ajgroup__title">
          {t('settings.capture.fields')}
        </h2>
      </div>
      <div className="set-form">
        <FixedPart accounts={accounts} />
        <div className="set-form__fields" role="list" aria-labelledby="set-form-h">
          {sort.items.map(({ id, name, field }) => {
            const must = required?.includes(id) === true;
            return (
              <div key={id} role="listitem" className="set-form__row" {...sort.itemProps(id)}>
                <div className="set-form__field">
                  <span className="set-form__name">
                    {name}
                    {field.appliesTo === 'both' ? null : <small>{t(`settings.applies.${field.appliesTo}`)}</small>}
                  </span>
                  <div className="set-form__control" data-inline={field.type === 'bool' || undefined} inert>
                    <ControlMini field={field} />
                  </div>
                  {field.type === 'bool' ? null : (
                    <Chip selected={must} {...(must ? { icon: Check } : {})} aria-label={t('settings.capture.requiredNamed', { name })} onClick={() => ask(id, !must)}>
                      {t('settings.capture.required')}
                    </Chip>
                  )}
                  <IconButton icon={Minus} className="set-form__remove" label={t('settings.home.remove', { name })} onClick={() => toggle(id, false)} />
                </div>
                <SortGrip bind={sort.grip(id)} />
              </div>
            );
          })}
        </div>
        {sort.status}
      </div>
      {hidden.length === 0 ? null : (
        <>
          <div className="ajgroup__head">
            <h3 className="ajgroup__title" id="set-form-rest">
              {t('settings.home.rest')}
            </h3>
          </div>
          <List label={t('settings.home.rest')}>
            {fields
              .filter((f) => !f.active)
              .map((f) => (
                <ControlRow key={f.id} title={f.label}>
                  <IconButton icon={Plus} label={t('settings.home.add', { name: f.label })} onClick={() => toggle(f.id, true)} />
                </ControlRow>
              ))}
          </List>
        </>
      )}
    </section>
  );
}

/** Lo que lleva siempre: monto, concepto, y el tipo, la cuenta y la fecha con que abre. */
function FixedPart({ accounts }: { accounts: readonly AccountWithBalance[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useWorkspace().data?.currency;
  const defaults = useCuadraQuery(queryDefs.captureDefaults(ws)).data;
  const open = accounts.filter((a) => a.archivedAt === null);
  const account = defaults?.accountIds.flatMap((id) => open.find((a) => a.id === id) ?? [])[0] ?? open[0];
  const Icon = account === undefined ? null : ACCOUNT_ICON[account.type];
  return (
    <div className="set-form__fixed" inert>
      <span className="set-form__kind" data-kind={defaults?.kind}>
        {t(`ui.kind.${defaults?.kind ?? 'expense'}`)}
      </span>
      <AmountText minor={0} size="l" neutral {...(currency === undefined ? {} : { currency })} />
      <div className="set-form__chips">
        {account === undefined || Icon === null ? null : (
          <Chip variant="info" icon={Icon}>
            {account.name}
          </Chip>
        )}
        <Chip variant="info" icon={CalendarDays}>
          {t('ui.date.today')}
        </Chip>
      </div>
      <Input value="" readOnly placeholder={t('capture.description.label')} aria-label={t('capture.description.label')} />
    </div>
  );
}

const noop = () => undefined;
/** El control de verdad de cada campo, vacío. */
function ControlMini({ field }: { field: Field }) {
  const t = useT();
  switch (field.type) {
    case 'bool':
      return <Switch label={<span className="visually-hidden">{field.label}</span>} checked={false} onChange={noop} />;
    case 'date':
      return <DateField today="2000-01-01" quick={false} value="" onChange={noop} aria-label={field.label} />;
    case 'list':
      return (
        <Select
          aria-label={field.label}
          value=""
          placeholder={field.options.filter((o) => o.active).slice(0, 3).map((o) => o.label).join(', ') || t('ui.select.placeholder')}
          options={[]}
          onChange={noop}
        />
      );
    default:
      return <Input aria-label={field.label} value="" readOnly />;
  }
}

/** Volver a lo que trajo la plantilla: campos y con qué abre. `null` si está como venía. */
function useReset(fields: readonly Field[] | undefined): (() => void) | null {
  const ws = useWorkspaceId();
  const cuadra = useCuadra();
  const reversible = useReversible();
  const templateId = useWorkspace().data?.templateId;
  const [kind] = useSpaceSetting(ws, 'capture.kind');
  const [accountId] = useSpaceSetting(ws, 'capture.accountId');
  const [required] = useSpaceSetting(ws, 'capture.required');
  if (fields === undefined || kind === undefined || accountId === undefined || required === undefined) return null;
  const now = shapeOf(fields);
  const born = bornShape(fields, cuadra.templates.list().find((x) => x.id === templateId)?.fields.map((f) => f.key) ?? []);
  if (sameShape(now, born) && kind === 'last' && accountId === null && required.length === 0) return null;
  const apply = async (from: FormShape, to: FormShape, patch: { 'capture.kind': typeof kind; 'capture.accountId': Id | null; 'capture.required': Id[] }) => {
    for (const id of to.shown) if (!from.shown.includes(id)) await cuadra.fields.reactivate(id);
    for (const id of to.hidden) if (!from.hidden.includes(id)) await cuadra.fields.deactivate(id);
    await cuadra.fields.reorder(ws, [...to.shown, ...to.hidden]);
    await cuadra.settings.patchWs(ws, patch);
  };
  return () =>
    void reversible(
      async () => {
        await apply(now, born, { 'capture.kind': 'last', 'capture.accountId': null, 'capture.required': [] });
        return () => apply(born, now, { 'capture.kind': kind, 'capture.accountId': accountId, 'capture.required': required });
      },
      { key: 'common.sort.resetDone' },
    );
}
