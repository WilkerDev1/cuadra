// Poner plazos a lo que falta: cuántos, cada cuándo y desde qué día. Cada fecha sale en Por venir y se confirma allí.
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { undoAction } from '../../../app/data/answers';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { AccountPicker } from '../../../app/data/pickers';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { debtMovementKind, isOpenAccount, type DebtDetail, type Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, Button, ButtonGroup, DateField, EmptyState, Field, FieldGroup, Input, SheetSave, Skeleton } from '../../../ui';
import { firstDate, installmentsOf, lastDate, MAX_INSTALLMENTS, planRule, type PlanEvery } from '../logic/people';
import '../people.css';

export function Component() {
  const t = useT();
  const { debtId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.debt(useWorkspaceId(), debtId));
  if (q.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  if (q.data === undefined) return <Skeleton rows={4} />;
  if (q.data.settledAt !== null || q.data.balanceMinor <= 0) return <EmptyState message={t('debts.zero')} />;
  return <Form d={q.data} />;
}

function Form({ d }: { d: DebtDetail }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const sheet = useSheet();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const all = useAccounts();
  const accounts = (all.data ?? []).filter((a) => isOpenAccount(a));
  const usualQuery = useCuadraQuery(queryDefs.captureDefaults(ws));
  const defaults = usualQuery.data;
  const [count, setCount] = useState('3');
  const [every, setEvery] = useState<PlanEvery>('fortnight');
  const [start, setStart] = useState<string | null>(null);
  const [picked, setPicked] = useState<Id | null>(null);
  const [wrong, setWrong] = useState(false);
  const n = /^\d+$/.test(count.trim()) ? Number(count) : 0;
  const ok = n >= 1 && n <= MAX_INSTALLMENTS;
  const from = start ?? firstDate(every, today);
  const { eachMinor, lastMinor } = installmentsOf(d.balanceMinor, ok ? n : 1);
  const accountId = picked ?? defaults?.accountIds.find((id) => accounts.some((a) => a.id === id)) ?? accounts[0]?.id ?? null;
  const save = useCuadraMutation(
    async (c) => {
      const made = await c.schedules.create({ workspaceId: ws, kind: debtMovementKind(d.side, 'payment'), accountId: accountId!, amountMinor: eachMinor, description: d.name, debtId: d.id, mode: 'confirm', rule: planRule(every, from, n) });
      return { ...made, value: { actionId: made.auditActionId } };
    },
    { successToast: { key: 'debts.toast.planned', params: { n, amount: money(eachMinor) } }, undo: undoAction },
  );
  // Sin la cuenta de siempre puesta, un Enter rápido dejaba los pagos en otra.
  if (all.isPending || usualQuery.isPending) return <Skeleton rows={4} />;
  if (accounts.length === 0) return <EmptyState message={t('contacts.noAccount')} />;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!ok) {
      setWrong(true);
      document.getElementById('plan-count')?.focus();
      return;
    }
    save.mutate(undefined, {
      onSuccess: () => {
        sheet.setDirty(false);
        sheet.back();
      },
    });
  };
  const dirty = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    sheet.setDirty(true);
  };
  return (
    <form className="ppl-form" noValidate onSubmit={submit}>
      <output className="ppl-plan" aria-live="polite">
        {ok ? (
          <>
            <span className="t-body-sm">{t('debts.plan.each', { n })}</span>
            <AmountText minor={eachMinor} currency={currency} size="l" neutral />
            <span className="t-body-sm">{t(n === 1 ? 'debts.plan.on' : lastMinor === eachMinor ? 'debts.plan.until' : 'debts.plan.untilLess', { date: formatDate(lastDate(every, from, n)), amount: money(lastMinor) })}</span>
          </>
        ) : null}
      </output>
      <FieldGroup>
        <Field id="plan-count" label={t('debts.plan.count')} {...(wrong && !ok ? { error: t('debts.plan.count.bad', { max: MAX_INSTALLMENTS }) } : {})}>
          <Input value={count} inputMode="numeric" autoComplete="off" maxLength={3} onChange={(e) => dirty(setCount)(e.currentTarget.value)} />
        </Field>
        <Field label={t('debts.plan.every')}>
          <ButtonGroup label={t('debts.plan.every')} options={(['week', 'fortnight', 'month'] as const).map((v) => ({ value: v, label: t(`debts.plan.${v}`) }))} value={every} onChange={dirty(setEvery)} fullWidth />
        </Field>
        <Field label={t('debts.plan.first')}>
          <DateField value={from} today={today} min={today} future="ok" quick={false} onChange={(v) => v !== '' && dirty(setStart)(v)} />
        </Field>
        <Field label={t(d.side === 'owed' ? 'contacts.account.in' : 'contacts.account.out')}>
          <AccountPicker accounts={accounts} value={accountId} onChange={dirty(setPicked)} />
        </Field>
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>{t('debts.plan.do')}</Button>
      </SheetSave>
    </form>
  );
}
