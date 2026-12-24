// Personas: cuánto te deben y cuánto debes, para cuándo y quién. Primero lo que urge; en ancho, con su ficha al lado o, sin
// nadie elegido, lo que toca hoy. La tabla del contador es la misma lista vista de otra forma (`?vista=tabla`).
import { useDeferredValue, useId, useMemo, useState, type ReactNode } from 'react';
import { useSearchParams } from 'react-router';
import { HandCoins, List as ListIcon, Search, ShoppingBasket, Table2, UserPlus } from 'lucide-react';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { useCurrency, useMoneyFormat, useWorkspaceId, useWorkspaceSetting } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useReversible } from '../../../app/data/useReversible';
import { useOpenCard } from '../../../app/registry/open';
import { useToday } from '../../../app/state/day';
import { useListKeys } from '../../../app/state/useListKeys';
import { DUE_WHEN, type ContactSummary, type DueWhen } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, Banner, Button, EmptyState, FEW, IconButton, Input, LongList, PageHeader, PersonMark, Pieces, Skeleton, SplitButton, WideRow, type ListItemProps } from '../../../ui';
import { peopleView, partText, type PeopleFilter, type PersonRow } from '../logic/agenda';
import { creditTexts, crowdOf, positionOf, remindedText } from '../logic/people';
import { PeopleHead } from '../components/PeopleHead';
import { PeopleExport, PeopleTable } from '../components/PeopleTable';
import { PersonPiece } from '../components/PersonPiece';
import { StartPeople, useHome } from '../components/StartPeople';
import { TodayPanel } from '../components/TodayPanel';
import { WhoMark } from '../components/WhoMark';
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
  const [params, setParams] = useSearchParams();
  const [lado, cuando] = [params.get('lado'), params.get('cuando')];
  const side = lado === 'owed' || lado === 'owe' ? lado : null;
  const when = side === null ? null : (DUE_WHEN.find((w) => w === cuando) ?? null);
  const table = params.get('vista') === 'tabla';
  const [text, setText] = useState('');
  const query = useDeferredValue(text.trim());
  const everyone = useCuadraQuery(queryDefs.contacts(ws));
  const found = useCuadraQuery({ ...queryDefs.contacts(ws, query === '' ? {} : { text: query }), keepPrevious: true });
  const outlook = useCuadraQuery(queryDefs.peopleOutlook(ws));
  const [reminded] = useWorkspaceSetting('contacts.reminded');
  const card = useOpenCard('personas');
  const debt = useOpenCard('deudas');
  const opened = card ?? debt;

  const view = useMemo(() => (found.data === undefined || outlook.data === undefined ? null : peopleView(found.data.items, outlook.data, { side, when }, query)), [found.data, outlook.data, side, when, query]);
  const pending = view?.sections.flatMap((s) => s.rows) ?? [];
  const paths = new Map([...pending.map((r) => [r.id, r.contactId === null ? `deudas/${r.debtId}` : `personas/${r.contactId}`] as const), ...(view?.clear ?? []).map((c) => [c.id, `personas/${c.id}`] as const)]);
  const keys = useListKeys({ rows: [...paths.keys()], ...(opened === null ? {} : { onMove: (id: string) => go(paths.get(id)!, true) }) });

  const put = (next: Record<string, string | null>) =>
    setParams(
      (p) => {
        const out = new URLSearchParams(p);
        for (const [k, v] of Object.entries(next)) {
          if (v === null) out.delete(k);
          else out.set(k, v);
        }
        return out;
      },
      { replace: true },
    );
  const filter = (next: PeopleFilter) => put({ lado: next.side, cuando: next.when });

  if (found.isError || everyone.isError || outlook.isError) {
    const again = () => void Promise.all([found.refetch(), everyone.refetch(), outlook.refetch()]);
    return <><PageHeader title={t('contacts.title')} /><Banner tone="error" action={<Button onClick={again}>{t('contacts.retry')}</Button>}>{t('contacts.error')}</Banner></>;
  }
  if (view === null || found.data === undefined || everyone.data === undefined || outlook.data === undefined) return <><PageHeader title={t('contacts.title')} /><Skeleton rows={6} /></>;

  const all = everyone.data;
  const sums = outlook.data;
  const crowd = crowdOf(all.items, all.unnamed, FEW);

  const act = (r: Pick<PersonRow, 'side' | 'contactId' | 'debtId' | 'name'>) => (
    <Button size="sm" aria-label={t(r.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: r.name })} onClick={() => go(r.contactId === null ? `personas/cobrar?deuda=${r.debtId}` : `personas/cobrar?persona=${r.contactId}&lado=${r.side}`)}>
      {t(r.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}
    </Button>
  );
  const last = (c: ContactSummary | null) => (c === null || c.lastDate === null ? null : t('contacts.last', { date: formatShortDate(c.lastDate, today) }));
  const owing = (r: PersonRow, place?: ListItemProps['place']) => {
    // Con parte vencida y parte no, se dice cuánto es lo que urge. Una cuota ya lo dice ella.
    const some = r.part.amountMinor === r.minor || r.part.installment?.amountMinor === r.part.amountMinor ? null : t(`contacts.part.${r.part.when as DueWhen}`, { amount: money(r.part.amountMinor) });
    const other = r.otherMinor === 0 ? null : t(r.side === 'owed' ? 'contacts.also' : 'contacts.alsoOwes', { amount: money(r.otherMinor) });
    const more = [some, r.side === 'owed' ? remindedText(reminded?.[r.who], today, t) : null, other].filter((x) => x !== null).join(' · ');
    return (
      <WideRow
        key={r.id}
        rowId={r.id}
        lead={<WhoMark contactId={r.contactId} name={r.name} />}
        title={r.name}
        cells={[
          { id: 'when', value: partText(r.part, today, money, t), ...(r.part.when === 'overdue' ? { tone: 'warn' as const } : {}) },
          more === '' ? { id: 'more', value: last(r.contact), wide: true } : { id: 'more', value: more },
        ]}
        muted={r.contact?.active === false}
        selected={opened === (r.contactId ?? r.debtId)}
        minor={r.minor}
        currency={currency}
        trailingMeta={sideWord(r.side)}
        action={act(r)}
        {...(place === undefined ? {} : { place })}
        {...open(paths.get(r.id)!)}
      />
    );
  };
  const quiet = (c: ContactSummary, place?: ListItemProps['place']) => (
    <WideRow
      key={c.id}
      rowId={c.id}
      lead={<PersonMark id={c.id} name={c.name} />}
      title={c.name}
      cells={[{ id: 'last', value: [...creditTexts(c, money, t), last(c)].filter((x) => x !== null).join(' · ') }]}
      muted={!c.active}
      selected={opened === c.id}
      {...(place === undefined ? {} : { place })}
      {...open(`personas/${c.id}`)}
    />
  );
  const clear = view.clear.length === 0 ? null : <Group title={t('contacts.group.clear')} tiles items={view.clear} render={quiet} />;

  if (crowd === 'blank') return <div className="ppl"><PageHeader title={t('contacts.title')} /><StartPeople /></div>;
  if (crowd === 'few' && !table) {
    const inPiece = all.items.filter((c) => positionOf(c) !== null);
    return (
      <div className="ppl">
        <PageHeader title={t('contacts.title')} />
        {/* Con una sola, el total es ella. */}
        {inPiece.length < 2 ? null : <PeopleHead outlook={outlook.data} />}
        <Alike />
        {inPiece.length === 0 ? null : <Pieces label={t('contacts.title')}>{inPiece.map((c) => <PersonPiece key={c.id} c={c} alone={inPiece.length === 1} />)}</Pieces>}
        <StartPeople more />
        <div ref={keys.ref}>{clear}</div>
      </div>
    );
  }

  const nobody = pending.length === 0 && view.clear.length === 0;
  return (
    <div className="ppl">
      <PageHeader
        title={t('contacts.title')}
        actions={<>{table ? <PeopleExport list={found.data} /> : null}<IconButton icon={table ? ListIcon : Table2} label={t(table ? 'contacts.table.off' : 'contacts.table')} onClick={() => put({ vista: table ? null : 'tabla' })} /></>}
      />
      {table ? null : <PeopleHead outlook={outlook.data} filter={{ side, when }} onFilter={filter} />}
      {side === null && query === '' && !table ? <Alike /> : null}
      <div className="ppl-bar ppl-bar--find">
        {all.items.length < SEARCH_FROM ? null : (
          <Input type="search" className="ppl-search" aria-label={t('contacts.search')} placeholder={t('contacts.search')} value={text} suffix={<Search aria-hidden="true" />} onChange={(e) => setText(e.currentTarget.value)} />
        )}
        <Begin />
      </div>
      <div ref={keys.ref}>
        {nobody ? (
          <EmptyState message={query === '' ? t(side === 'owe' ? 'contacts.none.owe' : 'contacts.none.owed') : t('contacts.none.search', { text: query })} {...(side === null ? {} : { action: <Button onClick={() => filter({ side: null, when: null })}>{t('contacts.all')}</Button> })} />
        ) : table ? (
          <PeopleTable list={found.data} whole={query === ''} selected={opened} />
        ) : (
          <>
            {view.sections.map((s) => (
              <Group key={s.id} title={t(`contacts.when.${s.id}`)} items={s.rows} render={owing} {...(side === null || query !== '' ? {} : { total: <AmountText minor={sums[side].when[s.id]} currency={currency} size="table" neutral /> })} />
            ))}
            {clear}
          </>
        )}
      </div>
      {table ? null : <TodayPanel outlook={outlook.data} items={all.items} />}
    </div>
  );
}

/** Un trozo de la lista con su nombre arriba, que se queda a la vista al bajar. `tiles`: con sitio, varios por renglón. */
function Group<T extends { id: string }>({ title, total, tiles = false, items, render }: { title: string; total?: ReactNode; tiles?: boolean; items: readonly T[]; render: (item: T, place?: ListItemProps['place']) => ReactNode }) {
  const id = useId();
  return (
    <section className="ui-listgroup ppl-group" data-tiles={tiles || undefined} aria-labelledby={id}>
      <div className="ui-listgroup__head">
        <h2 id={id}>{title}</h2>
        {total === undefined ? null : <span className="ui-listgroup__total">{total}</span>}
      </div>
      <LongList items={items} keyOf={(x) => x.id} label={title} estimate={76}>{render}</LongList>
    </section>
  );
}

/** Empezar algo con alguien, en un solo sitio: lo de todos los días a la vista y lo demás en su flecha. */
function Begin() {
  const t = useT();
  const { go } = usePlace();
  const home = useHome();
  const person = { id: 'person', label: t('contacts.new'), icon: UserPlus, onSelect: () => go('personas/nueva') };
  const owe = { id: 'owe', label: t(home ? 'contacts.start.owe' : 'contacts.owe.title'), icon: ShoppingBasket, onSelect: () => go(home ? 'deudas/nueva?lado=owe' : 'personas/fiar?lado=owe') };
  return (
    <SplitButton icon={HandCoins} menuLabel={t('contacts.more.people')} items={[owe, person]} onClick={() => go(home ? 'deudas/nueva?lado=owed' : 'personas/fiar')}>
      {t(home ? 'contacts.lend' : 'contacts.charge')}
    </SplitButton>
  );
}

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
