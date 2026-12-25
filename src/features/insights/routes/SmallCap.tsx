import { useState, type FormEvent } from 'react';
import { useMoneyFormat, useSpaceClock, useWorkspaceId } from '../../../app/data/hooks';
import { MoneyInput } from '../../../app/data/MoneyInput';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import type { Minor } from '../../../core';
import { useT } from '../../../i18n';
import { Button, ctrlEnterSaves, Field, FieldGroup, focusFirstInvalid, SheetSave, Skeleton } from '../../../ui';
import { smallQuery, thisMonth } from '../components/SmallSpend';
import '../insights.css';

export function Component() {
  const q = useCuadraQuery(smallQuery(useWorkspaceId(), thisMonth(useSpaceClock())));
  return q.data === undefined ? <Skeleton rows={3} /> : <CapForm now={q.data.capMinor} auto={q.data.autoCapMinor} own={q.data.capIsOwn} />;
}

function CapForm({ now, auto, own }: { now: Minor | null; auto: Minor | null; own: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const money = useMoneyFormat();
  const [cap, setCap] = useState(now);
  const [tried, setTried] = useState(false);
  const save = useCuadraMutation(async (c, value: Minor | null) => {
    await c.smallSpend.setCap(ws, value);
    return { value: value ?? auto, warnings: [], auditActionId: null };
  }, { successToast: (value) => ({ key: 'insights.small.cap.saved', params: { amount: money(value ?? 0) } }) });
  const done = {
    onSuccess: () => {
      sheet.setDirty(false);
      sheet.close();
    },
  };
  const good = cap !== null && cap > 0;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    setTried(true);
    if (!good) return focusFirstInvalid(e.currentTarget as HTMLFormElement);
    if (!save.isPending) save.mutate(cap, done);
  };
  return (
    <form className="hormiga-cap" onSubmit={submit} onKeyDown={ctrlEnterSaves} noValidate>
      <FieldGroup>
        <Field id="small-cap" lead label={t('insights.small.cap.label')} {...(tried && !good ? { error: t('insights.small.cap.bad') } : {})}>
          <MoneyInput value={cap} onChange={(minor) => { setCap(minor); sheet.setDirty(true); }} autoFocus onFocus={(e) => e.currentTarget.select()} />
        </Field>
      </FieldGroup>
      <SheetSave>
        <Button type="submit" variant="primary" size="lg" fullWidth loading={save.isPending}>
          {good ? t('insights.small.cap.saveUpTo', { amount: money(cap) }) : t('insights.small.cap.save')}
        </Button>
        {own && auto !== null ? <Button variant="ghost" fullWidth onClick={() => save.mutate(null, done)}>{t('insights.small.cap.auto', { amount: money(auto) })}</Button> : null}
      </SheetSave>
    </form>
  );
}
