import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { BookEntry, Currency } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, cx, ListGroup, ListItem } from '../../../ui';
import type { Range } from '../data';
import { ledgerHref, sourceHref } from '../open';
import { Cell } from './Figure';

/** El nombre del asiento según de dónde salió: «Movimiento n.º 1284». */
function useSourceText(): (e: BookEntry) => string {
  const t = useT();
  return (e) => {
    const s = e.lines[0]?.source;
    if (s === undefined) return '';
    if (e.kind === 'settlement') return t(e.settledAs === 'forgiven' ? 'books.entry.forgiven' : 'books.entry.settled');
    return t(`books.source.${s.type}`, 'seq' in s ? { seq: s.seq } : 'number' in s ? { number: s.number } : {});
  };
}

/** Libro diario: cada asiento con sus líneas, el debe primero y el haber sangrado. */
export function JournalTable({ entries, currency, range, paper = false }: { entries: readonly BookEntry[]; currency: Currency; range: Range; paper?: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const source = useSourceText();
  return (
    <table className="lb-table lb-table--journal">
      <caption className="visually-hidden">{t('books.name.journal')}</caption>
      <thead>
        <tr>
          <th scope="col" className="lb-n is-end">{t('books.col.n')}</th>
          <th scope="col" className="lb-date">{t('books.col.date')}</th>
          <th scope="col" className="lb-code">{t('books.col.code')}</th>
          <th scope="col" className="lb-main">{t('books.col.account')}</th>
          <th scope="col" className="is-end">{t('books.col.debit')}</th>
          <th scope="col" className="is-end">{t('books.col.credit')}</th>
        </tr>
      </thead>
      {entries.map((e) => {
        const origin = e.lines[0]?.source;
        return (
          <tbody key={e.key} className="lb-entry">
            <tr className="lb-memo">
              <td className="lb-n is-end num">{e.position}</td>
              <td className="lb-date num">{formatDate(e.date)}</td>
              <th scope="rowgroup" colSpan={4}>
                {paper || origin === undefined ? <span className="lb-name">{e.memo}</span> : <Link className="lb-name lb-open" to={sourceHref(ws, origin)} viewTransition>{e.memo}</Link>}
                <span className="lb-source">{source(e)}</span>
              </th>
            </tr>
            {e.lines.map((l, i) => (
              <tr key={i} className={cx('lb-line', l.creditMinor > 0 && 'lb-line--credit')}>
                <td colSpan={2} />
                <td className="lb-code num">{l.code}</td>
                <td className="lb-acct">
                  {paper ? l.name : <Link className="lb-open" to={ledgerHref(ws, { accountIds: [l.accountId], ...range })} viewTransition>{l.name}</Link>}
                  {l.note === '' ? null : <span className="lb-source">{l.note}</span>}
                </td>
                <Cell minor={l.debitMinor} currency={currency} blank />
                <Cell minor={l.creditMinor} currency={currency} blank />
              </tr>
            ))}
          </tbody>
        );
      })}
    </table>
  );
}

/** El diario en el teléfono: por día, cada asiento en una línea con sus dos lados. Tocar abre de dónde salió. */
export function JournalList({ entries, currency }: { entries: readonly BookEntry[]; currency: Currency }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const days = new Map<string, BookEntry[]>();
  for (const e of entries) days.set(e.date, [...(days.get(e.date) ?? []), e]);
  const side = (e: BookEntry, key: 'debitMinor' | 'creditMinor') => [...new Set(e.lines.filter((l) => l[key] > 0).map((l) => l.name))].join(', ');
  return (
    <div className="lb-list" role="list" aria-label={t('books.name.journal')}>
      {[...days].map(([date, list]) => (
        <ListGroup key={date} label={formatDate(date)}>
          {list.map((e) => {
            const origin = e.lines[0]?.source;
            const href = origin === undefined ? null : sourceHref(ws, origin);
            return (
              <ListItem
                key={e.key}
                title={e.memo}
                meta={t('books.journal.sides', { debit: side(e, 'debitMinor'), credit: side(e, 'creditMinor') })}
                trailing={<AmountText minor={e.totalMinor} currency={currency} neutral />}
                {...(href === null ? {} : { href: hrefOf(href), onOpen: () => go(href) })}
              />
            );
          })}
        </ListGroup>
      ))}
    </div>
  );
}
