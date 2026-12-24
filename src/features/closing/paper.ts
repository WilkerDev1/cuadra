// El papel de un cierre y su hoja de cálculo: lo mismo que la ficha, para entregar. Sin React: se prueba en paper.test.ts.
import { rule, text, type Mark, type Paper } from '../../app/paper/paper';
import { footers, LEFT, letterhead, MARGIN, RIGHT, stack, table, type PaperWords } from '../../app/paper/sheet';
import { formatCode, type Currency, type Issuer, type PeriodClosing, type Sheet } from '../../core';
import type { TFunction } from '../../i18n';

export function closingPaper(c: PeriodClosing, name: string, issuer: Issuer, words: PaperWords): Paper {
  const { t, money, plain, date } = words;
  const pages: Mark[][] = [[]];
  const first = pages[0]!;
  const title = t('closing.one');
  const facts: Array<readonly [string, string]> = [
    ...(c.fromDate === null ? [] : [[t('closing.col.from'), date(c.fromDate)] as const]),
    [t('closing.col.to'), date(c.throughDate)],
    [t('closing.col.at'), date(c.closedAt.slice(0, 10))],
    ...(c.code === null ? [] : [[t('closing.col.code'), formatCode(c.code)] as const]),
  ];
  let y = letterhead(first, issuer, words, { title, facts });
  first.push(rule(LEFT, RIGHT, y, 1.6, 'ink'));
  y += 24;
  first.push(text(LEFT, y, t('closing.col.name'), { size: 9, ink: 'soft' }), text(LEFT, y + 19, name.charAt(0).toUpperCase() + name.slice(1), { size: 14, bold: true }));
  first.push(text(RIGHT, y, t('closing.col.balance'), { size: 9, ink: 'soft', align: 'end' }), text(RIGHT, y + 21, money(c.run.balanceMinor), { size: 18, bold: true, align: 'end' }));
  first.push(rule(RIGHT - 150, RIGHT, y + 29, 0.8, 'ink'), rule(RIGHT - 150, RIGHT, y + 31.5, 0.8, 'ink'));
  y += 60;
  const opening = (marks: Mark[]): number => {
    marks.push(text(LEFT, MARGIN + 6, name, { size: 10, bold: true }), text(RIGHT, MARGIN + 6, title, { size: 10, align: 'end' }));
    return MARGIN + 34;
  };
  first.push(text(LEFT, y, t('closing.accounts'), { size: 11, bold: true }));
  y = table(
    pages, y + 20,
    [
      { label: t('closing.col.account'), x: LEFT, width: 320, value: (r: PeriodClosing['accounts'][number]) => r.name },
      { label: t('closing.col.balance'), x: RIGHT, width: 130, align: 'end', value: (r) => plain(r.balanceMinor) },
    ],
    c.accounts.filter((a) => a.balanceMinor !== 0), opening,
  ) + 20;
  const flow: Array<[string, number]> = [
    [t('closing.flow.had'), c.run.beforeMinor],
    [t('closing.flow.in'), c.totals.inMinor],
    [t('closing.flow.out'), c.totals.outMinor],
    ...(c.run.otherMinor === 0 ? [] : [[t('closing.flow.other'), c.run.otherMinor] as [string, number]]),
    [t('closing.total'), c.run.balanceMinor],
  ];
  if (y > 660) {
    const marks: Mark[] = [];
    pages.push(marks);
    y = opening(marks);
  }
  const last = pages.at(-1)!;
  for (const [label, minor] of flow) {
    last.push(text(LEFT, y, label, { size: 10, ink: 'soft' }), text(RIGHT, y, money(minor), { size: 10, align: 'end' }));
    y += 16;
  }
  if (c.note !== '') stack(last, LEFT, y + 14, RIGHT - LEFT, [{ value: c.note }]);
  footers(pages, issuer.footer, words);
  return { title: t('closing.paper.title', { name }), pages };
}

export function closingSheets(closings: readonly PeriodClosing[], currency: Currency, t: TFunction): Sheet[] {
  return [
    {
      name: t('closing.title'),
      currency,
      columns: [
        { key: 'from', header: t('closing.col.from'), type: 'date' },
        { key: 'to', header: t('closing.col.to'), type: 'date' },
        { key: 'had', header: t('closing.flow.had'), type: 'money' },
        { key: 'in', header: t('closing.flow.in'), type: 'money' },
        { key: 'out', header: t('closing.flow.out'), type: 'money' },
        { key: 'balance', header: t('closing.col.balance'), type: 'money' },
        { key: 'at', header: t('closing.col.at'), type: 'date' },
        { key: 'code', header: t('closing.col.code'), type: 'text' },
        { key: 'state', header: t('closing.col.state'), type: 'text' },
        { key: 'note', header: t('closing.col.note'), type: 'text' },
      ],
      rows: closings.map((c) => [
        c.fromDate, c.throughDate, c.run.beforeMinor, c.totals.inMinor, c.totals.outMinor, c.run.balanceMinor, c.closedAt.slice(0, 10),
        c.code === null ? '' : formatCode(c.code), c.reopenedAt === null ? t('closing.state.closed') : t('closing.reopenedMeta', { reason: c.reopenReason ?? '' }), c.note,
      ]),
    },
  ];
}
