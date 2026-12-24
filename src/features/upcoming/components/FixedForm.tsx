// Crear y editar un fijo. El mismo para una suscripción: solo añade si está a prueba.
import { useEffect, useState, type FormEvent } from 'react';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import { useAccounts, useFormSchema, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModule } from '../../../app/registry/hooks';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { COMMON_SERVICES, isOpenAccount, nextOccurrence, type AccountWithBalance, type FieldValue, type Id, type Minor, type ScheduleKind, type ScheduleRule, type ScheduleView } from '../../../core';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, Checkbox, ctrlEnterSaves, DateField, Disclosure, Field, FieldGroup, FieldInput, focusFirstInvalid, Input, Select, SheetSave, Shelf, Skeleton, spaceInitial, Textarea, TintMark } from '../../../ui';
import { commonFor, fixedErrors, type FixedDraft, type FixedError } from '../logic/form';
import { ruleErrors, ruleOf, type RuleDraft } from '../logic/rule';
import { tintOf } from '../logic/subscription';
import { RuleEditor } from './RuleEditor';
import { tileLook } from './looks';
import { useWords } from './words';

const KINDS: readonly ScheduleKind[] = ['expense', 'income', 'transfer'];
const MAX_NAME = 80;

export interface FixedFormProps {
  initial: FixedDraft;
  /** Al editar: el fijo guardado, para decir la próxima fecha y no cambiar de tipo. */
  original?: ScheduleView;
  saving: boolean;
  onSave: (draft: FixedDraft, minor: Minor) => void;
}

/** Espera a las cuentas: sin la de siempre puesta, un Enter rápido daba el formulario por incompleto. */
export function FixedForm(props: FixedFormProps) {
  const accounts = useAccounts({ includeArchived: true });
  const recent = useCuadraQuery(queryDefs.captureDefaults(useWorkspaceId()));
  if (accounts.isPending || recent.isPending) return <Skeleton rows={7} />;
  return <Filled {...props} accounts={accounts.data ?? []} recent={recent.data?.accountIds ?? []} />;
}

function Filled({ initial, original, saving, onSave, accounts, recent }: FixedFormProps & { accounts: readonly AccountWithBalance[]; recent: readonly (Id | null)[] }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const sheet = useSheet();
  const words = useWords();
  const { templateId } = useSpaceProfile();
  const canSubscribe = useModule('subscriptions') && original === undefined;
  const [d, setDraft] = useState(initial);
  const [tried, setTried] = useState(false);
  // El título repite lo que se está creando, como el botón.
  const { setTitle } = sheet;
  useEffect(() => {
    if (original === undefined) setTitle(t(d.subscription ? 'subscriptions.add' : 'upcoming.newFixed'));
  }, [original, d.subscription, setTitle, t]);
  const schema = useFormSchema(d.kind === 'transfer' ? 'expense' : d.kind);
  const debts = useCuadraQuery({ ...queryDefs.openDebts(ws, d.kind === 'income' ? 'owed' : 'owe'), enabled: d.kind !== 'transfer' }).data ?? [];

  // Casi toda suscripción va a la tarjeta; lo demás, a la cuenta con la que se anotó lo último.
  const open = accounts.filter(isOpenAccount);
  const usual = [d.subscription ? open.find((a) => a.type === 'card')?.id : undefined, ...recent].find((id) => open.some((a) => a.id === id)) ?? open[0]?.id ?? null;
  const draft: FixedDraft = { ...d, accountId: d.accountId ?? usual };
  const errors = new Set<FixedError>(tried ? fixedErrors(draft, today) : []);
  const set = (patch: Partial<FixedDraft>) => {
    setDraft((now) => ({ ...now, ...patch }));
    sheet.setDirty(true);
  };
  const bad = (key: FixedError) => (errors.has(key) ? { error: t(`upcoming.form.bad.${key}`) } : {});
  const setValue = (id: Id, v: FieldValue | undefined) => {
    const { [id]: _, ...rest } = draft.values;
    set({ values: v === undefined ? rest : { ...rest, [id]: v } });
  };

  const fields = draft.kind === 'transfer' ? [] : (schema.data?.fields ?? []).filter((f) => f.active);
  const category = fields.find((f) => f.role === 'category' && f.type === 'list');
  const others = fields.filter((f) => f !== category);
  // Al crear, los de siempre, con el mismo icono o inicial que cuando no hay ninguno; con menos de tres no hay entre qué escoger.
  const usualNames =
    original !== undefined
      ? []
      : draft.subscription
        ? COMMON_SERVICES.slice(0, 6).map((s) => ({ value: s.name, label: s.name, tint: tintOf(s.name), mark: <TintMark tint={tintOf(s.name)}>{spaceInitial(s.name)}</TintMark> }))
        : commonFor(templateId)
            .filter((c) => c.kind === draft.kind)
            .map((c) => {
              const label = t(`upcoming.start.${c.key}`);
              const look = tileLook({ label, key: null });
              return { value: label, label, tint: look.tint, mark: <TintMark tint={look.tint} icon={look.icon} /> };
            });

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTried(true);
    if (fixedErrors(draft, today).length === 0 && draft.amount !== null) return onSave(draft, draft.amount);
    focusFirstInvalid(e.currentTarget);
  };

  return (
    <form className="up-form" onSubmit={save} onKeyDown={ctrlEnterSaves} noValidate>
      {original === undefined ? (
        <ButtonGroup
          fullWidth
          label={t('upcoming.form.kind')}
          value={draft.kind}
          onChange={(kind) => set({ kind, debtId: null, ...(kind === 'expense' ? {} : { subscription: false }) })}
          options={KINDS.map((k) => ({ value: k, label: t(`upcoming.kind.${k}`) }))}
        />
      ) : null}
      <FieldGroup>
        <Field label={t('upcoming.form.name')} {...bad('name')}>
          <Input value={draft.name} onChange={(e) => set({ name: e.currentTarget.value })} maxLength={MAX_NAME} autoComplete="off" autoFocus={original === undefined} enterKeyHint="next" />
        </Field>
        {usualNames.length < 3 ? null : (
          <Shelf
            label={t('upcoming.form.usual')}
            items={usualNames.map((n) => ({ ...n, tint: `var(--tint-${n.tint})` }))}
            value={draft.name}
            onChange={(name) => set({ name })}
            onClear={() => set({ name: '' })}
          />
        )}
        <Field lead label={t(draft.estimate ? 'upcoming.form.amountAbout' : 'upcoming.form.amount')} {...bad('amount')}>
          <MoneyInput value={draft.amount} onChange={(amount) => set({ amount })} enterKeyHint="next" />
        </Field>
        <Checkbox label={t('upcoming.form.estimate')} checked={draft.estimate} onChange={(estimate) => set({ estimate })} />
      </FieldGroup>
      <RuleEditor value={draft.rule} onChange={(rule) => set({ rule })} today={today} errors={errors} says={sayRule(draft.rule, original, today, (_, date) => t('upcoming.form.says', { date: words.long(date) }))} />
      <FieldGroup>
        <Field label={t(`upcoming.form.account.${draft.kind}`)} {...bad('account')} half={draft.kind === 'transfer' || category !== undefined ? 'wide' : false}>
          <AccountPicker accounts={accounts} value={draft.accountId} onChange={(accountId) => set({ accountId })} />
        </Field>
        {draft.kind === 'transfer' ? (
          <Field label={t('upcoming.form.toAccount')} {...bad('toAccount')} half="wide">
            <AccountPicker accounts={accounts.filter((a) => a.id !== draft.accountId)} value={draft.toAccountId} onChange={(toAccountId) => set({ toAccountId })} />
          </Field>
        ) : null}
        {category === undefined ? null : (
          <Field label={category.label} half="wide">
            <OptionPicker
              field={category}
              kinds={[draft.kind as 'income' | 'expense']}
              value={optionOf(draft.values[category.id])}
              onChange={(optionId) => setValue(category.id, { type: 'list', optionId })}
              onClear={() => setValue(category.id, undefined)}
            />
          </Field>
        )}
        {draft.estimate ? null : <Checkbox label={t('upcoming.form.auto')} checked={draft.auto} onChange={(auto) => set({ auto })} />}
        {canSubscribe && draft.kind === 'expense' ? <Checkbox label={t('upcoming.form.subscription')} checked={draft.subscription} onChange={(subscription) => set({ subscription })} /> : null}
        {canSubscribe && draft.subscription ? <Checkbox label={t('upcoming.form.trial')} checked={draft.trial} onChange={(trial) => set({ trial })} /> : null}
      </FieldGroup>
      <Disclosure label={t('upcoming.form.more')} open={errors.has('endDate') || errors.has('times')} key={errors.has('endDate') || errors.has('times') ? 'open' : 'rest'}>
        <FieldGroup>
          <Ends value={draft.rule} onChange={(rule) => set({ rule })} errors={errors} today={today} />
          {draft.kind === 'transfer' || debts.length + (draft.debtId === null ? 0 : 1) === 0 ? null : (
            <Field label={t('upcoming.form.debt')}>
              <Select value={draft.debtId ?? ''} onChange={(id) => set({ debtId: id === '' ? null : id })} options={[{ value: '', label: t('upcoming.form.debt.none') }, ...debts.map((x) => ({ value: x.id, label: x.name }))]} />
            </Field>
          )}
          {others.map((f) =>
            f.type === 'list' ? (
              <Field key={f.id} label={f.label}>
                <OptionPicker field={f} value={optionOf(draft.values[f.id])} onChange={(optionId) => setValue(f.id, { type: 'list', optionId })} onClear={() => setValue(f.id, undefined)} />
              </Field>
            ) : (
              <FieldInput key={f.id} field={f} value={draft.values[f.id]} onChange={(v) => setValue(f.id, v)} today={today} />
            ),
          )}
          <Field label={t('upcoming.form.notes')}>
            <Textarea rows={2} value={draft.notes} onChange={(e) => set({ notes: e.currentTarget.value })} />
          </Field>
        </FieldGroup>
      </Disclosure>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={saving}>
          {t(original !== undefined ? 'upcoming.form.save' : draft.subscription ? 'upcoming.form.createSub' : 'upcoming.form.create')}
        </Button>
      </SheetSave>
    </form>
  );
}

const optionOf = (v: FieldValue | undefined): Id | null => (v?.type === 'list' ? v.optionId : null);

/** La regla leída y su próxima fecha; nada mientras esté a medias. */
function sayRule(d: RuleDraft, original: ScheduleView | undefined, today: string, say: (rule: ScheduleRule, date: string) => string): string | null {
  if (ruleErrors(d, today).length > 0) return null;
  const rule = ruleOf(d, original?.rule.startDate ?? today);
  const next = nextOccurrence(rule, today);
  return next === null ? null : say(rule, next.date);
}

/** Si cae en fin de semana y hasta cuándo. */
function Ends({ value, onChange, errors, today }: { value: RuleDraft; onChange: (r: RuleDraft) => void; errors: ReadonlySet<string>; today: string }) {
  const t = useT();
  const set = (patch: Partial<RuleDraft>) => onChange({ ...value, ...patch });
  return (
    <>
      <Field label={t('upcoming.form.weekend')} half="wide">
        <Select value={value.weekend} onChange={(v) => set({ weekend: v as RuleDraft['weekend'] })} options={(['keep', 'before', 'after'] as const).map((w) => ({ value: w, label: t(`upcoming.weekend.${w}`) }))} />
      </Field>
      <Field label={t('upcoming.form.ends')} half="wide">
        <Select value={value.ends} onChange={(v) => set({ ends: v as RuleDraft['ends'] })} options={(['never', 'date', 'times'] as const).map((w) => ({ value: w, label: t(`upcoming.form.ends.${w}`) }))} />
      </Field>
      {value.ends === 'date' ? (
        <Field label={t('upcoming.form.endDate')} {...(errors.has('endDate') ? { error: t('upcoming.form.bad.endDate') } : {})}>
          <DateField quick={false} future="ok" value={value.endDate} today={today} min={today} onChange={(endDate) => set({ endDate })} />
        </Field>
      ) : null}
      {value.ends === 'times' ? (
        <Field label={t('upcoming.form.times')} {...(errors.has('times') ? { error: t('upcoming.form.bad.times') } : {})}>
          <Input inputMode="numeric" value={value.times} onChange={(e) => set({ times: e.currentTarget.value })} autoComplete="off" />
        </Field>
      ) : null}
    </>
  );
}
