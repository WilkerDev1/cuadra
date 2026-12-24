// La tabla de quien lleva la contabilidad: cada papel con su comprobante, sus fechas y sus cifras. Se ordena por cualquier
// columna y se exporta con lo que haya filtrado o escrito en el buscador.
import { useState } from 'react';
import { useCurrency, useWorkspace } from '../../../app/data/hooks';
import { ExportButton, type ExportSource } from '../../../app/data/ExportButton';
import { useToday } from '../../../app/state/day';
import type { InvoicePage, InvoiceSummary, IsoDate, Minor, Sheet } from '../../../core';
import { t as tGlobal, useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, cx, sortRows, Table, type TableColumn, type TableSort } from '../../../ui';
import { invoiceTitle } from '../paper/invoicePaper';
import { linkIn, usePlace } from '../use';
import { invoicePath } from './InvoiceRow';
import { StateWord, stateText } from './StateWord';

export function invoiceSheet(items: readonly InvoiceSummary[], quotes: boolean, currency: Sheet['currency']): Sheet {
  const t = tGlobal;
  const col = (key: string, header: string, type: 'text' | 'money' | 'date' | 'number', width: number) => ({ key, header, type, width });
  return {
    name: t(quotes ? 'invoices.view.quotes' : 'invoices.title'),
    ...(currency === undefined ? {} : { currency }),
    columns: [
      col('number', t('invoices.paper.number'), 'text', 24), col('ncf', t('invoices.paper.ncf'), 'text', 18), col('who', t('invoices.customer'), 'text', 32),
      col('what', t('invoices.col.what'), 'text', 36), col('date', t('contacts.date'), 'date', 12), col('due', t(quotes ? 'invoices.paper.validUntil' : 'contacts.col.due'), 'date', 12),
      col('state', t('invoices.col.state'), 'text', 16), col('tax', t('invoices.col.tax'), 'money', 14), col('total', t('invoices.paper.total'), 'money', 16),
      ...(quotes ? [] : [col('left', t('invoices.paper.pending'), 'money', 16), col('paid', t('invoices.col.paidOn'), 'date', 12)]),
    ],
    // Una nota de crédito resta, como en la tabla.
    rows: items.map((i) => [invoiceTitle(i, t), i.fiscalNumber ?? '', i.contact?.name ?? '', i.description, i.issueDate, i.dueDate, stateText(i, t), i.kind === 'credit_note' ? -i.taxMinor : i.taxMinor, i.kind === 'credit_note' ? -i.totalMinor : i.totalMinor, ...(quotes ? [] : [i.pendingMinor, i.paidDate])]),
  };
}

export function InvoiceExport({ items, quotes }: { items: readonly InvoiceSummary[]; quotes: boolean }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { data: workspace } = useWorkspace();
  const source: ExportSource = { name: `${t(quotes ? 'invoices.table.quotes' : 'invoices.table.file', { space: workspace?.name ?? '' })} ${today}`, sheets: () => Promise.resolve([invoiceSheet(items, quotes, currency)]) };
  return <ExportButton source={source} disabled={items.length === 0} />;
}

export function InvoiceTable({ items, totals, quotes, selected }: { items: readonly InvoiceSummary[]; totals: InvoicePage['totals']; quotes: boolean; selected: string | null }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { go, open } = usePlace();
  const [sort, setSort] = useState<TableSort | null>(null);
  const money = (minor: Minor, voided = false) => (minor === 0 ? '' : <AmountText minor={minor} currency={currency} size="table" neutral symbol={false} voided={voided} />);
  const day = (iso: IsoDate | null) => (iso === null ? '' : formatShortDate(iso, today));
  const columns: TableColumn<InvoiceSummary>[] = [
    { key: 'number', header: t('invoices.paper.number'), sortBy: (i) => i.number, render: (i) => <a className="ppl-link truncate" {...linkIn(open(invoicePath(i)))}>{invoiceTitle(i, t)}</a> },
    { key: 'who', header: t('invoices.customer'), grow: true, footer: t('contacts.table.total'), sortBy: (i) => i.contact?.name ?? null, render: (i) => <span className="truncate">{i.contact?.name ?? t('invoices.noCustomer')}</span> },
    { key: 'ncf', header: t('invoices.paper.ncf'), sortBy: (i) => i.fiscalNumber, render: (i) => <span className="num">{i.fiscalNumber}</span> },
    { key: 'date', header: t('contacts.date'), sortBy: (i) => i.issueDate, render: (i) => day(i.issueDate) },
    { key: 'due', header: t(quotes ? 'invoices.paper.validUntil' : 'contacts.col.due'), sortBy: (i) => i.dueDate, render: (i) => <span className={cx(i.state === 'overdue' && 'ppl-late')}>{day(i.dueDate)}</span> },
    { key: 'state', header: t('invoices.col.state'), sortBy: (i) => stateText(i, t), render: (i) => <StateWord state={i.state} kind={i.kind} /> },
    // Una nota de crédito resta: el pie es lo facturado de verdad, el mismo del núcleo.
    { key: 'total', header: t('invoices.paper.total'), align: 'end', numeric: true, sortBy: (i) => i.totalMinor, render: (i) => money(i.kind === 'credit_note' ? -i.totalMinor : i.totalMinor, i.state === 'voided'), ...(quotes ? {} : { footer: money(totals.billedMinor) }) },
    ...(quotes ? [] : [{ key: 'left', header: t('invoices.paper.pending'), align: 'end' as const, numeric: true, sortBy: (i: InvoiceSummary) => i.pendingMinor || null, render: (i: InvoiceSummary) => money(i.pendingMinor), footer: money(totals.pendingMinor) }]),
  ];
  return <Table className="ppl-table" variant="summary" caption={t(quotes ? 'invoices.view.quotes' : 'invoices.title')} columns={columns} rows={sortRows(items, columns, sort)} rowKey={(i) => i.id} isVoided={(i) => i.state === 'voided'} selectedKey={selected} sort={sort} onSort={setSort} footer={!quotes} onRowClick={(i) => go(invoicePath(i))} />;
}
