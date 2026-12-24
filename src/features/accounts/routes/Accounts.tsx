// Cuentas: cuánto hay, cuál pide que la mires y su orden a mano. Hasta tres, cada una en su pieza; desde cuatro, tabla en
// ancho y lista en estrecho. Sin ninguna, se pregunta dónde está el dinero.
import { checkPath, reconciles } from '../components/checks';
import { Archive, ArrowLeftRight, ChevronRight, ListOrdered, Pencil } from 'lucide-react';
import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useAccounts, useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useCanStart } from '../../../app/registry/start';
import { StartAccounts } from '../../../app/registry/startAccounts';
import { SortGrip, useSortable } from '../../../app/settings';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import type { AccountStanding, AccountWithBalance, Id } from '../../../core';
import { useT } from '../../../i18n';
import { ACCOUNT_ICON, AmountText, Banner, Button, FEW, HeroAmount, List, ListItem, Menu, MoneyNotes, PageHeader, Pieces, Skeleton, Table, type MenuItem, type TableColumn } from '../../../ui';
import { AccountPiece } from '../components/AccountPiece';
import { useArchive } from '../components/archive';
import { Notes } from '../components/notes';
import { checkOf, fullOrder, notesOf, splitArchived } from '../logic/accounts';
import '../accounts.css';

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const accounts = useAccounts({ includeArchived: true });
  const overview = useCuadraQuery(queryDefs.accountsOverview(ws)).data;
  const wide = atLeast(useBreakpoint(), 'expanded');
  const can = useCanStart() === true;
  const archive = useArchive();
  const [ordering, setOrdering] = useState(false);

  const { active, archived } = useMemo(() => splitArchived(accounts.data ?? []), [accounts.data]);
  const standings = useMemo(() => new Map((overview?.accounts ?? []).map((s) => [s.accountId, s])), [overview]);

  const save = useCuadraMutation(async (c, ids: Id[]) => {
    await c.accounts.reorder(ws, ids);
    return { value: ids, warnings: [], auditActionId: null };
  });
  const sort = useSortable({ items: active, onOrder: (ids) => save.mutateAsync(fullOrder(ids, archived)).then(() => true, () => false) });

  const create = () => go(`/e/${ws}/cuentas/nueva`);
  const actionsFor = (a: AccountWithBalance): MenuItem[] => {
    const check = checkOf(a.type);
    const to = checkPath(ws, a);
    return [
      ...(to === null ? [] : [{ id: check, label: t(`accounts.action.${check}`), icon: ACCOUNT_ICON[a.type], onSelect: () => go(to) }]),
      { id: 'transfer', label: t('accounts.action.transfer'), icon: ArrowLeftRight, onSelect: () => go(`/e/${ws}/transferencia?cuenta=${a.id}`) },
      { id: 'edit', label: t('accounts.action.edit'), icon: Pencil, onSelect: () => go(`/e/${ws}/cuentas/${a.id}/editar`) },
      { id: 'archive', label: t('accounts.action.archive'), icon: Archive, onSelect: () => archive.start(a) },
    ];
  };

  const few = active.length <= FEW;
  // Con pocas van en piezas: para ordenarlas hace falta la lista, también en ancho.
  const listed = !few || ordering;
  const header = (
    <PageHeader
      title={t('accounts.title')}
      {...(accounts.data === undefined || active.length === 0 || (ordering && !wide) ? {} : { create: { label: t('accounts.new'), onSelect: create } })}
      actions={
        wide && !few ? undefined : ordering ? (
          <Button variant="filled" onClick={() => setOrdering(false)}>
            {t('accounts.order.done')}
          </Button>
        ) : active.length > 1 ? (
          <Menu label={t('accounts.moreList')} items={[{ id: 'order', label: t('accounts.order.start'), icon: ListOrdered, onSelect: () => setOrdering(true) }]} />
        ) : undefined
      }
    />
  );
  if (accounts.isPending)
    return (
      <div className="acc">
        {header}
        <Skeleton rows={6} />
      </div>
    );
  if (accounts.isError)
    return (
      <div className="acc">
        {header}
        <Banner tone="error" title={t('accounts.error.load')} action={<Button onClick={() => void accounts.refetch()}>{t('accounts.retry')}</Button>} />
      </div>
    );
  // Con una sola escrita todavía no hay total: es su cifra, y ya está en su pieza.
  const total = overview !== undefined && !ordering && active.length > 0 && (!few || overview.archivedMinor !== 0 || active.filter((a) => a.lastMovementDate !== null).length > 1);
  return (
    <div className="acc">
      {header}
      {!total ? null : (
        <HeroAmount
          label={t('accounts.total')}
          minor={overview.totalMinor}
          currency={currency}
          {...(overview.reservedMinor === 0 ? {} : { meta: `${t('accounts.available', { amount: money(overview.availableMinor) })} · ${t('accounts.reserved', { amount: money(overview.reservedMinor) })}` })}
        >
          {overview.scheduledMinor === 0 && overview.archivedMinor === 0 ? null : (
            <MoneyNotes todayMinor={overview.totalMinor} scheduledMinor={overview.scheduledMinor} archivedMinor={overview.archivedMinor} currency={currency} onForest />
          )}
        </HeroAmount>
      )}
      {active.length === 0 ? (
        <StartAccounts />
      ) : !listed ? (
        <>
          <Pieces label={t('accounts.title')}>
            {sort.items.map((a) => (
              <AccountPiece key={a.id} account={a} standing={standings.get(a.id)} can={can} alone={active.length === 1} />
            ))}
          </Pieces>
          <StartAccounts have={new Set(active.map((a) => a.type))} />
        </>
      ) : wide && !ordering ? (
        <AccountsTable sort={sort} standings={standings} actionsFor={actionsFor} />
      ) : (
        <AccountsList sort={sort} standings={standings} ordering={ordering} />
      )}
      {sort.status}
      {archived.length === 0 || ordering ? null : (
        <details className="acc-fold">
          <summary>
            <ChevronRight aria-hidden="true" />
            {t('accounts.archived', { n: archived.length })}
          </summary>
          <List label={t('accounts.archived', { n: archived.length })}>
            {archived.map((a) => (
              <div role="listitem" key={a.id}>
                <ListItem title={a.name} icon={ACCOUNT_ICON[a.type]} muted trailing={<AmountText minor={a.balanceMinor} currency={currency} />} href={hrefOf(`/e/${ws}/cuentas/${a.id}`)} onOpen={() => go(`/e/${ws}/cuentas/${a.id}`)} />
              </div>
            ))}
          </List>
        </details>
      )}
      {archive.dialog}
    </div>
  );
}

interface ViewProps {
  sort: ReturnType<typeof useSortable<AccountWithBalance>>;
  standings: ReadonlyMap<Id, AccountStanding>;
}

function AccountsList({ sort, standings, ordering }: ViewProps & { ordering: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  return (
    <List label={t('accounts.title')}>
      {sort.items.map((a) => {
        const to = `/e/${ws}/cuentas/${a.id}`;
        return (
          <div role="listitem" key={a.id} {...sort.itemProps(a.id)}>
            {ordering ? (
              <ListItem title={a.name} icon={ACCOUNT_ICON[a.type]} control={<SortGrip bind={sort.grip(a.id)} />} />
            ) : (
              <ListItem
                title={a.name}
                icon={ACCOUNT_ICON[a.type]}
                meta={<Notes notes={notesOf(a, standings.get(a.id), reconciles(a.workspaceId))} />}
                trailing={<AmountText minor={a.balanceMinor} currency={currency} />}
                href={hrefOf(to)}
                onOpen={() => go(to)}
              />
            )}
          </div>
        );
      })}
    </List>
  );
}

function AccountsTable({ sort, standings, actionsFor }: ViewProps & { actionsFor: (a: AccountWithBalance) => MenuItem[] }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const goals = sort.items.some((a) => a.reservedMinor !== 0);
  const columns: TableColumn<AccountWithBalance>[] = [
    { key: 'order', header: t('accounts.col.order'), width: '3.5rem', render: (a) => <span onClick={(e) => e.stopPropagation()}>{sort.items.length > 1 ? <SortGrip bind={sort.grip(a.id)} /> : null}</span> },
    {
      key: 'name',
      header: t('accounts.col.account'),
      grow: true,
      render: (a) => {
        const Icon = ACCOUNT_ICON[a.type];
        return (
          <span className="acc-name">
            <Icon aria-hidden="true" />
            <Link to={`/e/${ws}/cuentas/${a.id}`} viewTransition tabIndex={-1} className="truncate" onClick={(e) => e.stopPropagation()}>
              {a.name}
            </Link>
          </span>
        );
      },
    },
    { key: 'state', header: t('accounts.col.state'), width: '24rem', render: (a) => <span className="acc-state"><Notes notes={notesOf(a, standings.get(a.id), reconciles(a.workspaceId))} /></span> },
    ...(goals
      ? [{ key: 'available', header: t('accounts.col.available'), align: 'end' as const, numeric: true, width: '12rem', render: (a: AccountWithBalance) => (a.reservedMinor === 0 || a.availableMinor === null ? null : <AmountText minor={a.availableMinor} currency={currency} size="table" />) }]
      : []),
    { key: 'balance', header: t('accounts.col.balance'), align: 'end', numeric: true, width: '12rem', render: (a) => <AmountText minor={a.balanceMinor} currency={currency} size="table" /> },
    {
      key: 'actions',
      header: t('accounts.col.actions'),
      width: '4rem',
      render: (a) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Menu label={t('accounts.action.menu', { name: a.name })} items={actionsFor(a)} />
        </span>
      ),
    },
  ];
  return (
    <Table
      className="acc-table"
      caption={t('accounts.title')}
      columns={columns}
      rows={sort.items}
      rowKey={(a) => a.id}
      rowProps={(a) => sort.itemProps(a.id)}
      onRowClick={(a) => go(`/e/${ws}/cuentas/${a.id}`)}
    />
  );
}
