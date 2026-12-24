// El libro de una cuenta, con el saldo que quedó en cada movimiento. En ancho, columnas; en estrecho, por días.
import { ArrowDownLeft, ArrowUpRight, Coins, FileDown } from 'lucide-react';
import { useMemo } from 'react';
import { Link } from 'react-router';
import { categoryIn } from '../../../app/data/categories';
import { useAccounts, useCurrency, useFields, useInfiniteTransactions, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { askOpening } from '../../../app/state/setupStep';
import { useListKeys } from '../../../app/state/useListKeys';
import type { AccountWithBalance, Id, TransactionRow, TxFilter } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate, formatDayTitle } from '../../../i18n/format';
import { AmountText, Banner, Button, CategoryMark, EmptyState, KindBadge, List, ListGroup, MovementRow, Skeleton, Table, type TableColumn } from '../../../ui';
import { byDay } from '../logic/accounts';

const PAGE = 50;

export function AccountMovements({ account }: { account: AccountWithBalance }) {
  const t = useT();
  const go = useGo();
  const accountId = account.id;
  const ws = useWorkspaceId();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const filter = useMemo<TxFilter>(() => ({ accountIds: [accountId], period: { preset: 'all' } }), [accountId]);
  const query = useInfiniteTransactions(filter, { limit: PAGE });
  const rows = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const open = (id: Id) => go(`/e/${ws}/movimientos/${id}`);
  const keys = useListKeys({ rows: rows.map((r) => r.id) });

  // Todavía en blanco: en vez del libro vacío, con qué se empieza.
  if (query.isSuccess && rows.length === 0 && account.archivedAt === null) return <StartMovements account={account} />;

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
        <EmptyState message={t('accounts.page.empty')} />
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

/** Lo primero de una cuenta: lo que ya tiene, una entrada, un gasto o su archivo del banco. */
function StartMovements({ account: a }: { account: AccountWithBalance }) {
  const t = useT();
  const ws = useWorkspaceId();
  const record = (kind: 'entrada' | 'salida') => `/e/${ws}/nuevo?tipo=${kind}&cuenta=${a.id}`;
  const items: StartItem[] = [
    // La que guarda un san no tiene saldo que poner a mano.
    ...(a.heldFor === undefined && a.lastMovementDate === null ? [{ id: 'have', label: t(a.type === 'card' ? 'accounts.first.owe' : 'accounts.first.have'), icon: Coins, tint: 2 as const, onOpen: () => askOpening(a, 'none') }] : []),
    { id: 'in', label: t('accounts.first.in'), icon: ArrowDownLeft, tint: 1, to: record('entrada') },
    { id: 'out', label: t('accounts.first.out'), icon: ArrowUpRight, tint: 6, to: record('salida') },
    ...(a.type === 'cash' ? [] : [{ id: 'file', label: t('accounts.first.file'), icon: FileDown, tint: 7 as const, to: `/e/${ws}/importar` }]),
  ];
  return (
    <div className="acc-part acc-book">
      <Start ask={t('accounts.first.ask')} said={t('accounts.page.empty')} items={items} />
    </div>
  );
}

interface RowsProps {
  rows: readonly TransactionRow[];
  onOpen: (id: Id) => void;
}

/** Concepto, categoría y, en una transferencia, con qué cuenta. */
export function useWords() {
  const t = useT();
  const fields = useFields({ includeInactive: true }).data;
  const accounts = useAccounts({ includeArchived: true }).data;
  return {
    category: (r: TransactionRow) => categoryIn(r.values, fields ?? []),
    title: (r: TransactionRow) => (r.description.trim() === '' ? t(`ui.kind.${r.kind}`) : r.description),
    about: (r: TransactionRow): string | null => {
      const other = r.counterpart;
      if (other !== null) return t(r.direction === 'out' ? 'accounts.page.to' : 'accounts.page.from', { name: accounts?.find((a) => a.id === other.accountId)?.name ?? '' });
      return categoryIn(r.values, fields ?? [])?.label ?? null;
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
        <ListGroup key={date} label={formatDayTitle(date, today)}>
          {day.map((r) => (
            <div role="listitem" key={r.id}>
              <MovementRow
                rowId={r.id}
                title={words.title(r)}
                meta={[words.about(r)]}
                kind={r.kind}
                category={words.category(r)}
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
          {words.category(r) === null ? <KindBadge kind={r.kind} iconOnly /> : <CategoryMark category={words.category(r)!} size="sm" />}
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
