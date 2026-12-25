// El membrete y el pie, solos: los trozos de la hoja que se escriben en «Datos del negocio». Salen de las mismas reglas
// que la factura, así que lo que se ve aquí es lo que se imprime.
import type { Strip } from '../../../app/paper/PaperView';
import { PAGE, rule, type Mark } from '../../../app/paper/paper';
import type { Issuer, IsoDate } from '../../../core';
import { footers, LEFT, letterhead, MARGIN, RIGHT, type PaperWords } from './sheet';

export function letterheadStrips(issuer: Issuer, next: { number: number; date: IsoDate }, words: PaperWords): Strip[] {
  const { t, date } = words;
  const head: Mark[] = [];
  const end = letterhead(head, issuer, words, { title: t('invoices.kind.invoice'), facts: [[t('invoices.paper.number'), String(next.number)], [t('invoices.paper.date'), date(next.date)]] });
  head.push(rule(LEFT, RIGHT, end, 1.6, 'ink'));
  const top = MARGIN - 24;
  const strips: Strip[] = [{ marks: head, y: top, height: end + 14 - top }];
  const foot: Mark[] = [];
  footers([foot], issuer.footer, words);
  const first = Math.min(...foot.map((m) => ('y' in m ? m.y : Infinity)));
  if (foot.length > 0) strips.push({ marks: foot, y: first - 20, height: PAGE.height - 20 - (first - 20) });
  return strips;
}
