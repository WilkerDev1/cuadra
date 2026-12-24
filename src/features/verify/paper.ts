// La constancia: lo que se comprobó, cuándo y el código del libro. Sin React.
import { rule, text, type Mark, type Paper } from '../../app/paper/paper';
import { footers, LEFT, letterhead, RIGHT, type PaperWords } from '../../app/paper/sheet';
import type { IntegrityReport, Issuer } from '../../core';
import { getLocale } from '../../i18n/format';

export function constancyPaper(r: IntegrityReport, issuer: Issuer, words: PaperWords): Paper {
  const { t, date } = words;
  const pages: Mark[][] = [[]];
  const marks = pages[0]!;
  const title = t('verify.paper.title');
  let y = letterhead(marks, issuer, words, { title, facts: [[t('verify.paper.date'), date(r.checkedAt.slice(0, 10))]] });
  marks.push(rule(LEFT, RIGHT, y, 1.6, 'ink'));
  y += 40;
  marks.push(text(LEFT, y, r.ok ? t('verify.ok') : t('verify.bad', { n: r.problemCount }), { size: 22, bold: true }));
  y += 20;
  marks.push(text(LEFT, y, r.ok ? t('verify.ok.why') : t('verify.bad.why'), { size: 11, ink: 'soft' }));
  y += 34;
  for (const [n, key] of [[r.movements, 'verify.movements'], [r.actions, 'verify.changes'], ...(r.attachments === 0 ? [] : [[r.attachments, 'verify.files'] as const])] as const) {
    marks.push(text(LEFT, y, t(key, { n }), { size: 11 }), text(RIGHT, y, new Intl.NumberFormat(getLocale()).format(n), { size: 11, bold: true, align: 'end' }), rule(LEFT, RIGHT, y + 7, 0.6, 'line'));
    y += 22;
  }
  y += 26;
  marks.push(text(LEFT, y, t('verify.code'), { size: 9, ink: 'soft' }), text(LEFT, y + 30, r.fingerprint, { size: 30, bold: true }));
  footers(pages, issuer.footer, words);
  return { title, pages };
}
