// Una factura, cotización o nota de crédito ya emitida: el papel, lo que falta y qué se hace con ella.
import { useMemo } from 'react';
import { useParams } from 'react-router';
import { Ban, BellRing, Copy, FileMinus, FileText, Wallet } from 'lucide-react';
import { EntityHistory } from '../../../app/record/ChangeHistory';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { PaperView } from '../../../app/paper/PaperView';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useToday } from '../../../app/state/day';
import type { InvoiceDetail, InvoiceDocument, IsoDate } from '../../../core';
import { useT } from '../../../i18n';
import { dayDiff, formatDate, formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Detail, DetailData, DetailSection, List, ListItem, PersonMark, Skeleton, tap, type DetailAction, type DetailRow, type MenuItem } from '../../../ui';
import { invoicePath } from '../components/InvoiceRow';
import { PaperActions } from '../components/PaperActions';
import { StateWord } from '../components/StateWord';
import { daysToPay } from '../logic/invoices';
import { dueText } from '../logic/people';
import { invoicePaper, invoiceTitle } from '../paper/invoicePaper';
import { usePaperWords, usePlace, useRemind, useScreenPaperWords } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const ws = useWorkspaceId();
  const { invoiceId = '' } = useParams();
  const q = useCuadraQuery(queryDefs.invoice(ws, invoiceId));
  const doc = useCuadraQuery(queryDefs.invoiceDocument(ws, invoiceId));
  if (q.isError || doc.isError) return <Banner tone="info">{t('contacts.gone')}</Banner>;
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
  const remind = useRemind();
  const contact = useCuadraQuery({ ...queryDefs.contact(ws, i.contact?.id ?? ''), enabled: i.contact !== null }).data;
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
  const born = [...i.invoices, ...i.creditNotes];
  const actions: DetailAction[] = [
    ...(owed ? [{ id: 'collect', label: t('contacts.collect'), icon: Wallet, onSelect: () => go(`personas/cobrar?factura=${i.id}`) }] : []),
    ...(owed && contact !== undefined ? [{ id: 'remind', label: t('contacts.remind.short'), icon: BellRing, onSelect: () => remind(contact) }] : []),
    ...(bills ? [{ id: 'bill', label: t('invoices.bill'), icon: FileText, loading: bill.isPending, onSelect: () => bill.mutate(undefined, toEditor) }] : []),
  ];
  const name = i.contact?.name ?? t('invoices.noCustomer');
  const meta = [
    owed && i.paidMinor > 0 ? t('invoices.of', { amount: money(i.totalMinor) }) : null,
    owed ? dueText(i.dueDate, today, t) : null,
    i.paidDate === null ? null : t('invoices.took', { n: daysToPay(i)! }),
  ].filter((x) => x !== null);
  const paperAt = open(`facturas/${i.id}/papel`);
  return (
    <Detail
      {...(i.contact === null ? {} : { face: <PersonMark id={i.contact.id} name={name} size="lg" /> })}
      kind={<StateWord state={i.state} kind={i.kind} />}
      code={title}
      title={name}
      amount={<AmountText minor={owed ? i.pendingMinor : i.totalMinor} currency={currency} size="l" neutral animate voided={!live} />}
      {...(meta.length === 0 ? {} : { meta: meta.join(' · ') })}
      actions={actions}
      more={more}
      {...(i.kind === 'invoice' && live ? { media: <Path i={i} today={today} /> } : {})}
    >
      <div className="ppl-inpaper">
        <a href={paperAt.href} onClick={tap(paperAt.onOpen)} aria-label={t('invoices.see')}>
          <PaperView paper={onScreen} label={t('invoices.paper.says', { title, name, amount: money(i.totalMinor) })} />
        </a>
        <PaperActions paper={paper} variant="secondary" />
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
              <ListItem key={x.id} title={invoiceTitle(x, t)} meta={x.status === 'draft' ? t('invoices.state.draft') : formatShortDate(x.issueDate, today)} voided={x.status === 'voided'} trailing={<AmountText minor={x.totalMinor} currency={currency} neutral />} {...open(invoicePath({ id: x.id, state: x.status === 'draft' ? 'draft' : 'open' }))} />
            ))}
          </List>
        </DetailSection>
      )}
      <EntityHistory entityType="invoice" id={i.id} />
    </Detail>
  );
}

/** Su camino: el día que se dio, el que vence y hasta dónde va. Lo que se pasó de la fecha, en ámbar. */
function Path({ i, today }: { i: InvoiceDetail; today: IsoDate }) {
  const t = useT();
  const end = i.paidDate ?? today;
  const due = i.dueDate ?? end;
  const days = (from: IsoDate, to: IsoDate) => Math.max(dayDiff(to, from), 0);
  const [first, second] = due < end ? [due, end] : [end, due];
  const stops = [
    { id: 'issued', label: t('invoices.path.issued'), date: i.issueDate },
    ...(i.dueDate === null ? [] : [{ id: 'due', label: t(due < end ? 'invoices.path.wasDue' : 'invoices.path.due'), date: i.dueDate }]),
    ...(i.paidDate === null && i.state !== 'overdue' && i.dueDate !== null ? [] : [{ id: 'end', label: t(i.paidDate === null ? 'invoices.path.today' : 'invoices.path.paid'), date: end }]),
  ].sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  return (
    <div className="ppl-path">
      <div className="ppl-path__line" aria-hidden="true">
        <span data-part="gone" style={{ flexGrow: Math.max(days(i.issueDate, first), 0.5) }} />
        {first === second ? null : <span data-part={due < end ? 'late' : 'left'} style={{ flexGrow: days(first, second) }} />}
      </div>
      <dl>
        {stops.map((s) => (
          <div key={s.id} data-stop={s.id}><dt>{s.label}</dt><dd>{formatShortDate(s.date, today)}</dd></div>
        ))}
      </dl>
    </div>
  );
}
