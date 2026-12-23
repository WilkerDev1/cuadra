// La factura, la cotización y la nota de crédito como hoja carta. Solo dice lo que el documento trae: ni suma ni inventa.
import { wrapText } from '../../../app/paper/metrics';
import { rule, text, type Mark, type Paper } from '../../../app/paper/paper';
import { formatTaxId, type InvoiceDocument } from '../../../core';
import { formatQuantity } from '../logic/quantity';
import { footers, keep, LEFT, letterhead, MARGIN, RIGHT, stack, table, type Column, type PaperWords } from './sheet';

type Line = InvoiceDocument['lines'][number];

export function invoiceTitle(doc: Pick<InvoiceDocument, 'kind' | 'number'>, t: PaperWords['t']): string {
  const kind = t(`invoices.kind.${doc.kind}`);
  return doc.number === null ? kind : t('invoices.numbered', { kind, number: doc.number });
}

const rateText = (bp: number): string => `${String(bp / 100)} %`;

export function invoicePaper(doc: InvoiceDocument, words: PaperWords): Paper {
  const { t, money, plain, date } = words;
  const pages: Mark[][] = [[]];
  const first = pages[0]!;
  const facts: Array<readonly [string, string]> = [
    [t('invoices.paper.number'), doc.number === null ? t('invoices.paper.draft') : String(doc.number)],
    [t('invoices.paper.date'), date(doc.issueDate)],
  ];
  if (doc.dueDate !== null) facts.push([t(doc.kind === 'quote' ? 'invoices.paper.validUntil' : 'invoices.paper.due'), date(doc.dueDate)]);
  // Sin comprobante, el papel no dice en ningún sitio que lo sea.
  if (doc.fiscal !== null) facts.push([t(doc.fiscal.electronic ? 'invoices.paper.encf' : 'invoices.paper.ncf'), doc.fiscal.number]);
  if (doc.related !== null && doc.related.number !== null) facts.push([t('invoices.paper.corrects'), t('invoices.numbered', { kind: t(`invoices.kind.${doc.related.kind}`), number: doc.related.number })]);
  if (doc.fiscal?.modifies != null) facts.push([t('invoices.paper.modifies'), doc.fiscal.modifies]);
  let y = letterhead(first, doc.issuer, words, { title: t(`invoices.kind.${doc.kind}`), facts });

  first.push(rule(LEFT, RIGHT, y, 1.6, 'ink'));
  y += 24;
  const c = doc.customer;
  first.push(text(LEFT, y, t('invoices.paper.to'), { size: 9, ink: 'soft' }));
  const who = stack(first, LEFT, y + 17, 290, [
    { value: c?.name ?? t('invoices.paper.noCustomer'), size: 12, bold: c !== null, soft: c === null },
    { value: c === null || c.legalName === c.name ? '' : c.legalName },
    { value: c?.taxId == null ? '' : t(`invoices.paper.id.${c.taxId.kind}`, { value: formatTaxId(c.taxId) }) },
    { value: c?.address ?? '' },
    { value: [c?.phone ?? '', c?.email ?? ''].filter((x) => x !== '').join(' · ') },
  ]);
  const owed = doc.kind === 'invoice' && doc.state !== 'draft' && doc.voided === null && doc.paidMinor > 0;
  first.push(text(RIGHT, y, t(doc.voided !== null ? 'invoices.state.voided' : owed ? 'invoices.paper.pending' : 'invoices.paper.total'), { size: 9, ink: 'soft', align: 'end' }));
  first.push(text(RIGHT, y + 21, money(owed ? doc.pendingMinor : doc.totals.totalMinor), { size: 18, bold: true, align: 'end' }));
  y = Math.max(who, y + 34) + 18;

  /** En las hojas que siguen: qué es, de quién y para quién, en un renglón. */
  const opening = (marks: Mark[]): number => {
    marks.push(text(LEFT, MARGIN + 6, doc.issuer.name, { size: 10, bold: true }), text(RIGHT, MARGIN + 6, invoiceTitle(doc, t), { size: 10, align: 'end' }));
    return MARGIN + 34;
  };

  const anyDiscount = doc.lines.some((l) => l.discountMinor > 0);
  const anyTax = doc.lines.some((l) => l.taxId !== null);
  const anyQuantity = doc.lines.some((l) => l.quantityMilli !== 1000);
  const right: Array<Omit<Column<Line>, 'x'>> = [
    ...(anyQuantity ? [{ label: t('invoices.paper.quantity'), width: 46, align: 'end' as const, value: (l: Line) => formatQuantity(l.quantityMilli) }] : []),
    ...(anyQuantity || anyDiscount || anyTax ? [{ label: t('invoices.paper.price'), width: 82, align: 'end' as const, value: (l: Line) => plain(l.unitPriceMinor) }] : []),
    ...(anyDiscount ? [{ label: t('invoices.paper.discount'), width: 70, align: 'end' as const, value: (l: Line) => (l.discountMinor === 0 ? '' : `–${plain(l.discountMinor)}`) }] : []),
    ...(anyTax ? [{ label: t('invoices.paper.tax'), width: 48, align: 'end' as const, value: (l: Line) => (l.rateBp === null ? '' : l.rateBp === 0 ? t('invoices.paper.exempt') : rateText(l.rateBp)) }] : []),
    // Lo que vale la línea sin impuesto: así la columna suma el subtotal menos el descuento.
    { label: t('invoices.paper.amount'), width: 88, align: 'end' as const, value: (l: Line) => plain(l.totalMinor - l.taxMinor) },
  ];
  let edge = RIGHT;
  const placed = right.toReversed().map((col) => {
    const x = edge;
    edge -= col.width;
    return { ...col, x };
  });
  y = table(pages, y, [{ label: t('invoices.paper.description'), x: LEFT, width: edge - LEFT - 6, value: (l) => l.description }, ...placed.toReversed()], doc.lines, opening);

  const { subtotalMinor, discountMinor, totalMinor } = doc.totals;
  const sums: Array<readonly [string, string]> = [];
  if (discountMinor > 0 || doc.taxes.length > 0) sums.push([t('invoices.paper.subtotal'), plain(subtotalMinor)]);
  if (discountMinor > 0) sums.push([t('invoices.paper.discount'), `–${plain(discountMinor)}`]);
  for (const x of doc.taxes) if (x.rateBp > 0) sums.push([t('invoices.paper.taxAt', { name: x.name }), plain(x.amountMinor)]);
  const paid = doc.kind === 'invoice' && doc.paidMinor > 0 && doc.voided === null;
  const notes = wrapText(doc.notes, 250, 9.5);
  const sumsHeight = sums.length * 16 + 40 + (paid ? 38 : 0);
  y = keep(pages, y + 4, Math.max(sumsHeight, doc.notes === '' ? 0 : Math.min(notes.length, 20) * 13), opening);
  const last = pages.at(-1)!;

  if (doc.notes !== '') notes.slice(0, 20).forEach((l, i) => last.push(text(LEFT, y + i * 13, l, { size: 9.5, ink: 'soft' })));

  const X = RIGHT - 210;
  for (const [label, value] of sums) {
    last.push(text(X, y, label, { size: 9.5, ink: 'soft' }), text(RIGHT, y, value, { size: 9.5, align: 'end' }));
    y += 16;
  }
  if (sums.length > 0) {
    last.push(rule(X, RIGHT, y - 8, 0.6, 'ink'));
    y += 8;
  }
  last.push(text(X, y + 2, t('invoices.paper.total'), { size: 12, bold: true }), text(RIGHT, y + 2, money(totalMinor), { size: 12, bold: true, align: 'end' }));
  // La doble raya bajo el total, como en el libro.
  last.push(rule(X, RIGHT, y + 9, 0.8, 'ink'), rule(X, RIGHT, y + 11.5, 0.8, 'ink'));
  y += 30;
  if (paid) {
    last.push(text(X, y, t('invoices.paper.paid'), { size: 9.5, ink: 'soft' }), text(RIGHT, y, plain(doc.paidMinor), { size: 9.5, align: 'end' }));
    last.push(text(X, y + 16, t('invoices.paper.pending'), { size: 9.5, bold: true }), text(RIGHT, y + 16, money(doc.pendingMinor), { size: 9.5, bold: true, align: 'end' }));
  }
  footers(pages, doc.issuer.footer, words);
  return { title: invoiceTitle(doc, t), pages };
}
