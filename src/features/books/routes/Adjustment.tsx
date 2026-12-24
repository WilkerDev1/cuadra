// Un asiento de ajuste: sus líneas, y lo que se puede hacer con él. No se edita: se revierte o se anula.
import { Ban, Copy, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { errorMessage } from '../../../app/data/errorMessage';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { resolveTo } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Detail, Dialog, EmptyState, Field, FieldGroup, Input, Skeleton, Stamp } from '../../../ui';
import { useVoidAdjustment } from '../actions';
import { Cell } from '../components/Figure';
import { booksDefs, useBook } from '../data';
import { ledgerHref } from '../open';
import '../books.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const currency = useCurrency();
  const { entryId = '' } = useParams();
  const query = useBook(booksDefs.adjustment(ws, entryId));
  const closed = useBook(booksDefs.closed(ws)).data ?? null;
  const [asking, setAsking] = useState(false);
  const [reason, setReason] = useState('');
  const annul = useVoidAdjustment();
  if (query.isError) return <EmptyState variant="no-results" message={errorMessage(query.error, t)} rows={2} />;
  const a = query.data;
  if (a === undefined) return <Skeleton rows={4} />;
  const voided = a.voidedAt !== null;
  const locked = closed !== null && a.date <= closed.throughDate;
  const confirm = () => {
    if (annul.isPending) return;
    annul.mutate({ id: a.id, reason }, { onSuccess: () => { setAsking(false); setReason(''); }, onError: () => document.getElementById('adj-void-reason')?.focus() });
  };
  const copy = (as: 'repetir' | 'revertir') => go(`${resolveTo('workspace', 'asientos/nuevo', ws)}?de=${a.id}&como=${as}`);
  return (
    <Detail
      kind={t('books.adjust.number', { number: a.number })}
      amount={<AmountText minor={a.totalMinor} currency={currency} size="l" neutral voided={voided} />}
      {...(voided ? { stamp: <Stamp variant="anulado" /> } : {})}
      title={a.memo}
      meta={
        <>
          <p>{formatDate(a.date)}</p>
          {voided && a.voidReason !== null ? <p>{a.voidReason}</p> : null}
        </>
      }
      actions={[
        { id: 'repeat', label: t('books.adjust.repeat'), icon: Copy, onSelect: () => copy('repetir') },
        ...(voided ? [] : [{ id: 'reverse', label: t('books.adjust.reverse'), icon: Undo2, onSelect: () => copy('revertir') }]),
      ]}
      more={voided || locked ? [] : [{ id: 'void', label: t('books.adjust.void'), icon: Ban, tone: 'danger', onSelect: () => setAsking(true) }]}
    >
      {locked && !voided ? <p className="lb-note">{t('books.adjust.locked', { date: formatDate(closed.throughDate) })}</p> : null}
      <div className="lb-sheet">
        <table className="lb-table lb-table--entry">
          <caption className="visually-hidden">{t('books.adjust.lines')}</caption>
          <thead>
            <tr>
              <th scope="col" className="lb-main">{t('books.col.account')}</th>
              <th scope="col" className="is-end">{t('books.col.debit')}</th>
              <th scope="col" className="is-end">{t('books.col.credit')}</th>
            </tr>
          </thead>
          <tbody>
            {a.lines.map((l, i) => (
              <tr key={i} className="lb-line">
                <th scope="row">
                  <Link className="lb-name lb-open" to={ledgerHref(ws, { accountIds: [l.accountId] })} viewTransition>{l.name}</Link>
                  <span className="lb-source num">{l.code}</span>
                  {l.note === '' ? null : <span className="lb-source">{l.note}</span>}
                </th>
                <Cell minor={l.debitMinor} currency={currency} blank />
                <Cell minor={l.creditMinor} currency={currency} blank />
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Dialog
        open={asking}
        onClose={() => setAsking(false)}
        variant="destructive"
        title={t('books.adjust.voidTitle', { number: a.number })}
        description={t('books.adjust.voidText')}
        confirmLabel={t('books.adjust.void')}
        confirmLoading={annul.isPending}
        onConfirm={confirm}
      >
        <form noValidate onSubmit={(e) => { e.preventDefault(); confirm(); }}>
          <FieldGroup>
            <Field id="adj-void-reason" label={t('books.adjust.reason')} {...(annul.error === null ? {} : { error: errorMessage(annul.error, t) })}>
              <Input value={reason} maxLength={200} autoComplete="off" enterKeyHint="done" onChange={(e) => setReason(e.target.value)} />
            </Field>
          </FieldGroup>
        </form>
      </Dialog>
    </Detail>
  );
}
