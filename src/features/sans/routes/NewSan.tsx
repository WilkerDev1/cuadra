import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useAccounts, useCurrency, useFields, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { MAX_SAN_NUMBERS, sanPot, sanTurns, type CreateSanInput } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Banner, Button, ButtonGroup, Chip, Combobox, DateField, Field, Input, Select, Switch, SheetSave } from '../../../ui';
import { askOf, passedRounds, ruleOf, type SanEvery } from '../logic';
import '../sans.css';

type Wrong = 'name' | 'quota' | 'count' | 'mine';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const go = useGo();
  const today = useToday();
  const money = useMoneyFormat();
  const parse = useMoneyParse();
  const currency = useCurrency();
  const accounts = (useAccounts().data ?? []).filter((a) => a.type !== 'card');
  const contacts = useFields().data?.find((f) => f.role === 'contact');
  const [params] = useSearchParams();
  const [ask] = useState(() => askOf(params));
  const [name, setName] = useState(ask.name);
  const [quota, setQuota] = useState('');
  const [every, setEvery] = useState<SanEvery>('fortnight');
  const [count, setCount] = useState('10');
  const [mine, setMine] = useState<number[]>(ask.number === null ? [] : [ask.number]);
  const [startDate, setStart] = useState(today);
  const [organizer, setOrganizer] = useState(ask.organizer);
  const [holderId, setHolder] = useState<string | null>(null);
  const [allPut, setAllPut] = useState(true);
  const [accountId, setAccountId] = useState<string | null>(null);
  const [wrong, setWrong] = useState<Wrong[]>([]);
  const create = useCuadraMutation((c, input: CreateSanInput) => c.sans.create(input), { successToast: (s) => ({ key: 'sans.toast.created', params: { name: s.name } }) });
  const addContact = useCuadraMutation((c, label: string) => c.fields.addOption(contacts!.id, { label }));

  const account = accountId ?? (accounts.find((a) => a.type === 'cash') ?? accounts[0])?.id;
  const amount = parse(quota);
  const quotaMinor = amount.ok ? amount.value : 0;
  const n = /^\d+$/.test(count.trim()) ? Number(count) : 0;
  const okCount = n >= 2 && n <= MAX_SAN_NUMBERS;
  const terms = { quotaMinor, numbers: okCount ? n : 2, mine, ...ruleOf(every), startDate };
  const passed = okCount ? passedRounds(terms, today) : 0;
  const pot = okCount && quotaMinor > 0 ? sanPot(terms) : null;
  const first = okCount ? sanTurns({ ...terms, priorRounds: 0 }).find((x) => x.mine) : undefined;
  const dirty = <T,>(set: (v: T) => void) => (v: T) => { set(v); sheet.setDirty(true); };
  const err = (w: Wrong, key: string) => (wrong.includes(w) ? { error: t(key) } : {});

  const save = (e: FormEvent) => {
    e.preventDefault();
    const bad: Wrong[] = [];
    if (name.trim() === '') bad.push('name');
    if (quotaMinor <= 0) bad.push('quota');
    if (!okCount) bad.push('count');
    if (mine.length === 0 && !organizer) bad.push('mine');
    setWrong(bad);
    if (bad.length > 0) {
      document.getElementById(`san-${bad[0]}`)?.focus();
      return;
    }
    create.mutate(
      {
        workspaceId: ws, name: name.trim(), quotaMinor, numbers: n, mine, ...ruleOf(every), startDate, priorRounds: allPut ? passed : 0,
        organizer, holderId: organizer ? null : holderId, ...(mine.length > 0 ? { accountId: account } : {}),
      },
      { onSuccess: (r) => { sheet.setDirty(false); go(`/e/${ws}/personas/sanes/${r.value.id}`, { replace: true }); } },
    );
  };

  if (accounts.length === 0) return <Banner tone="info">{t('sans.form.accountNone')}</Banner>;
  return (
    <form className="sans-form" onSubmit={save}>
      <Field id="san-name" label={t('sans.form.name')} {...err('name', 'sans.form.nameEmpty')}>
        <Input value={name} maxLength={60} placeholder={t('sans.form.namePlaceholder')} autoComplete="off" onChange={(e) => dirty(setName)(e.target.value)} />
      </Field>
      <Field id="san-quota" label={t('sans.form.quota')} {...err('quota', 'sans.form.quotaBad')}>
        <Input inputMode="decimal" prefix={currency.symbol ?? currency.code} value={quota} autoComplete="off" onChange={(e) => dirty(setQuota)(e.target.value)} />
      </Field>
      <Field label={t('sans.form.every')}>
        <ButtonGroup fullWidth label={t('sans.form.every')} value={every} onChange={dirty(setEvery)} options={(['day', 'week', 'fortnight', 'month'] as const).map((value) => ({ value, label: t(`sans.form.${value}`) }))} />
      </Field>
      <Field id="san-count" label={t('sans.form.count')} {...err('count', 'sans.form.countBad')}>
        <Input inputMode="numeric" value={count} onChange={(e) => { dirty(setCount)(e.target.value); const next = Number(e.target.value); setMine((m) => m.filter((x) => x <= next)); }} />
      </Field>
      {okCount ? (
        <Field label={t('sans.form.mine')} {...err('mine', 'sans.form.mineBad')}>
          <div id="san-mine" tabIndex={-1} role="group" aria-label={t('sans.form.mine')} className="san-pick">
            {Array.from({ length: n }, (_, i) => i + 1).map((x) => (
              <Chip key={x} selected={mine.includes(x)} aria-label={t('sans.turn.number', { n: x })} onClick={() => dirty(setMine)(mine.includes(x) ? mine.filter((m) => m !== x) : [...mine, x])}>
                {x}
              </Chip>
            ))}
          </div>
        </Field>
      ) : null}
      <Field label={t('sans.form.start')}>
        <DateField quick={false} future="ok" value={startDate} today={today} onChange={(d) => d !== '' && dirty(setStart)(d)} />
      </Field>
      {passed === 0 || mine.length === 0 ? null : <Switch label={t('sans.form.priorPaid')} description={t('sans.form.prior', { n: passed })} checked={allPut} onChange={dirty(setAllPut)} />}
      {mine.length === 0 ? null : (
        <Field label={t('sans.form.account')}>
          <Select value={account ?? ''} onChange={dirty(setAccountId)} options={accounts.map((a) => ({ value: a.id, label: a.name }))} />
        </Field>
      )}
      <Switch label={t('sans.form.organizer')} checked={organizer} onChange={dirty(setOrganizer)} />
      {organizer || contacts === undefined ? null : (
        <Field label={t('sans.form.holder')}>
          <Combobox
            options={contacts.options.filter((o) => o.active && o.mergedIntoId === null).map((o) => ({ value: o.id, label: o.label }))}
            value={holderId}
            onChange={dirty(setHolder)}
            onCreate={(label) => addContact.mutate(label, { onSuccess: (r) => dirty(setHolder)(r.value.id) })}
          />
        </Field>
      )}
      {pot === null ? null : <p className="san-total t-title">{first === undefined ? t('sans.form.totalOnly', { amount: money(pot) }) : t('sans.form.total', { amount: money(pot), date: formatShortDate(first.date, today) })}</p>}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>
          {t('sans.form.save')}
        </Button>
      </SheetSave>
    </form>
  );
}
