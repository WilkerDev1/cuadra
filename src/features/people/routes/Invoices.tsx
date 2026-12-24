// Facturas: lo que falta por cobrar, cuánto lleva esperando cada papel y los papeles. Primero lo que hay que hacer; en ancho,
// con su ficha al lado o, sin ninguna elegida, la que toca cobrar. La tabla del contador es la misma lista (`?vista=tabla`).
import { useDeferredValue, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { FileText, List as ListIcon, ReceiptText, Search, Table2 } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useOpenCard } from '../../../app/registry/open';
import { useListKeys } from '../../../app/state/useListKeys';
import type { InvoiceSummary, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, ButtonGroup, Chip, EmptyState, FEW, IconButton, Input, PageHeader, Pieces, Skeleton, SplitButton } from '../../../ui';
import { Group } from '../components/Group';
import { InvoiceHead } from '../components/InvoiceHead';
import { InvoicePiece, StartInvoices } from '../components/InvoicePiece';
import { InvoiceRest } from '../components/InvoiceRest';
import { InvoiceRow, invoicePath } from '../components/InvoiceRow';
import { InvoiceExport, InvoiceTable } from '../components/InvoiceTable';
import { filterOf, groupInvoices, INVOICE_VIEWS, viewOf, type InvoiceView } from '../logic/invoices';
import { usePlace } from '../use';
import '../people.css';

/** Con menos, se ven todas de un vistazo. */
const SEARCH_FROM = 9;

export function Component() {
  const t = useT();
  const { go } = usePlace();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const [params, setParams] = useSearchParams();
  const person = params.get('persona');
  const view = viewOf(params.get('ver'));
  const quotes = view === 'quotes';
  const table = params.get('vista') === 'tabla';
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const own = person === null ? {} : { contactId: person };
  const outlook = useCuadraQuery(queryDefs.invoiceOutlook(ws, own));
  const since = outlook.data?.paid.since ?? null;
  // Lo primero, de todo: con pocas van en su pieza y sin ninguna se empieza.
  const all = useCuadraQuery(queryDefs.invoices(ws, { ...own, limit: FEW }));
  const q = useCuadraQuery({ ...queryDefs.invoices(ws, { ...own, ...filterOf(view, since), ...(query === '' ? {} : { text: query }) }), keepPrevious: true });
  const contact = useCuadraQuery({ ...queryDefs.contact(ws, person ?? ''), enabled: person !== null }).data;
  const opened = useOpenCard('facturas');
  const groups = useMemo(() => groupInvoices(q.data?.items ?? []), [q.data]);
  const rows = new Map(groups.flatMap((g) => g.items).map((i) => [i.id, i]));
  const keys = useListKeys({ rows: [...rows.keys()], ...(opened === null ? {} : { onMove: (id: string) => go(invoicePath(rows.get(id)!), true) }) });

  const set = (patch: Record<string, string | null>) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        for (const [k, v] of Object.entries(patch)) {
          if (v === null) out.delete(k);
          else out.set(k, v);
        }
        return out;
      },
      { replace: true },
    );
  const look = (next: InvoiceView) => set({ ver: INVOICE_VIEWS[next] });
  const failed = [all, q, outlook].filter((x) => x.isError);
  if (failed.length > 0) return <><PageHeader title={t('invoices.title')} /><Banner tone="error" action={<Button onClick={() => void Promise.all(failed.map((x) => x.refetch()))}>{t('contacts.retry')}</Button>}>{t('invoices.error')}</Banner></>;
  if (q.data === undefined || all.data === undefined || outlook.data === undefined) return <><PageHeader title={t('invoices.title')} /><Skeleton rows={6} /></>;
  // En blanco, lo que se crea va en el sitio y no dos veces: sin botón en la barra.
  if (all.data.count === 0 && person === null) return <div className="ppl"><PageHeader title={t('invoices.title')} /><StartInvoices /></div>;
  if (all.data.count <= FEW && person === null && view === 'all' && !table) {
    const papers = all.data.items;
    return (
      <div className="ppl">
        <PageHeader title={t('invoices.title')} />
        {/* Con una sola, lo que falta es ella. */}
        {papers.length < 2 || outlook.data.pendingMinor === 0 ? null : <InvoiceHead outlook={outlook.data} />}
        <Pieces label={t('invoices.title')}>{papers.map((i) => <InvoicePiece key={i.id} i={i} alone={papers.length === 1} />)}</Pieces>
        <Begin person={null} />
      </div>
    );
  }
  const { items, count, totals } = q.data;
  /** Lo que suma el grupo que se pidió: la cifra de la cabecera. */
  const sum: Partial<Record<InvoiceView, Minor>> = { overdue: totals.pendingMinor, onTime: totals.pendingMinor, paid: totals.billedMinor };
  const row = (i: InvoiceSummary, place?: Parameters<typeof InvoiceRow>[0]['place']) => <InvoiceRow key={i.id} i={i} selected={opened === i.id} {...(place === undefined ? {} : { place })} />;
  return (
    <div className="ppl">
      <PageHeader
        title={t('invoices.title')}
        actions={<>{table ? <InvoiceExport items={items} quotes={quotes} /> : null}<IconButton icon={table ? ListIcon : Table2} label={t(table ? 'contacts.table.off' : 'contacts.table')} onClick={() => set({ vista: table ? null : 'tabla' })} /></>}
      />
      {quotes || table || outlook.data.waiting.length + outlook.data.paid.count === 0 ? null : <InvoiceHead outlook={outlook.data} view={view} onView={look} />}
      <div className="ppl-bar ppl-bar--find">
        <ButtonGroup label={t('invoices.view')} value={quotes ? 'quotes' : 'all'} options={(['all', 'quotes'] as const).map((v) => ({ value: v, label: t(`invoices.view.${v}`) }))} onChange={look} />
        {person === null ? null : <Chip variant="filter" value={contact?.name ?? '…'} onRemove={() => set({ persona: null })}>{t('invoices.customer')}</Chip>}
        {all.data.count < SEARCH_FROM ? null : <Input type="search" className="ppl-search" aria-label={t('invoices.search')} placeholder={t('invoices.search')} value={text} suffix={<Search aria-hidden="true" />} onChange={(e) => setText(e.currentTarget.value)} />}
        <Begin person={person} quotes={quotes} />
      </div>
      <div ref={keys.ref}>
        {count === 0 ? (
          <EmptyState message={query === '' ? t(`invoices.none.${view}`) : t('invoices.none.search', { text: query })} {...(view === 'all' || quotes ? {} : { action: <Button onClick={() => look('all')}>{t('invoices.all')}</Button> })} />
        ) : table ? (
          <InvoiceTable items={items} totals={totals} quotes={quotes} selected={opened} />
        ) : (
          groups.map((g) => (
            <Group key={g.id} title={t(`invoices.group.${g.id}`)} items={g.items} render={row} {...(query !== '' || sum[view] === undefined ? {} : { total: <AmountText minor={sum[view]} currency={currency} size="table" neutral /> })} />
          ))
        )}
      </div>
      {table ? null : <InvoiceRest outlook={outlook.data} />}
    </div>
  );
}

/** Hacer un papel, en un solo sitio: lo que se está mirando a la vista y lo otro en su flecha. */
function Begin({ person, quotes = false }: { person: string | null; quotes?: boolean }) {
  const t = useT();
  const { go } = usePlace();
  const start = (quote: boolean) => {
    const q = new URLSearchParams({ ...(quote ? { tipo: 'cotizacion' } : {}), ...(person === null ? {} : { persona: person }) }).toString();
    go(`facturas/nueva${q === '' ? '' : `?${q}`}`);
  };
  const [main, other] = [
    { id: 'invoice', label: t('invoices.create'), icon: ReceiptText, onSelect: () => start(false) },
    { id: 'quote', label: t('invoices.newQuote'), icon: FileText, onSelect: () => start(true) },
  ].sort((a) => ((a.id === 'quote') === quotes ? -1 : 1)) as [{ id: string; label: string; icon: typeof FileText; onSelect: () => void }, { id: string; label: string; icon: typeof FileText; onSelect: () => void }];
  return <SplitButton className="ppl-begin" icon={main.icon} menuLabel={t('invoices.new.more')} items={[other]} onClick={main.onSelect}>{main.label}</SplitButton>;
}
