// El panel cuando no hay ninguna factura elegida: la primera que hay que cobrar, con su papel delante, y las que vencen después.
import { useMemo } from 'react';
import { BellRing, Wallet } from 'lucide-react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { RestPanel } from '../../../app/registry/inspector';
import type { InvoiceOutlook, WaitingInvoice } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Button, PersonMark, tap } from '../../../ui';
import { dueText } from '../logic/people';
import { invoicePaper, invoiceTitle } from '../paper/invoicePaper';
import { usePaperWords, usePlace, useRemind } from '../use';
import { PaperSheet } from './InvoicePiece';

const NEXT = 6;

export function InvoiceRest({ outlook }: { outlook: InvoiceOutlook }) {
  const t = useT();
  const byDue = outlook.waiting.toSorted((a, b) => (a.dueDate ?? '~').localeCompare(b.dueDate ?? '~'));
  const [first, ...rest] = byDue;
  return (
    <RestPanel title={t('contacts.today')}>
      <div className="ppl-today">
        {first === undefined ? <p className="ppl-today__none">{t('invoices.none.waiting')}</p> : <First w={first} today={outlook.date} />}
        {rest.length === 0 ? null : (
          <section aria-labelledby="ppl-next">
            <h3 id="ppl-next">{t('contacts.today.next')}</h3>
            <ol className="ppl-agenda">{rest.slice(0, NEXT).map((w) => <Next key={w.id} w={w} today={outlook.date} />)}</ol>
          </section>
        )}
      </div>
    </RestPanel>
  );
}

function First({ w, today }: { w: WaitingInvoice; today: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const words = usePaperWords();
  const remind = useRemind();
  const { go, open } = usePlace();
  const doc = useCuadraQuery(queryDefs.invoiceDocument(ws, w.id)).data;
  const contact = useCuadraQuery({ ...queryDefs.contact(ws, w.contact?.id ?? ''), enabled: w.contact !== null }).data;
  const paper = useMemo(() => (doc === undefined ? null : invoicePaper(doc, words)), [doc, words]);
  const { href, onOpen } = open(`facturas/${w.id}`);
  const title = invoiceTitle({ kind: 'invoice', number: w.number }, t);
  const name = w.contact?.name ?? t('invoices.noCustomer');
  return (
    <div className="ppl-first">
      {w.contact === null ? null : <PersonMark id={w.contact.id} name={name} />}
      <a className="ppl-first__name" href={href} onClick={tap(onOpen)}>{name}</a>
      <p className="ppl-first__when" data-late={w.overdue || undefined}>{[title, dueText(w.dueDate, today, t)].filter((x) => x !== null).join(' · ')}</p>
      <div className="ppl-first__sum"><AmountText minor={w.pendingMinor} currency={currency} size="l" neutral animate /></div>
      <PaperSheet paper={paper} label={t('invoices.paper.says', { title, name, amount: money(w.pendingMinor) })} />
      <div className="ppl-first__do">
        <Button variant="filled" icon={Wallet} onClick={() => go(`personas/cobrar?factura=${w.id}`)}>{t('contacts.collect')}</Button>
        {!w.overdue || contact === undefined ? null : <Button variant="secondary" icon={BellRing} onClick={() => remind(contact)}>{t('contacts.remind.short')}</Button>}
      </div>
    </div>
  );
}

function Next({ w, today }: { w: WaitingInvoice; today: string }) {
  const t = useT();
  const currency = useCurrency();
  const { open } = usePlace();
  const { href, onOpen } = open(`facturas/${w.id}`);
  const [day, ...month] = w.dueDate === null ? ['·'] : formatShortDate(w.dueDate, today).split(' ');
  return (
    <li>
      <a className="ui-state" href={href} onClick={tap(onOpen)}>
        <time {...(w.dueDate === null ? {} : { dateTime: w.dueDate })} data-late={w.overdue || undefined}><strong>{day}</strong> {month.join(' ')}</time>
        <span className="ppl-agenda__who">{w.contact?.name ?? t('invoices.noCustomer')}<small>{invoiceTitle({ kind: 'invoice', number: w.number }, t)}</small></span>
        <AmountText minor={w.pendingMinor} currency={currency} neutral />
      </a>
    </li>
  );
}
