import { Link } from 'react-router';
import { useWorkspaceId } from '../../../app/data/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { LedgerBook, LedgerLine } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, ListGroup, ListItem } from '../../../ui';
import { ledgerHref, sourceHref } from '../open';
import { Cell } from './Figure';

/** Contra qué fue: la cuenta o, si son varias, cuántas. */
function useAgainst(): (l: LedgerLine) => string {
  const t = useT();
  return (l) => (l.against.length > 2 ? t('books.ledger.several', { n: l.against.length }) : l.against.map((a) => a.name).join(', '));
}

type Head = Pick<LedgerBook, 'accounts' | 'currency' | 'openingMinor' | 'debitMinor' | 'creditMinor' | 'closingMinor' | 'debitNature' | 'from' | 'to'>;

/** Mayor con saldo inicial, saldo corrido y las sumas al pie. */
export function LedgerTable({ book, lines, paper = false }: { book: Head; lines: readonly LedgerLine[]; paper?: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const against = useAgainst();
  const { currency } = book;
  const many = book.accounts.length > 1;
  return (
    <table className="lb-table lb-table--ledger">
      <caption className="visually-hidden">{t('books.ledger.of', { name: book.accounts.map((a) => a.name).join(', ') })}</caption>
      <thead>
        <tr>
          <th scope="col" className="lb-date">{t('books.col.date')}</th>
          <th scope="col" className="lb-main">{t('books.col.memo')}</th>
          <th scope="col" className="lb-against">{t(many ? 'books.col.account' : 'books.col.against')}</th>
          <th scope="col" className="is-end">{t('books.col.debit')}</th>
          <th scope="col" className="is-end">{t('books.col.credit')}</th>
          <th scope="col" className="is-end">{t('books.col.balance')}</th>
        </tr>
      </thead>
      <tbody>
        {book.openingMinor === 0 ? null : (
          <tr className="lb-line lb-opening">
            <td className="lb-date" />
            <td colSpan={2}>{t('books.trial.opening')}</td>
            <td /><td />
            <Cell minor={book.openingMinor} currency={currency} />
          </tr>
        )}
        {lines.map((l) => {
          const only = many ? l.account : l.against.length === 1 ? l.against[0]! : null;
          return (
            <tr key={l.key} className="lb-line">
              <td className="lb-date num">{formatDate(l.date)}</td>
              <th scope="row">{paper ? <span className="lb-name">{l.memo}</span> : <Link className="lb-name lb-open" to={sourceHref(ws, l.source)} viewTransition>{l.memo}</Link>}</th>
              <td className="lb-against">{only === null || paper ? (many ? l.account.name : against(l)) : <Link className="lb-open" to={ledgerHref(ws, { accountIds: [only.accountId], from: book.from, to: book.to })} viewTransition>{only.name}</Link>}</td>
              <Cell minor={l.debitMinor} currency={currency} blank />
              <Cell minor={l.creditMinor} currency={currency} blank />
              <Cell minor={l.balanceMinor} currency={currency} />
            </tr>
          );
        })}
      </tbody>
      <tfoot>
        <tr className="lb-figure lb-rule-double">
          <td />
          <th scope="row" colSpan={2}>{t('books.total.sums')}</th>
          <Cell minor={book.debitMinor} currency={currency} />
          <Cell minor={book.creditMinor} currency={currency} />
          <td />
        </tr>
      </tfoot>
    </table>
  );
}

/** El mayor en el teléfono: por día, lo que sube y lo que baja la cuenta, con el saldo debajo. */
export function LedgerList({ book, lines, running = true }: { book: Head; lines: readonly LedgerLine[]; /** En ventas y gastos, lo acumulado desde siempre no dice nada. */ running?: boolean }) {
  const t = useT();
  const ws = useWorkspaceId();
  const go = useGo();
  const against = useAgainst();
  const days = new Map<string, LedgerLine[]>();
  for (const l of lines) days.set(l.date, [...(days.get(l.date) ?? []), l]);
  return (
    <div className="lb-list" role="list" aria-label={t('books.ledger.of', { name: book.accounts.map((a) => a.name).join(', ') })}>
      {[...days].map(([date, list]) => (
        <ListGroup key={date} label={formatDate(date)}>
          {list.map((l) => {
            const href = sourceHref(ws, l.source);
            const up = l.debitMinor > 0 === book.debitNature;
            return (
              <ListItem
                key={l.key}
                title={l.memo}
                meta={book.accounts.length > 1 ? l.account.name : against(l)}
                trailing={<AmountText minor={up ? l.debitMinor || l.creditMinor : -(l.debitMinor || l.creditMinor)} currency={book.currency} symbol={false} neutral />}
                {...(running ? { trailingMeta: <AmountText minor={l.balanceMinor} currency={book.currency} size="table" symbol={false} neutral /> } : {})}
                href={hrefOf(href)}
                onOpen={() => go(href)}
              />
            );
          })}
        </ListGroup>
      ))}
    </div>
  );
}
