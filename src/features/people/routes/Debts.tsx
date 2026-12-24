// Deudas: lo que te deben y lo que debes, cuenta por cuenta. Primero lo vencido.
import { useState } from 'react';
import { useSearchParams } from 'react-router';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useOpenCard } from '../../../app/registry/open';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { useRoom } from '../../../app/state/useRoom';
import type { DebtSide, DebtStatus } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, cx, EmptyState, FEW, InOut, ListGroup, ListItem, PageHeader, Pieces, Skeleton, Table, type TableColumn } from '../../../ui';
import { DebtPiece } from '../components/DebtPiece';
import { StartDebts } from '../components/StartDebts';
import { debtStanding, debtWhen, dueCell, groupDebts, isRealDebt, overdueMeta } from '../logic/people';
import { linkIn, sideWord, TABLE_REM, usePlace } from '../use';
import '../people.css';

export function Component() {
  const t = useT();
  const { go, open } = usePlace();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const [room, wide] = useRoom(TABLE_REM);
  const [params, setParams] = useSearchParams();
  const asked = params.get('lado');
  const side: DebtSide | null = asked === 'owed' || asked === 'owe' ? asked : null;
  const [closed, setClosed] = useState(false);
  const sums = useCuadraQuery(queryDefs.debtTotals(ws));
  // De Personas sale lo vencido, que los totales no traen.
  const people = useCuadraQuery(queryDefs.contacts(ws));
  const q = useCuadraQuery({ ...queryDefs.debts(ws, { ...(side === null ? {} : { side }), includeSettled: true }), keepPrevious: true });
  const opened = useOpenCard('deudas');
  const all = groupDebts(q.data ?? []);
  const groups = all.filter((g) => closed || g.id !== 'closed');
  const rows = groups.flatMap((g) => g.items);
  // Hasta tres abiertas, cada una en su pieza.
  const live = all.filter((g) => g.id !== 'closed').flatMap((g) => g.items);
  const few = live.length <= FEW;
  const keys = useListKeys({ rows: rows.map((d) => d.id), ...(opened === null ? {} : { onMove: (id: string) => go(`deudas/${id}`, true) }) });
  const filter = (next: DebtSide) => setParams(side === next ? {} : { lado: next }, { replace: true });

  const nothing = q.data !== undefined && side === null && !q.data.some(isRealDebt);
  // Vacío, lo que se crea va en el sitio y no dos veces.
  const header = <PageHeader title={t('debts.title')} {...(nothing ? {} : { create: { label: t('debts.new.title'), onSelect: () => go('deudas/nueva') } })} />;
  if (q.isError || sums.isError || people.isError) return <>{header}<Banner tone="error" action={<Button onClick={() => void Promise.all([q.refetch(), sums.refetch(), people.refetch()])}>{t('contacts.retry')}</Button>}>{t('debts.error')}</Banner></>;
  if (q.data === undefined || sums.data === undefined || people.data === undefined) return <>{header}<Skeleton rows={6} /></>;
  if (nothing) {
    return (
      <div className="ppl">
        {header}
        <StartDebts />
      </div>
    );
  }
  const settled = q.data.filter((d) => d.settledAt !== null && isRealDebt(d)).length;

  const act = (d: DebtStatus) =>
    d.settledAt !== null || d.balanceMinor <= 0 ? undefined : (
      <Button size="sm" aria-label={t(d.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: d.name })} onClick={() => go(`personas/cobrar?deuda=${d.id}`)}>
        {t(d.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
      </Button>
    );
  const when = (d: DebtStatus): string => debtWhen(d, today, t, money);
  const group = (g: (typeof all)[number]) => (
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
  );
  const columns: TableColumn<DebtStatus>[] = [
    { key: 'name', header: t('debts.one'), grow: true, render: (d) => <a className="ppl-link truncate" {...linkIn(open(`deudas/${d.id}`))}>{d.name}</a> },
    { key: 'due', header: t('contacts.col.due'), width: '12rem', render: (d) => <span className={cx(debtStanding(d) === 'overdue' && 'ppl-late')}>{d.settledAt === null && d.balanceMinor > 0 ? dueCell(d.nextDueDate, today, t) : when(d)}</span> },
    { key: 'charged', header: t('debts.col.charged'), align: 'end', numeric: true, render: (d) => <AmountText minor={d.chargedMinor} currency={currency} size="table" neutral /> },
    { key: 'paid', header: t('debts.col.paid'), align: 'end', numeric: true, render: (d) => (d.paidMinor === 0 ? '' : <AmountText minor={d.paidMinor} currency={currency} size="table" neutral />) },
    ...(['owed', 'owe'] as const)
      .filter((s) => side === null || s === side)
      .map((s): TableColumn<DebtStatus> => ({ key: s, header: t(`contacts.side.${s}`), align: 'end', numeric: true, render: (d) => (d.side !== s ? '' : <AmountText minor={d.settledAt === null ? Math.max(d.balanceMinor, 0) : 0} currency={currency} size="table" neutral />) })),
    { key: 'act', header: t('contacts.col.act'), align: 'end', width: '6.5rem', render: (d) => <span onClick={(e) => e.stopPropagation()}>{act(d)}</span> },
  ];

  return (
    <div className="ppl" ref={room}>
      {header}
      {/* Con una sola, los dos totales serían su cifra otra vez. */}
      {side === null && few && live.length < 2 ? null : (
        <InOut
          inLabel={t('contacts.side.owed.many')} outLabel={t('contacts.side.owe.many')}
          inMinor={sums.data.owedMinor} outMinor={sums.data.oweMinor} currency={currency}
          pressed={side === 'owed' ? 'in' : side === 'owe' ? 'out' : null}
          onOpenIn={() => filter('owed')} onOpenOut={() => filter('owe')}
          {...overdueMeta(people.data.totals, money, t)}
        />
      )}
      <div ref={keys.ref}>
        {live.length === 0 && side !== null ? (
          <EmptyState message={t(side === 'owe' ? 'contacts.none.owe' : 'contacts.none.owed')} action={<Button variant="ghost" onClick={() => filter(side)}>{t('debts.filter.off')}</Button>} />
        ) : live.length === 0 ? (
          <EmptyState kind="clear" message={t('debts.clear')} />
        ) : few ? (
          <Pieces label={t('debts.title')}>
            {live.map((d) => <DebtPiece key={d.id} d={d} />)}
          </Pieces>
        ) : wide ? (
          <Table variant="summary" caption={t('debts.title')} columns={columns} rows={rows} rowKey={(d) => d.id} selectedKey={opened} scroll={false} onRowClick={(d) => go(`deudas/${d.id}`)} />
        ) : (
          <div role="list" aria-label={t('debts.title')}>{groups.map(group)}</div>
        )}
      </div>
      {settled === 0 ? null : (
        <Button className="ppl-more" variant="ghost" aria-pressed={closed} onClick={() => setClosed(!closed)}>
          {closed ? t('debts.closed.hide') : t('debts.closed.show', { n: settled })}
        </Button>
      )}
      {/* En piezas, las cerradas no caben en ellas: van debajo, en su lista. */}
      {few && closed ? <div role="list" aria-label={t('debts.group.closed')}>{all.filter((g) => g.id === 'closed').map(group)}</div> : null}
      {few && live.length > 0 && side === null ? <StartDebts more /> : null}
    </div>
  );
}
