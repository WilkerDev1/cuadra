// Personas: cuánto te deben y cuánto debes, y quién. Primero lo vencido y luego lo que más falta (el orden lo da el núcleo).
import { useDeferredValue, useMemo, useState } from 'react';
import { useSearchParams } from 'react-router';
import { HandCoins, Search, UserPlus } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCurrency, useMoneyFormat, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useOpenCard } from '../../../app/registry/open';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import type { ContactBalance, ContactSummary, DebtSide } from '../../../core';
import { useT } from '../../../i18n';
import { formatDateShort } from '../../../i18n/format';
import { AmountText, Banner, Button, cx, EmptyState, IconButton, InOut, Input, List, ListGroup, ListItem, PageHeader, Skeleton, Table, type TableColumn } from '../../../ui';
import { dueText, groupPeople, positionOf, remindedText, standingOf } from '../logic/people';
import { sideWord, usePlace } from '../use';
import '../people.css';

/** Con menos, se ven todas de un vistazo. */
const SEARCH_FROM = 9;

export function Component() {
  const t = useT();
  const { go, open } = usePlace();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const wide = atLeast(useBreakpoint(), 'expanded');
  const [params, setParams] = useSearchParams();
  const asked = params.get('lado');
  const side: DebtSide | null = asked === 'owed' || asked === 'owe' ? asked : null;
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const everyone = useCuadraQuery(queryDefs.contacts(ws));
  const q = useCuadraQuery({ ...queryDefs.contacts(ws, { ...(side === null ? {} : { side }), ...(query === '' ? {} : { text: query }) }), keepPrevious: true });
  const [reminded] = useWorkspaceSetting('contacts.reminded');
  const opened = useOpenCard('personas');
  const keys = useListKeys({ rows: q.data?.items.map((c) => c.id) ?? [], ...(opened === null ? {} : { onMove: (id: string) => go(`personas/${id}`, true) }) });

  const filter = (next: DebtSide) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        if (side === next) out.delete('lado');
        else out.set('lado', next);
        return out;
      },
      { replace: true },
    );

  const header = (
    <PageHeader
      title={t('contacts.title')}
      actions={
        <>
          <IconButton icon={UserPlus} label={t('contacts.new')} onClick={() => go('personas/nueva')} />
          <Button icon={HandCoins} onClick={() => go('personas/fiar')}>
            {t('contacts.charge')}
          </Button>
        </>
      }
    />
  );
  if (q.isError) return <>{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('contacts.retry')}</Button>}>{t('contacts.error')}</Banner></>;
  if (q.data === undefined) return <>{header}<Skeleton rows={6} /></>;

  const { items, totals, unnamed } = q.data;
  const nobody = everyone.data !== undefined && everyone.data.items.length === 0;
  const loose = query === '' ? positionOf(unnamed, side) : null;
  if (nobody && loose === null) {
    return (
      <div className="ppl">
        {header}
        <EmptyState message={t('contacts.empty')} action={<Button variant="filled" icon={HandCoins} onClick={() => go('personas/fiar')}>{t('contacts.charge')}</Button>} />
      </div>
    );
  }

  const facts = (c: ContactSummary): string => {
    const standing = standingOf(c);
    if (standing === 'clear') return c.lastDate === null ? '' : t('contacts.last', { date: formatDateShort(c.lastDate, today) });
    const other = side === null && c.owedMinor > 0 && c.oweMinor > 0 ? t('contacts.also', { amount: money(c.oweMinor) }) : null;
    return [dueText(c.nextDueDate, today, t), c.owedMinor > 0 ? remindedText(reminded?.[c.id], today, t) : null, other].filter((x) => x !== null).join(' · ');
  };
  const act = (c: ContactSummary) => {
    const p = positionOf(c, side);
    if (p === null) return undefined;
    return (
      <Button size="sm" aria-label={t(p.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: c.name })} onClick={() => go(`personas/cobrar?persona=${c.id}&lado=${p.side}`)}>
        {t(p.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
      </Button>
    );
  };
  const looseRow = loose === null ? null : (
    <ListItem
      title={t('contacts.unnamed')}
      meta={t('contacts.unnamed.meta')}
      trailing={<AmountText minor={loose.minor} currency={currency} neutral />}
      trailingMeta={sideWord(loose.side)}
      {...open(`deudas?lado=${loose.side}`)}
    />
  );

  const columns: TableColumn<ContactSummary>[] = [
    { key: 'name', header: t('contacts.col.name'), grow: true, render: (c) => <a className="ppl-link truncate" {...link(open(`personas/${c.id}`))}>{c.name}</a> },
    ...(side === 'owe' ? [] : [{ key: 'owed', header: t('contacts.side.owed'), align: 'end' as const, numeric: true, render: (c: ContactSummary) => cell(c.owedMinor), footer: total(totals.owedMinor) }]),
    ...(side === 'owed' ? [] : [{ key: 'owe', header: t('contacts.side.owe'), align: 'end' as const, numeric: true, render: (c: ContactSummary) => cell(c.oweMinor), footer: total(totals.oweMinor) }]),
    { key: 'due', header: t('contacts.col.due'), width: '11rem', render: (c) => <span className={cx(standingOf(c) === 'overdue' && 'ppl-late')}>{standingOf(c) === 'clear' ? '' : (dueText(c.nextDueDate, today, t) ?? '')}</span> },
    { key: 'last', header: t('contacts.col.last'), width: '7rem', render: (c) => (c.lastDate === null ? '' : formatDateShort(c.lastDate, today)) },
    { key: 'act', header: t('contacts.col.act'), align: 'end', width: '6.5rem', render: (c) => <span onClick={(e) => e.stopPropagation()}>{act(c)}</span> },
  ];
  function cell(minor: number) {
    return minor === 0 ? '' : <AmountText minor={minor} currency={currency} size="table" neutral />;
  }
  function total(minor: number) {
    return query !== '' ? null : <AmountText minor={minor} currency={currency} size="table" neutral />;
  }

  const groups = groupPeople(items);
  return (
    <div className="ppl">
      {header}
      <InOut
        inLabel={t('contacts.side.owed.many')}
        outLabel={t('contacts.side.owe.many')}
        inMinor={totals.owedMinor}
        outMinor={totals.oweMinor}
        currency={currency}
        pressed={side === 'owed' ? 'in' : side === 'owe' ? 'out' : null}
        onOpenIn={() => filter('owed')}
        onOpenOut={() => filter('owe')}
        {...lateMeta(totals)}
      />
      {side === null && query === '' ? <Alike /> : null}
      {(everyone.data?.items.length ?? 0) < SEARCH_FROM ? null : (
        <Input type="search" className="ppl-search" aria-label={t('contacts.search')} placeholder={t('contacts.search')} value={text} suffix={<Search aria-hidden="true" />} onChange={(e) => setText(e.currentTarget.value)} />
      )}
      <div ref={keys.ref}>
        {items.length === 0 && looseRow === null ? (
          <EmptyState variant="no-results" rows={2} message={query === '' ? t(side === 'owe' ? 'contacts.none.owe' : 'contacts.none.owed') : t('contacts.none.search', { text: query })} />
        ) : wide ? (
          <>
            {items.length === 0 ? null : <Table variant="summary" caption={t('contacts.title')} columns={columns} rows={items} rowKey={(c) => c.id} selectedKey={opened} scroll={false} footer={query === '' && looseRow === null} onRowClick={(c) => go(`personas/${c.id}`)} />}
            {looseRow === null ? null : <List className="ppl-loose">{looseRow}</List>}
          </>
        ) : (
          <div role="list" aria-label={t('contacts.title')}>
            {groups.map((g) => (
              <ListGroup key={g.id} label={t(`contacts.group.${g.id}`)}>
                {g.items.map((c) => {
                  const p = positionOf(c, side);
                  const meta = facts(c);
                  return (
                    <ListItem
                      key={c.id}
                      rowId={c.id}
                      title={c.name}
                      muted={!c.active}
                      selected={opened === c.id}
                      {...(meta === '' ? {} : { meta })}
                      {...(p === null ? {} : { trailing: <AmountText minor={p.minor} currency={currency} neutral />, trailingMeta: sideWord(p.side), control: act(c) })}
                      {...open(`personas/${c.id}`)}
                    />
                  );
                })}
              </ListGroup>
            ))}
            {looseRow === null ? null : <ListGroup label={t('contacts.group.unnamed')}>{looseRow}</ListGroup>}
          </div>
        )}
      </div>
    </div>
  );

  function lateMeta(b: ContactBalance): { inMeta?: string; outMeta?: string } {
    return {
      ...(b.owedOverdueMinor > 0 ? { inMeta: t('contacts.overdue', { amount: money(b.owedOverdueMinor) }) } : {}),
      ...(b.oweOverdueMinor > 0 ? { outMeta: t('contacts.overdue', { amount: money(b.oweOverdueMinor) }) } : {}),
    };
  }
}

/** Un enlace dentro de una fila de tabla: el clic normal lo atiende la fila; con Ctrl se abre aparte. */
const link = ({ href }: { href: string }) => ({
  href,
  onClick: (e: React.MouseEvent) => {
    if (e.metaKey || e.ctrlKey || e.shiftKey) e.stopPropagation();
    else e.preventDefault();
  },
});

/** Dos que parecen la misma persona. Se juntan al tocar y se puede deshacer; decir que no, tampoco pregunta. */
function Alike() {
  const t = useT();
  const cuadra = useCuadra();
  const ws = useWorkspaceId();
  const reversible = useReversible();
  const pairs = useCuadraQuery(queryDefs.contactDuplicates(ws)).data;
  const [distinct, setDistinct] = useWorkspaceSetting('contacts.distinct');
  const [busy, setBusy] = useState(false);
  const pair = useMemo(() => (distinct === undefined ? undefined : pairs?.find((p) => !distinct.includes(pairKey(p.keep.id, p.drop.id)))), [pairs, distinct]);
  if (pair === undefined || distinct === undefined) return null;
  const { keep, drop, reason } = pair;
  const merge = async () => {
    setBusy(true);
    await reversible(
      async () => {
        await cuadra.fields.mergeOptions(drop.id, keep.id);
        return () => cuadra.contacts.unmerge(drop.id);
      },
      { key: 'contacts.toast.merged', params: { name: keep.name, other: drop.name } },
    );
    setBusy(false);
  };
  const apart = () =>
    void reversible(
      async () => {
        await setDistinct([...distinct, pairKey(keep.id, drop.id)]);
        return () => setDistinct(distinct);
      },
      { key: 'contacts.toast.apart', params: { name: keep.name, other: drop.name } },
    );
  return (
    <section className="ppl-alike" aria-label={t('contacts.alike')}>
      <p>
        <span className="t-title">{t('contacts.alike.pair', { a: drop.name, b: keep.name })}</span>
        <span className="t-body-sm">{t(`contacts.duplicate.${reason}`)}</span>
      </p>
      <div className="ppl-alike__do">
        <Button size="sm" loading={busy} onClick={() => void merge()}>{t('contacts.alike.merge')}</Button>
        <Button size="sm" variant="ghost" onClick={apart}>{t('contacts.alike.apart')}</Button>
      </div>
    </section>
  );
}
const pairKey = (a: string, b: string): string => [a, b].sort().join('+');
