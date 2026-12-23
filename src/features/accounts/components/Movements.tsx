// El libro de una cuenta, con el saldo que quedó en cada movimiento. En ancho, columnas; en estrecho, por días.
import { useMemo } from 'react';
import { Link } from 'react-router';
import { useAccounts, useCurrency, useFields, useInfiniteTransactions, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import type { Id, IsoDate, TransactionRow, TxFilter } from '../../../core';
import { useT } from '../../../i18n';
import { dayDiff, formatDate, formatDayHeader, formatLongDay, getLocale } from '../../../i18n/format';
import { AmountText, Banner, Button, EmptyState, KindBadge, List, ListGroup, MovementRow, Skeleton, Table, type TableColumn } from '../../../ui';
import { byDay } from '../logic/accounts';

const PAGE = 50;

export function dayTitle(iso: IsoDate, today: IsoDate): string {
  const diff = dayDiff(iso, today);
  const text = diff === 0 || diff === -1 ? formatDayHeader(iso, today) : formatLongDay(iso, { year: iso.slice(0, 4) !== today.slice(0, 4) });
  return text.charAt(0).toLocaleUpperCase(getLocale()) + text.slice(1);
}

export function AccountMovements({ accountId, archived }: { accountId: Id; archived: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const filter = useMemo<TxFilter>(() => ({ accountIds: [accountId], period: { preset: 'all' } }), [accountId]);
  const query = useInfiniteTransactions(filter, { limit: PAGE });
  const rows = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const open = (id: Id) => go(`/e/${ws}/movimientos/${id}`);
  const keys = useListKeys({ rows: rows.map((r) => r.id) });

  return (
    <section className="acc-part acc-book" aria-labelledby="acc-moves">
      <div className="acc-part__head">
        <h2 id="acc-moves" className="t-title-lg">
          {t('accounts.page.movements')}
        </h2>
        {rows.length === 0 ? null : (
          <a className="acc-link" href={hrefOf(movementsHref(ws, filter))}>
            {t('accounts.page.filter')}
          </a>
        )}
      </div>
      {query.isError ? (
        <Banner tone="error" title={t('accounts.error.load')} action={<Button onClick={() => void query.refetch()}>{t('accounts.retry')}</Button>} />
      ) : query.isPending ? (
        <Skeleton rows={8} />
      ) : rows.length === 0 ? (
        <EmptyState
          message={t('accounts.page.empty')}
          {...(archived
            ? {}
            : {
                action: (
                  <Button variant="secondary" onClick={() => go(`/e/${ws}/nuevo?cuenta=${accountId}`)}>
                    {t('accounts.page.record')}
                  </Button>
                ),
              })}
        />
      ) : (
        <div ref={keys.ref}>{wide ? <Book rows={rows} onOpen={open} /> : <Days rows={rows} onOpen={open} />}</div>
      )}
      {query.hasNextPage ? (
        <Button variant="ghost" className="acc-more" loading={query.isFetchingNextPage} onClick={() => void query.fetchNextPage()}>
          {t('accounts.page.moreRows')}
        </Button>
      ) : null}
    </section>
  );
}

interface RowsProps {
  rows: readonly TransactionRow[];
  onOpen: (id: Id) => void;
}

/** Concepto, categoría y, en una transferencia, con qué cuenta. */
function useWords() {
  const t = useT();
  const fields = useFields({ includeInactive: true }).data;
  const accounts = useAccounts({ includeArchived: true }).data;
  const category = fields?.find((f) => f.role === 'category');
  return {
    title: (r: TransactionRow) => (r.description.trim() === '' ? t(`ui.kind.${r.kind}`) : r.description),
    about: (r: TransactionRow): string | null => {
      const other = r.counterpart;
      if (other !== null) return t(r.direction === 'out' ? 'accounts.page.to' : 'accounts.page.from', { name: accounts?.find((a) => a.id === other.accountId)?.name ?? '' });
      const v = category === undefined ? undefined : r.values[category.id];
      return v?.type === 'list' ? (category?.options.find((o) => o.id === v.optionId)?.label ?? null) : null;
    },
  };
}

function Days({ rows, onOpen }: RowsProps) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const words = useWords();
  return (
    <List label={t('accounts.page.movements')}>
      {byDay(rows).map(({ date, rows: day }) => (
        <ListGroup key={date} label={dayTitle(date, today)}>
          {day.map((r) => (
            <div role="listitem" key={r.id}>
              <MovementRow
                rowId={r.id}
                title={words.title(r)}
                meta={[words.about(r)]}
                kind={r.kind}
                minor={r.amountMinor}
                currency={currency}
                {...(r.runningMinor === null ? {} : { trailingMeta: <Left row={r} /> })}
                onOpen={() => onOpen(r.id)}
              />
            </div>
          ))}
        </ListGroup>
      ))}
    </List>
  );
}

function Left({ row }: { row: TransactionRow }) {
  const t = useT();
  const money = useMoneyFormat();
  return (
    <>
      <span className="visually-hidden">{t('accounts.page.left')} </span>
      {money(row.runningMinor ?? 0)}
    </>
  );
}

function Book({ rows, onOpen }: RowsProps) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const words = useWords();
  const amount = (direction: 'in' | 'out') => (r: TransactionRow) => (r.direction === direction ? <AmountText minor={r.amountMinor} currency={currency} size="table" neutral /> : null);
  const columns: TableColumn<TransactionRow>[] = [
    { key: 'date', header: t('accounts.col.date'), numeric: true, width: '8rem', render: (r) => formatDate(r.date) },
    {
      key: 'title',
      header: t('accounts.col.description'),
      grow: true,
      render: (r) => (
        <span className="acc-name">
          <KindBadge kind={r.kind} iconOnly />
          <Link to={`/e/${ws}/movimientos/${r.id}`} viewTransition tabIndex={-1} className="truncate" onClick={(e) => e.stopPropagation()}>
            {words.title(r)}
          </Link>
          <span className="acc-about truncate">{words.about(r)}</span>
        </span>
      ),
    },
    { key: 'in', header: t('accounts.col.in'), align: 'end', numeric: true, width: '9rem', render: amount('in') },
    { key: 'out', header: t('accounts.col.out'), align: 'end', numeric: true, width: '9rem', render: amount('out') },
    { key: 'running', header: t('accounts.col.balance'), align: 'end', numeric: true, width: '10rem', render: (r) => (r.runningMinor === null ? null : <AmountText minor={r.runningMinor} currency={currency} size="table" />) },
  ];
  return <Table caption={t('accounts.page.movements')} columns={columns} rows={rows} rowKey={(r) => r.id} onRowClick={(r) => onOpen(r.id)} />;
}
