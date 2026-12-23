import { useState, type FormEvent } from 'react';
import { useCurrency, useMoneyFormat, useMoneyParse, useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { Money, monthRange } from '../../../core';
import { useT } from '../../../i18n';
import { Button, Field, Input, Skeleton } from '../../../ui';
import { smallQuery } from '../components/SmallSpend';
import '../insights.css';

export function Component() {
  const today = useToday();
  const q = useCuadraQuery(smallQuery(useWorkspaceId(), monthRange(today.slice(0, 7))));
  return q.data === undefined ? <Skeleton rows={3} /> : <CapForm now={q.data.capMinor} auto={q.data.autoCapMinor} own={q.data.capIsOwn} />;
}

function CapForm({ now, auto, own }: { now: number | null; auto: number | null; own: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const money = useMoneyFormat();
  const parse = useMoneyParse();
  const currency = useCurrency();
  const [text, setText] = useState(now === null ? '' : Money.toDecimalString(now, currency.minorDigits).replace(/\.0+$/, ''));
  const [bad, setBad] = useState(false);
  const save = useCuadraMutation(async (c, cap: number | null) => {
    await c.smallSpend.setCap(ws, cap);
    return { value: cap ?? auto, warnings: [], auditActionId: null };
  }, { successToast: (cap) => ({ key: 'insights.small.cap.saved', params: { amount: money(cap ?? 0) } }) });
  const done = { onSuccess: () => sheet.close() };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    const r = parse(text);
    if (r.ok && r.value > 0) save.mutate(r.value, done);
    else setBad(true);
  };
  return (
    <form className="hormiga" onSubmit={submit}>
      <Field label={t('insights.small.cap.label')} {...(bad ? { error: t('insights.small.cap.bad') } : {})}>
        <Input inputMode="decimal" prefix={currency.symbol ?? currency.code} value={text} autoComplete="off" onChange={(e) => { setText(e.target.value); setBad(false); }} />
      </Field>
      {own && auto !== null ? <Button variant="ghost" onClick={() => save.mutate(null, done)}>{t('insights.small.cap.auto', { amount: money(auto) })}</Button> : null}
      <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>{t('insights.small.cap.save')}</Button>
    </form>
  );
}
