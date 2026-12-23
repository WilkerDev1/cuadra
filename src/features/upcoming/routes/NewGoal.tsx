// Nuevo apartado: para qué, cuánto y para cuándo. Con el nombre basta.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { AccountPicker } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { isOpenAccount } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, DateField, Field, Input, SheetSave } from '../../../ui';
import { GoalMark } from '../components/looks';
import { useAmountField } from '../components/words';
import { goalTint } from '../logic/goalLook';
import '../upcoming.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const amount = useAmountField();
  const [params] = useSearchParams();
  // En una tarjeta no hay dinero que apartar.
  const accounts = (useAccounts().data ?? []).filter((a) => isOpenAccount(a) && a.type !== 'card');
  const [name, setName] = useState(() => (params.get('cual') ?? '').slice(0, 80));
  const [target, setTarget] = useState('');
  const [initial, setInitial] = useState('');
  const [date, setDate] = useState('');
  const [picked, setAccount] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const accountId = picked ?? (accounts.find((a) => a.type === 'savings') ?? accounts.find((a) => a.type === 'bank') ?? accounts[0])?.id ?? null;
  const create = useCuadraMutation((c, input: Parameters<typeof c.goals.create>[0]) => c.goals.create(input), {
    successToast: (g) => ({ key: 'upcoming.toast.goal', params: { name: g.name } }),
    undo: (c, g) => c.goals.close(g.id),
    errorToast: false,
  });
  const [targetMinor, initialMinor] = [amount.readOrZero(target), amount.readOrZero(initial)];
  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    sheet.setDirty(true);
  };
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTried(true);
    if (name.trim() === '' || targetMinor === null || initialMinor === null || accountId === null) {
      const form = e.currentTarget;
      requestAnimationFrame(() => form.querySelector<HTMLElement>('[aria-invalid="true"]')?.focus());
      return;
    }
    create.mutate(
      { workspaceId: ws, accountId, name: name.trim(), color: `tint-${goalTint({ name, color: null })}`, targetMinor: targetMinor === 0 ? null : targetMinor, targetDate: date === '' || targetMinor === 0 ? null : date, initialMinor },
      {
        onSuccess: () => {
          sheet.setDirty(false);
          sheet.back();
        },
      },
    );
  };
  const bad = (on: boolean, key: string) => (tried && on ? { error: t(key) } : {});
  return (
    <form className="up-form" onSubmit={save} noValidate>
      <div className="up-who">
        <GoalMark goal={{ name, color: null }} size="3rem" />
        <Field label={t('upcoming.goal.name')} {...bad(name.trim() === '', 'upcoming.goal.bad.name')}>
          <Input value={name} onChange={(e) => edit(setName)(e.currentTarget.value)} maxLength={80} autoComplete="off" />
        </Field>
      </div>
      <Field label={t('upcoming.goal.target')} aside={t('upcoming.optional')} {...bad(targetMinor === null, 'upcoming.form.bad.amount')}>
        <Input inputMode="decimal" className="num" prefix={amount.prefix} value={target} onChange={(e) => edit(setTarget)(e.currentTarget.value)} autoComplete="off" />
      </Field>
      {targetMinor === null || targetMinor === 0 ? null : (
        <Field label={t('upcoming.goal.by')} aside={t('upcoming.optional')}>
          <DateField quick={false} future="ok" value={date} today={today} min={today} onChange={edit(setDate)} />
        </Field>
      )}
      <Field label={t('upcoming.goal.where')}>
        <AccountPicker accounts={accounts} value={accountId} onChange={edit(setAccount)} create={false} />
      </Field>
      <Field label={t('upcoming.goal.initial')} aside={t('upcoming.optional')} {...bad(initialMinor === null, 'upcoming.form.bad.amount')}>
        <Input inputMode="decimal" className="num" prefix={amount.prefix} value={initial} onChange={(e) => edit(setInitial)(e.currentTarget.value)} autoComplete="off" />
      </Field>
      {create.error === null ? null : <Banner tone="error">{errorMessage(create.error, t)}</Banner>}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>{t('upcoming.form.save')}</Button>
      </SheetSave>
    </form>
  );
}
