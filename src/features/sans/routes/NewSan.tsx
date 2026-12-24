import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useAccounts, useCurrency, useFields, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { AccountPicker, OptionPicker } from '../../../app/data/pickers';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { bornOf, useProposed } from '../../../app/proposals/useProposed';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { MAX_SAN_NUMBERS, sanPot, sanTurns, type AccountWithBalance, type CreateSanInput, type Field as SpaceField, type Id, type Minor, type SanTerms } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Banner, Button, ButtonGroup, Checkbox, ctrlEnterSaves, DateField, Field, FieldGroup, focusFirstInvalid, Input, SheetSave, Skeleton, ToggleGrid, Total } from '../../../ui';
import { askOf, passedRounds, ruleOf, type SanEvery } from '../logic';
import '../sans.css';

type Wrong = 'name' | 'quota' | 'count' | 'mine';

/** Espera a las cuentas y a la lista de personas: antes de tenerlas, un Enter daba el san por incompleto. */
export function Component() {
  const t = useT();
  const accounts = useAccounts();
  const fields = useFields();
  // «Cambiar» en una propuesta: llega con lo propuesto puesto.
  const { pending, proposed, onSaved } = useProposed();
  if (pending || accounts.isPending || fields.isPending) return <Skeleton rows={7} />;
  const usable = (accounts.data ?? []).filter((a) => a.type !== 'card');
  if (usable.length === 0) return <Banner tone="info">{t('sans.form.accountNone')}</Banner>;
  const found = proposed === null ? null : bornOf<Sent>(proposed, /^audit\.san\.create$/);
  const sent = found === null ? null : { ...found.born, accountId: payerOf(found.entry.changes, found.born.accountId) };
  return <Form accounts={usable} contacts={fields.data?.find((f) => f.role === 'contact')} sent={sent} onSent={onSaved} />;
}

type Sent = SanTerms & { name: string; organizer: boolean; holderId: Id | null; accountId: Id | null };
/** La entrada dice la cuenta propia del san, que aún no existe: de dónde sale la cuota está en sus fijos. */
function payerOf(changes: readonly { path: string; new?: unknown }[], own: Id | null): Id | null {
  for (const c of changes) {
    const fixed = c.path === '*' ? (c.new as { accountId?: Id; toAccountId?: Id | null }) : null;
    if (fixed?.toAccountId == null) continue;
    if (fixed.toAccountId === own) return fixed.accountId ?? null;
    if (fixed.accountId === own) return fixed.toAccountId;
  }
  return null;
}
/** Con qué botón se dice cada cuánto: los cuatro del formulario. */
const everyOf = (t: Pick<SanTerms, 'freq' | 'days'>): SanEvery => (t.days !== null && t.freq === 'month' ? 'fortnight' : (t.freq as SanEvery));

function Form({ accounts, contacts, sent, onSent }: { accounts: readonly AccountWithBalance[]; contacts: SpaceField | undefined; sent: Sent | null; onSent: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const go = useGo();
  const today = useToday();
  const currency = useCurrency();
  const [params] = useSearchParams();
  // Desde una pieza de Sanes llega con lo que ya se sabe: el nombre, el número o que lo lleva quien la abre.
  const [ask] = useState(() => askOf(params));
  const [name, setName] = useState(sent?.name ?? ask.name);
  const [quota, setQuota] = useState<Minor | null>(sent?.quotaMinor ?? null);
  const [every, setEvery] = useState<SanEvery>(sent === null ? 'fortnight' : everyOf(sent));
  const [count, setCount] = useState(String(sent?.numbers ?? 10));
  const [mine, setMine] = useState<number[]>(sent !== null ? [...sent.mine] : ask.number === null ? [] : [ask.number]);
  const [startDate, setStart] = useState(sent?.startDate ?? today);
  const [organizer, setOrganizer] = useState(sent?.organizer ?? ask.organizer);
  const [holderId, setHolder] = useState<Id | null>(sent?.holderId ?? null);
  const [allPut, setAllPut] = useState(sent === null || sent.priorRounds > 0);
  const [accountId, setAccountId] = useState<Id | null>(sent?.accountId ?? null);
  const [wrong, setWrong] = useState<Wrong[]>([]);
  const create = useCuadraMutation((c, input: CreateSanInput) => c.sans.create(input), { successToast: (s) => ({ key: 'sans.toast.created', params: { name: s.name } }) });

  const account = accountId ?? (accounts.find((a) => a.type === 'cash') ?? accounts[0])!.id;
  const quotaMinor = quota ?? 0;
  const n = /^\d+$/.test(count.trim()) ? Number(count) : 0;
  const okCount = n >= 2 && n <= MAX_SAN_NUMBERS;
  const terms = { quotaMinor, numbers: okCount ? n : 2, mine, ...ruleOf(every), startDate };
  const passed = okCount ? passedRounds(terms, today) : 0;
  const pot = okCount && quotaMinor > 0 ? sanPot(terms) : null;
  const first = okCount ? sanTurns({ ...terms, priorRounds: 0 }).find((x) => x.mine) : undefined;
  const dirty = <T,>(set: (v: T) => void) => (v: T) => { set(v); sheet.setDirty(true); };
  const err = (w: Wrong, key: string) => (wrong.includes(w) ? { error: t(key) } : {});

  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const bad: Wrong[] = [];
    if (name.trim() === '') bad.push('name');
    if (quotaMinor <= 0) bad.push('quota');
    if (!okCount) bad.push('count');
    if (mine.length === 0 && !organizer) bad.push('mine');
    setWrong(bad);
    if (bad.length > 0) return focusFirstInvalid(e.currentTarget);
    create.mutate(
      {
        workspaceId: ws, name: name.trim(), quotaMinor, numbers: n, mine, ...ruleOf(every), startDate, priorRounds: allPut ? passed : 0,
        organizer, holderId: organizer ? null : holderId, ...(mine.length > 0 ? { accountId: account } : {}),
      },
      { onSuccess: (r) => { onSent(); sheet.setDirty(false); go(`/e/${ws}/personas/sanes/${r.value.id}`, { replace: true }); } },
    );
  };

  return (
    <form className="sans-form" onSubmit={save} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field label={t('sans.form.name')} {...err('name', 'sans.form.nameEmpty')}>
          <Input value={name} maxLength={60} placeholder={t('sans.form.namePlaceholder')} autoComplete="off" autoFocus onChange={(e) => dirty(setName)(e.target.value)} />
        </Field>
        <Field lead label={t('sans.form.quota')} {...err('quota', 'sans.form.quotaBad')}>
          <MoneyInput value={quota} onChange={dirty(setQuota)} />
        </Field>
        <Field label={t('sans.form.every')}>
          <ButtonGroup fullWidth label={t('sans.form.every')} value={every} onChange={dirty(setEvery)} options={(['day', 'week', 'fortnight', 'month'] as const).map((value) => ({ value, label: t(`sans.form.${value}`) }))} />
        </Field>
      </FieldGroup>
      <FieldGroup>
        <Field half label={t('sans.form.count')} {...err('count', 'sans.form.countBad')}>
          <Input inputMode="numeric" value={count} autoComplete="off" onChange={(e) => { dirty(setCount)(e.target.value); const next = Number(e.target.value); setMine((m) => m.filter((x) => x <= next)); }} />
        </Field>
        <Field half label={t('sans.form.start')}>
          <DateField quick={false} future="ok" value={startDate} today={today} onChange={(d) => d !== '' && dirty(setStart)(d)} />
        </Field>
        {okCount ? (
          <Field label={t('sans.form.mine')} {...err('mine', 'sans.form.mineBad')}>
            <ToggleGrid
              label={t('sans.form.mine')}
              value={mine}
              onChange={dirty(setMine)}
              options={Array.from({ length: n }, (_, i) => ({ value: i + 1, label: i + 1, name: t('sans.turn.number', { n: i + 1 }) }))}
            />
          </Field>
        ) : null}
        {passed === 0 || mine.length === 0 ? null : <Checkbox label={t('sans.form.priorPaid')} description={t('sans.form.prior', { n: passed })} checked={allPut} onChange={dirty(setAllPut)} />}
      </FieldGroup>
      <FieldGroup>
        {mine.length === 0 ? null : (
          <Field label={t('sans.form.account')}>
            <AccountPicker accounts={accounts} value={account} onChange={dirty(setAccountId)} create={false} />
          </Field>
        )}
        <Checkbox label={t('sans.form.organizer')} checked={organizer} onChange={dirty(setOrganizer)} />
        {organizer || contacts === undefined ? null : (
          <Field label={t('sans.form.holder')}>
            <OptionPicker field={contacts} value={holderId} onChange={dirty(setHolder)} onClear={() => dirty(setHolder)(null)} />
          </Field>
        )}
      </FieldGroup>
      <SheetSave>
        {pot === null ? null : <Total label={first === undefined ? t('sans.form.pot') : t('sans.form.potMine', { date: formatShortDate(first.date, today) })} minor={pot} currency={currency} />}
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>
          {t('sans.form.create')}
        </Button>
      </SheetSave>
    </form>
  );
}
