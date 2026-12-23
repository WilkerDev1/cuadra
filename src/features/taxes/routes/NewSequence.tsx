// /e/:ws/ajustes/impuestos/comprobantes/nuevo (hoja): el rango que dio la DGII, como viene en el papel.
import { useMemo, useState, type FormEvent } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { VOUCHER_TYPES, type NewSequence } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, DateField, Field, FieldGroup, Input, Select, SheetSave } from '../../../ui';
import { focusBad } from '../components/bits';
import { rangeNumber } from '../model';
import '../taxes.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const types = useMemo(() => [...VOUCHER_TYPES.values()].map((v) => ({ value: `${v.series}${v.code}`, label: `${t(`fiscal.voucher.${v.code}`)} · ${v.series}${v.code}` })), [t]);
  const [prefix, setPrefix] = useState('B01');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [next, setNext] = useState('');
  const [expires, setExpires] = useState('');
  const [tried, setTried] = useState(false);
  const add = useCuadraMutation((c, i: NewSequence) => c.fiscal.addSequence(ws, i), { successToast: 'taxes.toast.sequence', errorToast: false });
  // Se puede pegar el número entero: su tipo se pone solo.
  const typed = (set: (v: string) => void) => (v: string) => {
    const whole = /^\s*([BE]\d{2})/i.exec(v)?.[1]?.toUpperCase();
    if (whole !== undefined && types.some((x) => x.value === whole)) setPrefix(whole);
    set(v);
    sheet.setDirty(true);
  };
  const [first, last, going] = [rangeNumber(from), rangeNumber(to), next.trim() === '' ? undefined : rangeNumber(next)];
  const bad = { from: first === null, to: last === null || (first !== null && last < first), next: going === null };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    focusBad(e.currentTarget);
    setTried(true);
    if (bad.from || bad.to || bad.next) return;
    add.mutate({ prefix, from: first!, to: last!, ...(going == null ? {} : { next: going }), expiresOn: expires === '' ? null : expires }, {
      onSuccess: () => {
        sheet.setDirty(false);
        sheet.back();
      },
    });
  };
  const error = (on: boolean, key: string) => (tried && on ? { error: t(key) } : {});
  return (
    <form className="tx-step" onSubmit={submit} noValidate>
      <FieldGroup>
        <Field label={t('taxes.seq.type')}><Select value={prefix} onChange={setPrefix} options={types} /></Field>
        <Field label={t('taxes.seq.from')} half {...error(bad.from, 'taxes.seq.bad.number')}><Input value={from} onChange={(e) => typed(setFrom)(e.currentTarget.value)} inputMode="numeric" autoComplete="off" className="num" placeholder="1" /></Field>
        <Field label={t('taxes.seq.to')} half {...error(bad.to, first !== null && last !== null ? 'taxes.seq.bad.order' : 'taxes.seq.bad.number')}><Input value={to} onChange={(e) => typed(setTo)(e.currentTarget.value)} inputMode="numeric" autoComplete="off" className="num" placeholder="500" /></Field>
        <Field label={t('taxes.seq.expiresOn')} aside={t('upcoming.optional')}><DateField quick={false} future="ok" clearable value={expires} today={today} onChange={(v) => { setExpires(v); sheet.setDirty(true); }} /></Field>
        <Field label={t('taxes.seq.going')} aside={t('upcoming.optional')} {...error(bad.next, 'taxes.seq.bad.number')}><Input value={next} onChange={(e) => typed(setNext)(e.currentTarget.value)} inputMode="numeric" autoComplete="off" className="num" /></Field>
      </FieldGroup>
      {add.error === null ? null : <Banner tone="error">{errorMessage(add.error, t)}</Banner>}
      <SheetSave><Button type="submit" variant="primary" size="lg" fullWidth loading={add.isPending}>{t('taxes.seq.save')}</Button></SheetSave>
    </form>
  );
}
