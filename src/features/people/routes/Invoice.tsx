// Una factura, cotización o nota de crédito ya emitida: el papel, lo que falta y qué se hace con ella.
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { ArrowLeft, Ban, Copy, Ellipsis, FileMinus, FileText, Wallet } from 'lucide-react';
import { EntityHistory } from '../../../app/record/ChangeHistory';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PaperView } from '../../../app/paper/PaperView';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useToday } from '../../../app/state/day';
import type { InvoiceDetail, InvoiceDocument } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Button, DetailData, DetailSection, IconButton, List, ListItem, Menu, PageHeader, Skeleton, type DetailRow, type MenuItem } from '../../../ui';
import { PaperActions } from '../components/PaperActions';
import { StateWord } from '../components/StateWord';
import { dueText } from '../logic/people';
import { invoicePaper, invoiceTitle } from '../paper/invoicePaper';
import { usePaperWords, usePlace, useScreenPaperWords } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { invoiceId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.invoice(ws, invoiceId));
  const doc = useCuadraQuery(queryDefs.invoiceDocument(ws, invoiceId));
  if (q.isError || doc.isError) return <><PageHeader title={t('invoices.kind.invoice')} /><Banner tone="info">{t('contacts.gone')}</Banner></>;
  return q.data === undefined || doc.data === undefined ? <Skeleton rows={8} /> : <Document i={q.data} doc={doc.data} />;
}

function Document({ i, doc }: { i: InvoiceDetail; doc: InvoiceDocument }) {
  const t = useT();
  const ws = useWorkspaceId();
  const today = useToday();
  const { go, open } = usePlace();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const words = usePaperWords();
  const paper = useMemo(() => invoicePaper(doc, words), [doc, words]);
  const seen = useScreenPaperWords();
  const onScreen = useMemo(() => invoicePaper(doc, seen), [doc, seen]);
  const title = invoiceTitle(i, t);
  const live = i.status === 'issued';
  const owed = i.kind === 'invoice' && live && i.pendingMinor > 0;

  const toEditor = { onSuccess: (r: { value: InvoiceDetail }) => go(`facturas/${r.value.id}/editar`) };
  const bill = useCuadraMutation((c) => c.invoices.fromQuote(i.id));
  const copy = useCuadraMutation((c) => c.invoices.duplicate(i.id));
  const credit = useCuadraMutation((c) => c.invoices.creditNote(i.id));
  const more: MenuItem[] = [
    { id: 'copy', label: t('invoices.duplicate'), icon: Copy, onSelect: () => copy.mutate(undefined, toEditor) },
    ...(i.kind === 'invoice' && live ? [{ id: 'credit', label: t('invoices.credit'), icon: FileMinus, onSelect: () => credit.mutate(undefined, toEditor) }] : []),
    ...(live ? [{ id: 'void', label: t('invoices.void'), icon: Ban, tone: 'danger' as const, onSelect: () => go(`facturas/${i.id}/anular`) }] : []),
  ];
  const facts: DetailRow[] = [
    ...(i.contact === null ? [] : [{ id: 'who', label: t('invoices.customer'), value: i.contact.name, href: hrefOf(hrefFor({ type: 'contact', id: i.contact.id }, ws)) }]),
    ...(i.dueDate === null ? [] : [{ id: 'due', label: t(i.kind === 'quote' ? 'invoices.paper.validUntil' : 'invoices.paper.due'), value: formatDate(i.dueDate) }]),
    ...(i.quote === null ? [] : [{ id: 'quote', label: t('invoices.fromQuote'), value: invoiceTitle(i.quote, t), href: hrefOf(hrefFor({ type: 'invoice', id: i.quote.id }, ws)) }]),
    ...(i.related === null ? [] : [{ id: 'related', label: t('invoices.paper.corrects'), value: invoiceTitle(i.related, t), href: hrefOf(hrefFor({ type: 'invoice', id: i.related.id }, ws)) }]),
    ...(i.voidedAt === null ? [] : [{ id: 'void', label: t('invoices.voidReason'), value: i.voidReason ?? '' }]),
  ];
  // Con la factura anulada, la cotización se puede facturar otra vez.
  const bills = i.kind === 'quote' && live && i.invoices.every((x) => x.status === 'voided');
  /** Con otra cosa que hacer antes, el papel es lo segundo. */
  const principal = owed || bills;
  const born = [...i.invoices, ...i.creditNotes];
  return (
    <div className="ppl-doc">
      <PageHeader lead={<IconButton className="ppl-back" icon={ArrowLeft} label={t('invoices.back')} onClick={() => go('facturas')} />} title={title} actions={<Menu label={t('ui.detail.more')} icon={Ellipsis} items={more} />} />
      <div className="ppl-doc__grid">
        <section className="ppl-doc__side" aria-label={t('invoices.state')}>
          <div className="ppl-doc__sum">
            <StateWord state={i.state} kind={i.kind} />
            <AmountText minor={owed || i.state === 'paid' ? i.pendingMinor : i.totalMinor} currency={currency} size="l" neutral animate voided={!live} />
            <p>{[owed && i.paidMinor > 0 ? t('invoices.of', { amount: money(i.totalMinor) }) : null, owed ? dueText(i.dueDate, today, t) : null, i.state === 'paid' ? t('invoices.wasFor', { amount: money(i.totalMinor) }) : null].filter((x) => x !== null).join(' · ')}</p>
          </div>
          <div className="ppl-doc__do">
            {owed ? <Button variant="filled" size="lg" icon={Wallet} onClick={() => go(`personas/cobrar?factura=${i.id}`)}>{t('contacts.collect')}</Button> : null}
            {bills ? <Button variant="filled" size="lg" icon={FileText} loading={bill.isPending} onClick={() => bill.mutate(undefined, toEditor)}>{t('invoices.bill')}</Button> : null}
            <PaperActions paper={paper} variant={principal ? 'secondary' : 'filled'} />
          </div>
          {i.payments.length === 0 ? null : (
            <DetailSection title={t('invoices.payments')}>
              <List label={t('invoices.payments')}>
                {i.payments.map((p) => (
                  <ListItem
                    key={p.entryId}
                    title={p.creditNote === null ? t('invoices.payment') : invoiceTitle(p.creditNote, t)}
                    meta={formatShortDate(p.date, today)}
                    trailing={<AmountText minor={p.amountMinor} currency={currency} neutral />}
                    {...(p.creditNote !== null ? open(`facturas/${p.creditNote.id}`) : p.transactionId !== null ? open(`movimientos/${p.transactionId}`) : {})}
                  />
                ))}
              </List>
            </DetailSection>
          )}
          <DetailData rows={facts} label={t('contacts.facts')} />
          {born.length === 0 ? null : (
            <DetailSection title={t(i.kind === 'quote' ? 'invoices.title' : 'invoices.credits')}>
              <List label={t('invoices.credits')}>
                {born.map((x) => (
                  <ListItem key={x.id} title={invoiceTitle(x, t)} meta={x.status === 'draft' ? t('invoices.state.draft') : formatShortDate(x.issueDate, today)} voided={x.status === 'voided'} trailing={<AmountText minor={x.totalMinor} currency={currency} neutral />} {...open(x.status === 'draft' ? `facturas/${x.id}/editar` : `facturas/${x.id}`)} />
                ))}
              </List>
            </DetailSection>
          )}
          <EntityHistory entityType="invoice" id={i.id} />
        </section>
        <div className="ppl-doc__paper">
          <PaperView paper={onScreen} label={t('invoices.paper.says', { title, name: i.contact?.name ?? t('invoices.noCustomer'), amount: money(i.totalMinor) })} />
        </div>
      </div>
    </div>
  );
}
