// Nuevo apartado: para qué, cuánto y para cuándo. Con el nombre basta.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { AccountPicker } from '../../../app/data/pickers';
import { errorMessage } from '../../../app/data/errorMessage';
import { useAccounts, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { bornOf, useProposed } from '../../../app/proposals/useProposed';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { isOpenAccount, type AccountWithBalance, type Id, type IsoDate, type Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, ctrlEnterSaves, DateField, Field, FieldGroup, focusFirstInvalid, Input, SheetSave, Shelf, Skeleton, TintMark } from '../../../ui';
import { goalIcon } from '../components/looks';
import { GOAL_STARTS, goalTint } from '../logic/goalLook';
import '../upcoming.css';

/** Un monto a medio escribir: `ok` falso es que no se entiende. */
type Typed = { minor: Minor | null; ok: boolean };
const EMPTY: Typed = { minor: null, ok: true };

/** Espera a las cuentas: sin la de siempre puesta, un Enter rápido no guardaba ni decía nada. */
export function Component() {
  const accounts = useAccounts();
  if (accounts.isPending) return <Skeleton rows={5} />;
  // «Cambiar» en una propuesta: llega con lo propuesto puesto.
  const { pending, proposed, onSaved } = useProposed();
  if (pending) return <Skeleton rows={5} />;
  const born = proposed === null ? null : bornOf<{ name: string; accountId: Id; targetMinor: Minor | null; targetDate: IsoDate | null }>(proposed, /^audit\.goal\.create$/);
  const put = (born?.entry.changes.find((c) => c.path.startsWith('entry:'))?.new as { amountMinor: Minor } | undefined)?.amountMinor ?? null;
  // En una tarjeta no hay dinero que apartar.
  return <Form accounts={(accounts.data ?? []).filter((a) => isOpenAccount(a) && a.type !== 'card')} sent={born === null ? null : { ...born.born, initialMinor: put }} onSent={onSaved} />;
}

interface Sent { name: string; accountId: Id; targetMinor: Minor | null; targetDate: IsoDate | null; initialMinor: Minor | null }

function Form({ accounts, sent, onSent }: { accounts: readonly AccountWithBalance[]; sent: Sent | null; onSent: () => void }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const [params] = useSearchParams();
  const [name, setName] = useState(() => (sent?.name ?? params.get('cual') ?? '').slice(0, 80));
  const [target, setTarget] = useState<Typed>(sent === null ? EMPTY : { minor: sent.targetMinor, ok: true });
  const [initial, setInitial] = useState<Typed>(sent === null ? EMPTY : { minor: sent.initialMinor, ok: true });
  const [date, setDate] = useState<string>(sent?.targetDate ?? '');
  const [picked, setAccount] = useState<string | null>(sent?.accountId ?? null);
  const [tried, setTried] = useState(false);
  const accountId = picked ?? (accounts.find((a) => a.type === 'savings') ?? accounts.find((a) => a.type === 'bank') ?? accounts[0])?.id ?? null;
  const create = useCuadraMutation((c, input: Parameters<typeof c.goals.create>[0]) => c.goals.create(input), {
    successToast: (g) => ({ key: 'upcoming.toast.goal', params: { name: g.name } }),
    undo: (c, g) => c.goals.close(g.id),
    errorToast: false,
  });
  const touched = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };
  const money = (set: (v: Typed) => void) => (minor: Minor | null, ok: boolean) => touched(set)({ minor, ok });
  const wrong = (v: Typed) => !v.ok || (v.minor ?? 0) < 0;
  const save = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setTried(true);
    if (name.trim() === '' || wrong(target) || wrong(initial) || accountId === null) return focusFirstInvalid(e.currentTarget);
    const goal = target.minor || null;
    create.mutate(
      { workspaceId: ws, accountId, name: name.trim(), color: `tint-${goalTint({ name, color: null })}`, targetMinor: goal, targetDate: date === '' || goal === null ? null : date, initialMinor: initial.minor ?? 0 },
      {
        onSuccess: () => {
          onSent();
          sheet.setDirty(false);
          sheet.back();
        },
      },
    );
  };
  const bad = (on: boolean, key: string) => (tried && on ? { error: t(key) } : {});
  const usual = GOAL_STARTS.slice(0, 6).map((kind) => {
    const label = t(`upcoming.goal.common.${kind}`);
    const tint = goalTint({ name: label, color: null });
    return { value: label, label, tint: `var(--tint-${tint})`, mark: <TintMark tint={tint} icon={goalIcon(label)} /> };
  });
  return (
    <form className="up-form" onSubmit={save} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field label={t('upcoming.goal.name')} {...bad(name.trim() === '', 'upcoming.goal.bad.name')}>
          <Input value={name} onChange={(e) => touched(setName)(e.currentTarget.value)} maxLength={80} autoComplete="off" autoFocus />
        </Field>
        <Shelf label={t('upcoming.form.usual')} items={usual} value={name} onChange={touched(setName)} onClear={() => touched(setName)('')} />
        <Field lead label={t('upcoming.goal.target')} aside={t('upcoming.optional')} {...bad(wrong(target), 'upcoming.form.bad.amount')}>
          <MoneyInput value={target.minor} onChange={money(setTarget)} />
        </Field>
        {!target.minor ? null : (
          <Field label={t('upcoming.goal.by')} aside={t('upcoming.optional')}>
            <DateField quick={false} future="ok" clearable value={date} today={today} min={today} onChange={touched(setDate)} />
          </Field>
        )}
      </FieldGroup>
      <FieldGroup>
        <Field label={t('upcoming.goal.where')} half="wide" {...bad(accountId === null, 'upcoming.form.bad.account')}>
          <AccountPicker accounts={accounts} value={accountId} onChange={touched(setAccount)} create={accounts.length === 0} />
        </Field>
        <Field label={t('upcoming.goal.initial')} aside={t('upcoming.optional')} half="wide" {...bad(wrong(initial), 'upcoming.form.bad.amount')}>
          <MoneyInput value={initial.minor} onChange={money(setInitial)} />
        </Field>
      </FieldGroup>
      {create.error === null ? null : <Banner tone="error">{errorMessage(create.error, t)}</Banner>}
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={create.isPending}>{t('upcoming.goal.create')}</Button>
      </SheetSave>
    </form>
  );
}
