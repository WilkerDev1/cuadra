import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useAccounts, useCurrency, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { COMMON_SERVICES, matchService } from '../../../core';
import { useT } from '../../../i18n';
import { Button, ButtonGroup, Chip, DateField, Field, Input, Select, Switch, SheetSave } from '../../../ui';
import '../subscriptions.css';

type Every = 'week' | 'month' | 'year';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const parse = useMoneyParse();
  const currency = useCurrency();
  const accounts = useAccounts().data ?? [];
  const had = useCuadraQuery(queryDefs.subscriptions(ws)).data;
  // La lista de comunes llega aquí con el nombre ya puesto.
  const [params] = useSearchParams();
  const [name, setName] = useState(() => (params.get('cual') ?? '').slice(0, 80));
  const [amount, setAmount] = useState('');
  const [every, setEvery] = useState<Every>('month');
  const [next, setNext] = useState(today);
  const [trial, setTrial] = useState(false);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [errors, setErrors] = useState<{ name?: string; amount?: string }>({});
  const create = useCuadraMutation((c, input: Parameters<typeof c.subscriptions.create>[0]) => c.subscriptions.create(input), {
    successToast: (s) => ({ key: 'subscriptions.toast.added', params: { name: s.description } }),
  });
  // Casi todas van a la tarjeta; si no hay, al banco.
  const account = accountId ?? (accounts.find((a) => a.type === 'card') ?? accounts.find((a) => a.type === 'bank') ?? accounts[0])?.id ?? '';
  const taken = new Set([...(had?.active ?? [])].map((s) => matchService(s.description)?.key));
  const touch = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };

  const save = (e: FormEvent) => {
    e.preventDefault();
    const minor = parse(amount);
    const bad = { ...(name.trim() === '' ? { name: t('subscriptions.form.nameEmpty') } : {}), ...(!minor.ok || minor.value <= 0 ? { amount: t('subscriptions.form.amountBad') } : {}) };
    setErrors(bad);
    if (Object.keys(bad).length > 0 || !minor.ok) {
      const first = bad.name !== undefined ? 'subs-name' : 'subs-amount';
      document.getElementById(first)?.focus();
      return;
    }
    create.mutate(
      { workspaceId: ws, accountId: account, amountMinor: minor.value, description: name.trim(), rule: { freq: every, startDate: next }, trialEndsOn: trial ? next : null },
      { onSuccess: () => { sheet.setDirty(false); sheet.close(); } },
    );
  };

  return (
    <form className="subs-form" onSubmit={save}>
      <Field label={t('subscriptions.form.name')} error={errors.name}>
        <Input id="subs-name" value={name} onChange={(e) => touch(setName)(e.target.value)} autoComplete="off" maxLength={80} />
      </Field>
      {name === '' ? (
        <div className="subs-chips">
          {COMMON_SERVICES.filter((s) => !taken.has(s.key)).slice(0, 8).map((s) => (
            <Chip key={s.key} onClick={() => { touch(setName)(s.name); document.getElementById('subs-amount')?.focus(); }}>
              {s.name}
            </Chip>
          ))}
        </div>
      ) : null}
      <Field label={t('subscriptions.form.amount')} error={errors.amount}>
        <Input id="subs-amount" inputMode="decimal" prefix={currency.symbol ?? currency.code} value={amount} onChange={(e) => touch(setAmount)(e.target.value)} autoComplete="off" />
      </Field>
      <Field label={t('subscriptions.form.every')}>
        <ButtonGroup fullWidth label={t('subscriptions.form.every')} value={every} onChange={touch(setEvery)} options={(['week', 'month', 'year'] as const).map((value) => ({ value, label: t(`subscriptions.form.${value}`) }))} />
      </Field>
      <Field label={t('subscriptions.form.next')}>
        <DateField quick={false} future="ok" value={next} today={today} min={today} onChange={(d) => d !== '' && touch(setNext)(d)} />
      </Field>
      <Switch label={t('subscriptions.form.trial')} checked={trial} onChange={touch(setTrial)} />
      <Field label={t('subscriptions.form.account')}>
        <Select value={account} onChange={touch(setAccountId)} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
      </Field>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>
          {t('subscriptions.form.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
