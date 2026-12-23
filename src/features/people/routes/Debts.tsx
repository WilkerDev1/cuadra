// Deudas: lo que te deben y lo que debes, cuenta por cuenta. Primero lo vencido.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { Plus } from 'lucide-react';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useOpenCard } from '../../../app/registry/open';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import type { DebtSide, DebtSummary } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Button, cx, EmptyState, InOut, ListGroup, ListItem, PageHeader, Skeleton, Table, type TableColumn } from '../../../ui';
import { debtStanding, dueText, groupDebts, isRealDebt } from '../logic/people';
import { linkIn, sideWord, usePlace } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const { go, open } = usePlace();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const [params, setParams] = useSearchParams();
  const asked = params.get('lado');
  const side: DebtSide | null = asked === 'owed' || asked === 'owe' ? asked : null;
  const [closed, setClosed] = useState(false);
  const totals = useCuadraQuery(queryDefs.debtTotals(ws));
  const q = useCuadraQuery({ ...queryDefs.debts(ws, { ...(side === null ? {} : { side }), includeSettled: true }), keepPrevious: true });
  const opened = useOpenCard('deudas');
  const groups = groupDebts(q.data ?? [], today).filter((g) => closed || g.id !== 'closed');
  const rows = groups.flatMap((g) => g.items);
  const keys = useListKeys({ rows: rows.map((d) => d.id), ...(opened === null ? {} : { onMove: (id: string) => go(`deudas/${id}`, true) }) });
  const filter = (next: DebtSide) => setParams(side === next ? {} : { lado: next }, { replace: true });

  const header = <PageHeader title={t('debts.title')} actions={<Button icon={Plus} onClick={() => go('deudas/nueva')}>{t('debts.new')}</Button>} />;
  if (q.isError) return <>{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('contacts.retry')}</Button>}>{t('debts.error')}</Banner></>;
  if (q.data === undefined || totals.data === undefined) return <>{header}<Skeleton rows={6} /></>;
  const settled = q.data.filter((d) => d.settledAt !== null && isRealDebt(d)).length;

  const act = (d: DebtSummary) =>
    d.settledAt !== null || d.balanceMinor <= 0 ? undefined : (
      <Button size="sm" aria-label={t(d.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: d.name })} onClick={() => go(`personas/cobrar?deuda=${d.id}`)}>
        {t(d.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
      </Button>
    );
  /** Cuándo vence o cómo quedó. */
  const when = (d: DebtSummary): string => {
    const standing = debtStanding(d, today);
    if (standing === 'closed') return t(`debts.as.${d.settledAs ?? 'paid'}`);
    if (standing === 'clear') return t('debts.zero');
    return dueText(d.dueDate, today, t) ?? (d.lastEntryDate === null ? '' : t('contacts.last', { date: formatShortDate(d.lastEntryDate, today) }));
  };
  const columns: TableColumn<DebtSummary>[] = [
    { key: 'name', header: t('debts.one'), grow: true, render: (d) => <a className="ppl-link truncate" {...linkIn(open(`deudas/${d.id}`))}>{d.name}</a> },
    { key: 'side', header: t('debts.col.side'), width: '7rem', render: (d) => sideWord(d.side) },
    { key: 'due', header: t('contacts.col.due'), width: '12rem', render: (d) => <span className={cx(debtStanding(d, today) === 'overdue' && 'ppl-late')}>{when(d)}</span> },
    { key: 'charged', header: t('debts.col.charged'), align: 'end', numeric: true, render: (d) => <AmountText minor={d.chargedMinor} currency={currency} size="table" neutral /> },
    { key: 'paid', header: t('debts.col.paid'), align: 'end', numeric: true, render: (d) => (d.paidMinor === 0 ? '' : <AmountText minor={d.paidMinor} currency={currency} size="table" neutral />) },
    { key: 'left', header: t('debts.col.left'), align: 'end', numeric: true, render: (d) => <AmountText minor={d.settledAt === null ? Math.max(d.balanceMinor, 0) : 0} currency={currency} size="table" neutral /> },
    { key: 'act', header: t('contacts.col.act'), align: 'end', width: '6.5rem', render: (d) => <span onClick={(e) => e.stopPropagation()}>{act(d)}</span> },
  ];

  return (
    <div className="ppl">
      {header}
      <InOut
        inLabel={t('contacts.side.owed.many')} outLabel={t('contacts.side.owe.many')}
        inMinor={totals.data.owedMinor} outMinor={totals.data.oweMinor} currency={currency}
        pressed={side === 'owed' ? 'in' : side === 'owe' ? 'out' : null}
        onOpenIn={() => filter('owed')} onOpenOut={() => filter('owe')}
      />
      <div ref={keys.ref}>
        {rows.length === 0 ? (
          <EmptyState rows={2} message={t(side === 'owe' ? 'contacts.none.owe' : side === 'owed' ? 'contacts.none.owed' : 'contacts.empty')} />
        ) : wide ? (
          <Table variant="summary" caption={t('debts.title')} columns={columns} rows={rows} rowKey={(d) => d.id} selectedKey={opened} scroll={false} onRowClick={(d) => go(`deudas/${d.id}`)} />
        ) : (
          <div role="list" aria-label={t('debts.title')}>
            {groups.map((g) => (
              <ListGroup key={g.id} label={t(g.id === 'closed' ? 'debts.group.closed' : g.id === 'clear' ? 'debts.zero' : `contacts.group.${g.id}`)}>
                {g.items.map((d) => (
                  <ListItem
                    key={d.id} rowId={d.id} wrap title={d.name} meta={when(d)} muted={g.id === 'closed'} selected={opened === d.id}
                    trailing={<AmountText minor={d.settledAt === null ? Math.max(d.balanceMinor, 0) : d.chargedMinor} currency={currency} neutral />}
                    trailingMeta={sideWord(d.side)}
                    control={act(d)}
                    {...open(`deudas/${d.id}`)}
                  />
                ))}
              </ListGroup>
            ))}
          </div>
        )}
      </div>
      {settled === 0 ? null : (
        <Button className="ppl-more" variant="ghost" aria-pressed={closed} onClick={() => setClosed(!closed)}>
          {closed ? t('debts.closed.hide') : t('debts.closed.show', { n: settled })}
        </Button>
      )}
    </div>
  );
}
