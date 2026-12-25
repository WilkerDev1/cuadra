// /e/:ws/ajustes/impuestos/comprobantes/anular (hoja): números tuyos que se perdieron o se dañaron. Van al 608.
import { useState, type FormEvent } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useUiStore } from '../../../app/state/uiStore';
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { parseVoucher, type VoidedUnused } from '../../../core';
import { useT } from '../../../i18n';
import { Banner, Button, DateField, Dialog, Field, FieldGroup, Input, List, ListItem, Select, SheetSave } from '../../../ui';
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
  /** El rango que se va a anular, a la espera del sí. */
  const [ask, setAsk] = useState<{ n: number; from: string; to: string } | null>(null);
  const go = useGo();
  const pushToast = useUiStore((s) => s.pushToast);
  const run = useCuadraMutation((c, i: { from: string; to: string; date: string; code: number }) => c.fiscal.voidUnused(ws, i), { errorToast: false });
  /** Los que no se anularon porque ya estaban en algo: se dice cuáles, y la hoja se queda. */
  const [used, setUsed] = useState<VoidedUnused['used']>([]);
  const [a, b] = [parseVoucher(from), to.trim() === '' ? null : parseVoucher(to)];
  const edit = (set: (v: string) => void) => (v: string) => {
    set(v);
    setUsed([]);
    sheet.setDirty(true);
  };
  const submit = (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    focusBad(e.currentTarget);
    setTried(true);
    if (!a.ok || (b !== null && !b.ok) || date === '') return;
    const last = b === null ? a.value : b.value;
    const range = { from: a.value.value, to: last.value, n: last.sequence - a.value.sequence + 1 };
    // Un rango que no puede ser lo dice el núcleo, sin preguntar nada: no escribe ni uno.
    if (last.type.code === a.value.type.code && a.value.type.series === 'B' && range.n >= 1 && range.n <= 1000) setAsk(range);
    else send(range);
  };
  const send = ({ from, to }: { from: string; to: string }) => {
    setAsk(null);
    run.mutate({ from, to, date, code: Number(code) }, {
      onSuccess: ({ value }) => {
        if (value.count > 0) pushToast({ message: 'taxes.toast.unused', params: { n: value.count } });
        sheet.setDirty(false);
        if (value.used.length === 0) sheet.back();
        else setUsed(value.used);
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
      {run.error === null ? null : <Banner tone="error">{errorMessage(run.error, t)}</Banner>}
      {used.length === 0 ? null : (
        <div className="tx-used" role="alert">
          <List label={t('taxes.unused.used')}>
            {used.map((u) => {
              const to = u.ref === null ? null : hrefFor(u.ref, ws);
              const title = t(u.voided ? 'taxes.unused.used.voided' : u.ref?.type === 'invoice' ? 'taxes.unused.used.invoice' : u.ref === null ? 'taxes.unused.used.other' : 'taxes.unused.used.movement', { number: u.number });
              return <ListItem key={u.number} title={title} wrap {...(to === null ? {} : { href: hrefOf(to), onOpen: () => go(to), chevron: true })} />;
            })}
          </List>
        </div>
      )}
      <SheetSave><Button type="submit" variant="danger" size="lg" fullWidth loading={run.isPending}>{t('taxes.unused.title')}</Button></SheetSave>
      {ask === null ? null : (
        <Dialog open variant="destructive" onClose={() => setAsk(null)} title={t('taxes.unused.ask', { n: ask.n })} description={t(ask.n === 1 ? 'taxes.unused.ask.one' : 'taxes.unused.ask.range', ask)} confirmLabel={t('taxes.unused.save', { n: ask.n })} onConfirm={() => send(ask)} />
      )}
    </form>
  );
}
