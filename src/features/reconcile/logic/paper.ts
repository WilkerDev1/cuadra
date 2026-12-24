// Una conciliación terminada, para guardarla con el estado de cuenta: hasta qué fecha, con qué saldo y con qué se hizo.
// La hoja impresa y la de cálculo dicen lo mismo.
import { rule, text, type Mark, type Paper } from '../../../app/paper/paper';
import { footers, LEFT, letterhead, MARGIN, RIGHT, table, type PaperWords } from '../../../app/paper/sheet';
import type { Currency, IsoDate, Issuer, Minor, Sheet, StatementLineView, StatementView } from '../../../core';
import type { TFunction } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { stated } from './desk';

export interface DoneRow {
  date: IsoDate;
  /** Lo que dice el banco. En lo marcado a mano no hay línea. */
  bank: string;
  /** Cómo está en el libro o, si quedó fuera, por qué. */
  book: string;
  amountMinor: Minor;
}
export type DoneGroup = { id: 'pairs' | 'byHand' | 'ignored'; rows: DoneRow[] };

export function doneGroups(v: Pick<StatementView, 'statement' | 'lines' | 'marked'>, later: (date: IsoDate) => string): DoneGroup[] {
  // Lo anotado después de la fecha lo dice: a esa fecha el libro aún no lo tenía.
  const pairOf = (l: StatementLineView): string =>
    l.movements.filter((m) => !m.voided).map((m) => (m.date > v.statement.throughDate ? `${m.description} · ${later(m.date)}` : m.description)).join(', ');
  const rowOf = (l: StatementLineView, book: string): DoneRow => ({ date: l.date, bank: l.description, book, amountMinor: l.amountMinor });
  const groups: DoneGroup[] = [
    { id: 'pairs', rows: v.lines.filter((l) => l.state === 'matched').map((l) => rowOf(l, pairOf(l))) },
    { id: 'byHand', rows: v.marked.filter((m) => !m.voided).map((m) => ({ date: m.date, bank: '', book: m.description, amountMinor: m.amountMinor })) },
    { id: 'ignored', rows: v.lines.filter((l) => l.state === 'ignored').map((l) => rowOf(l, l.ignoredReason ?? '')) },
  ];
  return groups.filter((g) => g.rows.length > 0);
}

export function donePaper(v: StatementView, issuer: Issuer, card: boolean, words: PaperWords): Paper {
  const { t, money, plain, date } = words;
  const { throughDate, fromDate, closingMinor } = v.statement;
  const title = t('reconciliation.paper.title');
  const pages: Mark[][] = [[]];
  const first = pages[0]!;
  const facts: Array<readonly [string, string]> = [...(fromDate === null ? [] : [[t('contacts.paper.from'), date(fromDate)] as const]), [t('contacts.paper.until'), date(throughDate)]];
  let y = letterhead(first, issuer, words, { title, facts });
  first.push(rule(LEFT, RIGHT, y, 1.6, 'ink'));
  y += 24;
  const bank = stated(closingMinor, card);
  first.push(text(LEFT, y, t('reconciliation.paper.account'), { size: 9, ink: 'soft' }), text(LEFT, y + 19, v.accountName, { size: 14, bold: true }));
  first.push(text(RIGHT, y, t(bank.owed ? 'reconciliation.start.owed' : 'reconciliation.paper.balance'), { size: 9, ink: 'soft', align: 'end' }), text(RIGHT, y + 21, money(bank.minor), { size: 18, bold: true, align: 'end' }));
  first.push(rule(RIGHT - 150, RIGHT, y + 29, 0.8, 'ink'), rule(RIGHT - 150, RIGHT, y + 31.5, 0.8, 'ink'));
  y += 58;
  const opening = (marks: Mark[]): number => {
    marks.push(text(LEFT, MARGIN + 6, v.accountName, { size: 10, bold: true }), text(RIGHT, MARGIN + 6, title, { size: 10, align: 'end' }));
    return MARGIN + 34;
  };
  for (const g of doneGroups(v, (d) => t('reconciliation.row.later', { date: date(d) }))) {
    // El rótulo no se queda solo al pie: con menos de tres renglones de sitio, empieza en otra hoja.
    if (y > 640) {
      const marks: Mark[] = [];
      pages.push(marks);
      y = opening(marks);
    }
    pages.at(-1)!.push(text(LEFT, y, t(`reconciliation.done.${g.id}`), { size: 11, bold: true }));
    y = table<DoneRow>(
      pages, y + 20,
      [
        { label: t('contacts.paper.date'), x: LEFT, width: 70, value: (r) => date(r.date) },
        // Marcado sin línea del banco: esa columna iría vacía.
        ...(g.id === 'byHand' ? [] : [{ label: t('reconciliation.paper.bank'), x: LEFT + 74, width: 176, value: (r: DoneRow) => r.bank }]),
        { label: t(g.id === 'ignored' ? 'reconciliation.paper.reason' : 'reconciliation.paper.book'), ...(g.id === 'byHand' ? { x: LEFT + 74, width: 348 } : { x: LEFT + 262, width: 160 }), value: (r) => r.book },
        { label: t('reconciliation.paper.amount'), x: RIGHT, width: 82, align: 'end', value: (r) => plain(r.amountMinor) },
      ],
      g.rows, opening,
    ) + 14;
  }
  footers(pages, issuer.footer, words);
  return { title: t('reconciliation.done.file', { name: v.accountName, date: date(throughDate) }), pages };
}

export function doneSheets(v: StatementView, currency: Currency, t: TFunction): Sheet[] {
  return [
    {
      name: t('reconciliation.paper.title'),
      currency,
      columns: [
        { key: 'state', header: t('reconciliation.paper.state'), type: 'text' },
        { key: 'date', header: t('contacts.paper.date'), type: 'date' },
        { key: 'bank', header: t('reconciliation.paper.bank'), type: 'text' },
        { key: 'book', header: t('reconciliation.paper.bookOrReason'), type: 'text' },
        { key: 'amount', header: t('reconciliation.paper.amount'), type: 'money' },
      ],
      rows: doneGroups(v, (d) => t('reconciliation.row.later', { date: formatDate(d) })).flatMap((g) => g.rows.map((r) => [t(`reconciliation.done.${g.id}`), r.date, r.bank, r.book, r.amountMinor])),
    },
  ];
}
