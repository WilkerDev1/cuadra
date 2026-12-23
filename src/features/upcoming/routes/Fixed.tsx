// Por venir → Fijos: lo que se repite, cuánto suma al mes y la próxima fecha de cada uno.
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useAccounts, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useModule } from '../../../app/registry/hooks';
import { useGo } from '../../../app/registry/navigation';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { onceOn, type ScheduleView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, HeroAmount, List, ListGroup, ListItem, PageHeader, Skeleton, Table, type TableColumn } from '../../../ui';
import { blockText } from '../../../app/data/blockText';
import { Ideas, MoreFixed, StartFixed } from '../components/Ideas';
import { useRowParts } from '../components/rowParts';
import { useWords } from '../components/words';
import { groupFixed, isMonthly, type FixedGroup } from '../logic/fixed';
import { newFixedPath } from '../logic/form';
import '../upcoming.css';

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const list = useCuadraQuery(queryDefs.schedules(ws));
  const monthly = useCuadraQuery(queryDefs.monthlyFixed(ws));
  const header = (
    <PageHeader
      title={t('upcoming.fixed')}
      create={{ label: t('upcoming.new'), onSelect: () => go(newFixedPath(ws)) }}
    />
  );
  const failed = list.isError ? list : monthly.isError ? monthly : null;
  if (failed !== null)
    return (
      <div className="up">
        {header}
        <Banner tone="error" action={<Button onClick={() => void failed.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner>
      </div>
    );
  if (list.data === undefined || monthly.data === undefined) return <div className="up">{header}<Skeleton rows={7} /></div>;
  if (list.data.length === 0) return <div className="up">{header}<Subscriptions /><StartFixed /></div>;

  const { outMinor, inMinor, netMinor, approximate } = monthly.data;
  const groups = groupFixed(list.data);
  return (
    <div className="up">
      {header}
      <HeroAmount
        label={t(approximate ? 'upcoming.monthly.about' : 'upcoming.monthly')}
        minor={outMinor}
        currency={currency}
        {...(inMinor === 0 ? {} : { meta: t(netMinor < 0 ? 'upcoming.monthly.short' : 'upcoming.monthly.left', { in: words.money(inMinor), net: words.money(Math.abs(netMinor)) }) })}
      />
      <Subscriptions />
      <Ideas />
      {wide ? groups.map((g) => <Wide key={g.id} group={g} />) : (
        <List label={t('upcoming.fixed')} className="up-groups">
          {groups.map((g) => (
            <ListGroup key={g.id} label={t(`upcoming.group.${g.id}`)}>
              {g.items.map((s) => <Row key={s.id} s={s} />)}
            </ListGroup>
          ))}
        </List>
      )}
      <MoreFixed names={list.data.map((s) => s.description)} />
    </div>
  );
}

/** Las suscripciones son fijos: salen en la lista, y aquí se abre su cuenta aparte. */
function Subscriptions() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const on = useModule('subscriptions');
  const data = useCuadraQuery({ ...queryDefs.subscriptions(ws), enabled: on }).data;
  if (!on || data === undefined) return null;
  const to = `/e/${ws}/por-venir/suscripciones`;
  return (
    <List label={t('subscriptions.title')}>
      <ListItem
        className="up-row"
        title={t('subscriptions.title')}
        href={hrefOf(to)}
        onOpen={() => go(to)}
        chevron
        {...(data.active.length === 0 ? {} : { trailing: <AmountText minor={data.monthlyMinor} currency={currency} neutral />, trailingMeta: t('upcoming.subs.month') })}
      />
    </List>
  );
}

const resting = (s: ScheduleView) => s.status !== 'active';

/** Qué le pasa a este fijo, si le pasa algo: lo que impide registrarlo o cuántas fechas esperan. */
function useTrouble(): (s: ScheduleView) => string | null {
  const t = useT();
  return (s) => (resting(s) ? null : s.issue !== null ? blockText(t, s.issue) : s.overdueCount > 0 ? t('upcoming.late', { n: s.overdueCount }) : null);
}

function Row({ s }: { s: ScheduleView }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const trouble = useTrouble()(s);
  const parts = useRowParts();
  const to = hrefFor({ type: 'schedule', id: s.id }, ws);
  return (
    <ListItem
      {...parts({
        amount: (size) => <FixedAmount minor={s.amountMinor} kind={s.kind} estimate={s.amountIsEstimate} size={size} />,
        when: trouble === null ? words.when(s.rule, resting(s) ? null : (s.next?.date ?? null)) : <span className="up-warn">{trouble}</span>,
      })}
      title={s.description}
      muted={resting(s)}
      {...(isMonthly(s) || s.monthlyMinor === 0 || resting(s) || s.kind === 'transfer' ? {} : { trailingMeta: t('upcoming.perMonth', { amount: words.money(s.monthlyMinor) }) })}
      href={hrefOf(to)}
      onOpen={() => go(to)}
    />
  );
}

/** En ancho, una tabla: lo que en estrecho cabe en dos líneas aquí tiene su columna, con lo que cada uno pesa al mes. */
function Wide({ group }: { group: FixedGroup }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const troubleOf = useTrouble();
  const accounts = useAccounts({ includeArchived: true }).data;
  const name = (id: string | null) => accounts?.find((a) => a.id === id)?.name ?? '';
  const live = group.id !== 'paused' && group.id !== 'ended';
  const columns: TableColumn<ScheduleView>[] = [
    {
      key: 'name', header: t('upcoming.col.name'), grow: true,
      render: (s) => {
        const trouble = troubleOf(s);
        return (
          <span className="up-cell">
            <a href={hrefOf(hrefFor({ type: 'schedule', id: s.id }, ws))}>{s.description}</a>
            {trouble === null ? null : <span className="up-warn">{trouble}</span>}
          </span>
        );
      },
    },
    { key: 'rule', header: t('upcoming.col.rule'), width: '15rem', hideStacked: true, render: (s) => words.rule(s.rule) },
    { key: 'next', header: t('upcoming.col.next'), width: '7rem', render: (s) => (live && s.next !== null ? words.short(s.next.date) : '') },
    { key: 'account', header: t('upcoming.col.account'), width: '14rem', hideStacked: true, render: (s) => (s.kind === 'transfer' ? `${name(s.accountId)} → ${name(s.toAccountId)}` : name(s.accountId)) },
    { key: 'amount', header: t('upcoming.col.amount'), align: 'end', numeric: true, width: '10rem', render: (s) => <FixedAmount minor={s.amountMinor} kind={s.kind} estimate={s.amountIsEstimate} size="table" plain={!live} /> },
    ...(live && group.id !== 'transfer'
      ? [{ key: 'month', hideStacked: true, header: t('upcoming.col.month'), align: 'end' as const, numeric: true, width: '10rem', render: (s: ScheduleView) => (onceOn(s.rule) === null ? <FixedAmount minor={s.monthlyMinor} kind={s.kind} size="table" plain /> : null) }]
      : []),
  ];
  const label = t(`upcoming.group.${group.id}`);
  return (
    <section className="up-part" aria-labelledby={`up-g-${group.id}`} data-rest={!live || undefined}>
      <h2 id={`up-g-${group.id}`} className="t-title-lg">{label}</h2>
      <Table variant="summary" caption={label} columns={columns} rows={group.items} rowKey={(s) => s.id} onRowClick={(s) => go(hrefFor({ type: 'schedule', id: s.id }, ws))} />
    </section>
  );
}
