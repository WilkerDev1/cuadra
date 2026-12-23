// /e/:ws/ajustes/impuestos/comprobantes/anular (hoja): números tuyos que se perdieron o se dañaron. Van al 608.
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { parseVoucher } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, DateField, Field, FieldGroup, Input, Select, SheetSave } from '../../../ui';
import { focusBad } from '../components/bits';
import { VOID_CODES } from '../words';
import '../taxes.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const sheet = useSheet();
  const today = useToday();
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [code, setCode] = useState('4');
  const [date, setDate] = useState<string>(today);
  const [tried, setTried] = useState(false);
  const run = useCuadraMutation((c, i: { from: string; to: string; date: string; code: number }) => c.fiscal.voidUnused(ws, i), { successToast: (n) => ({ key: 'taxes.toast.unused', params: { n } }), errorToast: false });
  const [a, b] = [parseVoucher(from), to.trim() === '' ? null : parseVoucher(to)];
  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    sheet.setDirty(true);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    focusBad(e.currentTarget);
    setTried(true);
    if (!a.ok || (b !== null && !b.ok) || date === '') return;
    run.mutate({ from: a.value.value, to: b === null ? a.value.value : b.value.value, date, code: Number(code) }, {
      onSuccess: () => {
        sheet.setDirty(false);
        sheet.back();
      },
    });
  };
  return (
    <form className="tx-step" onSubmit={submit} noValidate>
      <FieldGroup>
        <Field label={t('taxes.unused.from')} half="wide" {...(tried && !a.ok ? { error: t('taxes.fix.bad.voucher') } : {})}><Input value={from} onChange={(e) => edit(setFrom)(e.currentTarget.value)} placeholder="B0100000123" autoCapitalize="characters" autoComplete="off" className="num" /></Field>
        <Field label={t('taxes.unused.to')} half="wide" aside={t('upcoming.optional')} {...(tried && b !== null && !b.ok ? { error: t('taxes.fix.bad.voucher') } : {})}><Input value={to} onChange={(e) => edit(setTo)(e.currentTarget.value)} autoCapitalize="characters" autoComplete="off" className="num" /></Field>
        <Field label={t('invoices.void.code')}><Select value={code} onChange={edit(setCode)} options={VOID_CODES.map((c) => ({ value: String(c), label: t(`invoices.void.code.${c}`) }))} /></Field>
        <Field label={t('taxes.unused.date')}><DateField value={date} today={today} max={today} onChange={edit(setDate)} /></Field>
      </FieldGroup>
      <p className="tx-note">{t('taxes.unused.note')}</p>
      {run.error === null ? null : <Banner tone="error">{errorMessage(run.error, t)}</Banner>}
      <SheetSave><Button type="submit" variant="primary" size="lg" fullWidth loading={run.isPending}>{t('taxes.unused.title')}</Button></SheetSave>
    </form>
  );
}
