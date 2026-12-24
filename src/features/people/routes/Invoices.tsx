// Facturas y cotizaciones. Arriba, lo que falta por cobrar de lo facturado; debajo, los papeles.
import { useDeferredValue, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FileText, Search } from 'lucide-react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { useRoom } from '../../../app/state/useRoom';
import type { InvoiceFilter, InvoiceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Button, ButtonGroup, Chip, cx, EmptyState, FEW, HeroAmount, Input, PageHeader, Pieces, Skeleton, Table, type TableColumn } from '../../../ui';
import { InvoiceList, invoicePath } from '../components/InvoiceList';
import { InvoicePiece, StartInvoices } from '../components/InvoicePiece';
import { StateWord } from '../components/StateWord';
import { invoiceTitle } from '../paper/invoicePaper';
import { linkIn, TABLE_REM, usePlace } from '../use';
import '../people.css';

const VIEWS = { all: { kinds: ['invoice', 'credit_note'] }, pending: { kinds: ['invoice'], states: ['open', 'partial', 'overdue'] }, quotes: { kinds: ['quote'] } } as const satisfies Record<string, InvoiceFilter>;
type View = keyof typeof VIEWS;
const PAGE = 100;
/** Con menos, se ven todas de un vistazo. */
const SEARCH_FROM = 9;

export function Component() {
  const t = useT();
  const { go, open } = usePlace();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const [room, wide] = useRoom(TABLE_REM);
  const [params, setParams] = useSearchParams();
  const person = params.get('persona');
  const view: View = params.get('ver') === 'pendientes' ? 'pending' : params.get('ver') === 'cotizaciones' ? 'quotes' : 'all';
  const [text, setText] = useState('');
  const [limit, setLimit] = useState(PAGE);
  const query = useDeferredValue(text.trim());
  const own = person === null ? {} : { contactId: person };
  const all = useCuadraQuery(queryDefs.invoices(ws, { ...own, limit: FEW }));
  const q = useCuadraQuery({ ...queryDefs.invoices(ws, { ...own, ...VIEWS[view], limit, ...(query === '' ? {} : { text: query }) }), keepPrevious: true });
  const contact = useCuadraQuery({ ...queryDefs.contact(ws, person ?? ''), enabled: person !== null }).data;
  const keys = useListKeys({ rows: q.data?.items.map((i) => i.id) ?? [] });
  const set = (patch: { ver?: string | null; persona?: null }) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) if (v === null || v === undefined) out.delete(k);
        else out.set(k, v);
        return out;
      },
      { replace: true },
    );
  const withPerson = person === null ? '' : `persona=${person}`;
  const start = (more: string) => go(`facturas/nueva${more === '' && withPerson === '' ? '' : `?${[more, withPerson].filter((x) => x !== '').join('&')}`}`);
  const quote = { id: 'quote', label: t('invoices.newQuote'), icon: FileText, onSelect: () => start('tipo=cotizacion') };
  const create = { label: t('invoices.create'), icon: FileText, onSelect: () => start(''), more: [quote], moreLabel: t('invoices.new.more') };
  const header = <PageHeader title={t('invoices.title')} create={create} />;
  if (q.isError) return <>{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('contacts.retry')}</Button>}>{t('invoices.error')}</Banner></>;
  if (q.data === undefined || all.data === undefined) return <><PageHeader title={t('invoices.title')} /><Skeleton rows={6} /></>;
  if (all.data.count === 0 && person === null) {
    return (
      <div className="ppl">
        <PageHeader title={t('invoices.title')} />
        {/* En blanco, lo que se crea va en el sitio y no dos veces: sin botón en la cabecera. */}
        <StartInvoices />
      </div>
    );
  }
  if (all.data.count <= FEW && person === null && view === 'all') {
    const papers = all.data.items;
    const { pendingMinor, overdueMinor } = all.data.totals;
    return (
      <div className="ppl">
        {header}
        {/* Con una sola, lo que falta es ella. */}
        {papers.length < 2 || pendingMinor === 0 ? null : <HeroAmount label={t('invoices.pending')} minor={pendingMinor} currency={currency} {...(overdueMinor > 0 ? { meta: t('contacts.overdue', { amount: money(overdueMinor) }) } : {})} />}
        <Pieces label={t('invoices.title')}>{papers.map((i) => <InvoicePiece key={i.id} i={i} alone={papers.length === 1} />)}</Pieces>
      </div>
    );
  }
  const { items, count } = q.data;
  const { pendingMinor, overdueMinor } = all.data.totals;
  const columns: TableColumn<InvoiceSummary>[] = [
    { key: 'number', header: t('invoices.paper.number'), width: '11rem', render: (i) => <a className="ppl-link truncate" {...linkIn(open(invoicePath(i)))}>{invoiceTitle(i, t)}</a> },
    { key: 'who', header: t('invoices.customer'), grow: true, render: (i) => <span className="truncate">{i.contact?.name ?? t('invoices.noCustomer')}</span> },
    { key: 'date', header: t('contacts.date'), width: '7rem', render: (i) => formatShortDate(i.issueDate, today) },
    { key: 'due', header: t('contacts.col.due'), width: '7rem', render: (i) => (i.dueDate === null ? '' : <span className={cx(i.state === 'overdue' && 'ppl-late')}>{formatShortDate(i.dueDate, today)}</span>) },
    { key: 'state', header: t('invoices.col.state'), width: '9rem', render: (i) => <StateWord state={i.state} kind={i.kind} /> },
    { key: 'total', header: t('invoices.paper.total'), align: 'end', numeric: true, render: (i) => <AmountText minor={i.totalMinor} currency={currency} size="table" neutral voided={i.state === 'voided'} /> },
    ...(view === 'quotes' ? [] : [{ key: 'left', header: t('invoices.paper.pending'), align: 'end' as const, numeric: true, render: (i: InvoiceSummary) => (i.pendingMinor > 0 ? <AmountText minor={i.pendingMinor} currency={currency} size="table" neutral /> : '') }]),
  ];
  return (
    <div className="ppl" ref={room}>
      {header}
      <HeroAmount label={t('invoices.pending')} minor={pendingMinor} currency={currency} {...(overdueMinor > 0 ? { meta: t('contacts.overdue', { amount: money(overdueMinor) }) } : {})} />
      <div className="ppl-bar">
        <ButtonGroup
          label={t('invoices.view')} value={view}
          options={(['all', 'pending', 'quotes'] as const).map((v) => ({ value: v, label: t(`invoices.view.${v}`) }))}
          onChange={(v) => set({ ver: v === 'pending' ? 'pendientes' : v === 'quotes' ? 'cotizaciones' : null })}
        />
        {person === null ? null : <Chip variant="filter" value={contact?.name ?? '…'} onRemove={() => set({ persona: null })}>{t('invoices.customer')}</Chip>}
        {all.data.count < SEARCH_FROM ? null : <Input type="search" className="ppl-search" aria-label={t('invoices.search')} placeholder={t('invoices.search')} value={text} suffix={<Search aria-hidden="true" />} onChange={(e) => { setText(e.currentTarget.value); setLimit(PAGE); }} />}
      </div>
      <div ref={keys.ref}>
        {items.length === 0 ? (
          <EmptyState message={query === '' ? t(`invoices.none.${view}`) : t('invoices.none.search', { text: query })} />
        ) : wide ? (
          <Table variant="summary" caption={t('invoices.title')} columns={columns} rows={items} rowKey={(i) => i.id} isVoided={(i) => i.state === 'voided'} scroll={false} onRowClick={(i) => go(invoicePath(i))} />
        ) : (
          <InvoiceList items={items} currency={currency} label={t('invoices.title')} />
        )}
      </div>
      {items.length >= count ? null : <Button className="ppl-more" variant="ghost" onClick={() => setLimit(limit + PAGE)}>{t('invoices.moreRows', { n: count - items.length })}</Button>}
    </div>
  );
}
