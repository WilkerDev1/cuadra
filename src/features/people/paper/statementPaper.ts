// El estado de cuenta de una persona como hoja carta: cuánto falta, de qué, y cómo se llegó ahí.
import { rule, text, type Mark, type Paper } from '../../../app/paper/paper';
import { formatTaxId, type ContactStatement } from '../../../core';
import { statementLabel } from '../logic/people';
import { footers, LEFT, letterhead, MARGIN, RIGHT, stack, table, type PaperWords } from './sheet';

export function statementPaper(s: ContactStatement, words: PaperWords): Paper {
  const { t, money, plain, date } = words;
  const pages: Mark[][] = [[]];
  const first = pages[0]!;
  const title = t('contacts.statement.short');
  const facts: Array<readonly [string, string]> = [[t('contacts.paper.until'), date(s.to)]];
  if (s.from !== null) facts.unshift([t('contacts.paper.from'), date(s.from)]);
  let y = letterhead(first, s.issuer, words, { title, facts });
  first.push(rule(LEFT, RIGHT, y, 1.6, 'ink'));
  y += 24;
  first.push(text(LEFT, y, t('contacts.paper.who'), { size: 9, ink: 'soft' }));
  const c = s.contact;
  const who = stack(first, LEFT, y + 17, 290, [
    { value: c.name, size: 12, bold: true, soft: false },
    { value: c.legalName === c.name ? '' : c.legalName },
    { value: c.taxId === null ? '' : t(`invoices.paper.id.${c.taxId.kind}`, { value: formatTaxId(c.taxId) }) },
    { value: c.phone },
  ]);
  const total = s.closingMinor < 0 ? 'credit' : s.side === 'owed' ? 'owed' : 'owe';
  first.push(text(RIGHT, y, t(`contacts.paper.${total}`), { size: 9, ink: 'soft', align: 'end' }));
  first.push(text(RIGHT, y + 21, money(Math.abs(s.closingMinor)), { size: 18, bold: true, align: 'end' }));
  y = Math.max(who, y + 34) + 18;

  const opening = (marks: Mark[]): number => {
    marks.push(text(LEFT, MARGIN + 6, c.name, { size: 10, bold: true }), text(RIGHT, MARGIN + 6, title, { size: 10, align: 'end' }));
    return MARGIN + 34;
  };
  type Row = { date: string; what: string; charge: string; payment: string; balance: string };
  const rows: Row[] = [
    ...(s.openingMinor === 0 ? [] : [{ date: s.from === null ? '' : date(s.from), what: t('contacts.paper.opening'), charge: '', payment: '', balance: plain(s.openingMinor) }]),
    ...s.lines.map((l) => ({ date: date(l.date), what: statementLabel(l, t), charge: l.chargeMinor === 0 ? '' : plain(l.chargeMinor), payment: l.paymentMinor === 0 ? '' : plain(l.paymentMinor), balance: plain(l.balanceMinor) })),
  ];
  y = table<Row>(
    pages, y,
    [
      { label: t('contacts.paper.date'), x: LEFT, width: 70, value: (r) => r.date },
      { label: t('contacts.paper.what'), x: LEFT + 74, width: 188, value: (r) => r.what },
      { label: t('contacts.paper.charges'), x: RIGHT - 168, width: 82, align: 'end', value: (r) => r.charge },
      { label: t('contacts.paper.payments'), x: RIGHT - 84, width: 82, align: 'end', value: (r) => r.payment },
      { label: t('contacts.paper.balance'), x: RIGHT, width: 82, align: 'end', value: (r) => r.balance },
    ],
    rows, opening,
  );
  const last = pages.at(-1)!;
  last.push(rule(RIGHT - 150, RIGHT, y - 11, 0.8, 'ink'), rule(RIGHT - 150, RIGHT, y - 8.5, 0.8, 'ink'));
  footers(pages, s.issuer.footer, words);
  return { title: t('contacts.statement.title', { name: c.name }), pages };
}
