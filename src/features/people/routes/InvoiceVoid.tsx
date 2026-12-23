// Anular un papel emitido: su número se queda usado y su cargo se deshace. Pide un motivo porque no tiene vuelta atrás.
import { useState, type FormEvent } from 'react';
import { useParams } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useSheet } from '../../../app/registry/sheet';
import type { InvoiceDetail } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { Banner, Button, Field, FieldGroup, Input, List, ListItem, Select, SheetSave, Skeleton } from '../../../ui';
import { invoiceTitle } from '../paper/invoicePaper';
import { usePlace } from '../use';
import '../people.css';

/** Los motivos que pide la DGII en el 608. El 4, corregir los datos, es el de siempre. */
const CODES = [4, 5, 6, 7, 8, 1, 2, 3, 9, 10] as const;

export function Component() {
  const t = useT();
  const { invoiceId = '' } = useParams();
  const ws = useWorkspaceId();
  const q = useCuadraQuery(queryDefs.invoice(ws, invoiceId));
  const last = useCuadraQuery(queryDefs.closing(ws)).data;
  if (q.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
  if (q.data === undefined || last === undefined) return <Skeleton rows={3} />;
  return q.data.status !== 'issued' ? <Banner tone="info">{t('invoices.void.already')}</Banner> : last.closing !== null && q.data.kind !== 'quote' && q.data.issueDate <= last.closing.throughDate ? <Closed i={q.data} /> : <Form i={q.data} />;
}

/** Su mes ya se cerró: no se toca. Lo de hoy sí, y una nota de crédito la deja en nada igual. */
function Closed({ i }: { i: InvoiceDetail }) {
  const t = useT();
  const { go } = usePlace();
  const credit = useCuadraMutation((c) => c.invoices.creditNote(i.id));
  return (
    <div className="ppl-form">
      <p>{t(i.kind === 'invoice' ? 'invoices.void.closed' : 'invoices.void.closedNote', { date: formatDate(i.issueDate) })}</p>
      <SheetSave>
        {i.kind === 'invoice' ? (
          <Button variant="primary" size="lg" fullWidth loading={credit.isPending} onClick={() => credit.mutate(undefined, { onSuccess: (r) => go(`facturas/${r.value.id}/editar`, true) })}>{t('invoices.credit')}</Button>
        ) : (
          <Button variant="primary" size="lg" fullWidth onClick={() => go('cierres')}>{t('invoices.void.closings')}</Button>
        )}
      </SheetSave>
    </div>
  );
}

function Form({ i }: { i: InvoiceDetail }) {
  const t = useT();
  const sheet = useSheet();
  const { go, open } = usePlace();
  const [reason, setReason] = useState('');
  const [code, setCode] = useState('4');
  const [wrong, setWrong] = useState(false);
  const input = () => ({ reason: reason.trim(), ...(i.fiscalNumber === null ? {} : { code: Number(code) }) });
  const annul = useCuadraMutation((c) => c.invoices.void(i.id, input()), { successToast: { key: 'invoices.toast.voided', params: { title: invoiceTitle(i, t) } } });
  const correct = useCuadraMutation((c) => c.invoices.correct(i.id, input()), { successToast: { key: 'invoices.toast.corrected', params: { title: invoiceTitle(i, t) } } });
  // Con dinero o notas de crédito encima no se puede: se dice antes, y con qué hay que ir primero.
  const over = [...i.payments.map((p) => ({ id: p.entryId, title: p.creditNote === null ? t('invoices.payment') : invoiceTitle(p.creditNote, t), to: p.creditNote !== null ? `facturas/${p.creditNote.id}` : p.transactionId === null ? null : `movimientos/${p.transactionId}` })), ...i.creditNotes.filter((n) => n.status === 'issued' && !i.payments.some((p) => p.creditNote?.id === n.id)).map((n) => ({ id: n.id, title: invoiceTitle(n, t), to: `facturas/${n.id}` }))];
  if (over.length > 0) {
    return (
      <div className="ppl-form">
        <p>{t('invoices.void.first')}</p>
        <List label={t('invoices.void.first')}>
          {over.map((x) => <ListItem key={x.id} title={x.title} chevron {...(x.to === null ? {} : open(x.to))} />)}
        </List>
      </div>
    );
  }
  const run = (then: 'void' | 'correct') => {
    if (reason.trim() === '') {
      setWrong(true);
      document.getElementById('void-reason')?.focus();
      return;
    }
    sheet.setDirty(false);
    if (then === 'void') annul.mutate(undefined, { onSuccess: () => sheet.back() });
    else correct.mutate(undefined, { onSuccess: (r) => go(`facturas/${r.value.id}/editar`, true) });
  };
  return (
    <form className="ppl-form" noValidate onSubmit={(e: FormEvent) => { e.preventDefault(); run('void'); }}>
      <FieldGroup>
        <Field label={t('invoices.voidReason')} id="void-reason" {...(wrong ? { error: t('invoices.void.missing') } : {})}>
          <Input value={reason} maxLength={200} autoFocus autoComplete="off" onChange={(e) => { setReason(e.currentTarget.value); setWrong(false); sheet.setDirty(true); }} />
        </Field>
        {i.fiscalNumber === null ? null : (
          <Field label={t('invoices.void.code')}>
            <Select value={code} onChange={setCode} options={CODES.map((n) => ({ value: String(n), label: t(`invoices.void.code.${n}`) }))} />
          </Field>
        )}
      </FieldGroup>
      <SheetSave>
        <div className="ppl-stack">
          <Button type="submit" variant="danger" size="lg" fullWidth loading={annul.isPending}>{t('invoices.void')}</Button>
          {i.kind === 'credit_note' ? null : <Button size="lg" fullWidth loading={correct.isPending} onClick={() => run('correct')}>{t('invoices.correct')}</Button>}
        </div>
      </SheetSave>
    </form>
  );
}
