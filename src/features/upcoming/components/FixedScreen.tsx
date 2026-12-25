// Fijos y Suscripciones son la misma pantalla: una suscripción es un fijo, y aparte se leería dos veces la misma fila. Lo que
// cambia es cuáles se miran, y va en la dirección. Se leen por lo que cuestan al mes y al año, no por cuándo tocan: eso es la
// Agenda.
import { useContext, useMemo, useState } from 'react';
import { LayoutGrid, Plus, Scissors } from 'lucide-react';
import { useCategoryIn } from '../../../app/data/categories';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModule } from '../../../app/registry/hooks';
import { InspectorContext, InspectorPanel, RestPanel, useOpenDetail } from '../../../app/registry/inspector';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { thingMark } from '../../../app/registry/marks';
import { useGo } from '../../../app/registry/navigation';
import { Start, type StartItem } from '../../../app/registry/start';
import { atLeast, useBreakpoint } from '../../../app/state/breakpoint';
import { useToday } from '../../../app/state/day';
import { COMMON_SERVICES, matchService, onceOn, type Id, type ScheduleView, type SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, ButtonGroup, FEW, List, PageHeader, Pieces, Skeleton, spaceInitial, WideRow, type PageCreate, type Tint } from '../../../ui';
import { asksOf } from '../logic/asks';
import { cuttable, groupFixed, resting } from '../logic/fixed';
import { newFixedPath } from '../logic/form';
import { isNews, noteOf, tintOf } from '../logic/subscription';
import { AskCard } from './AskCard';
import { FixedPiece } from './FixedPiece';
import { FixedExport, FixedTable } from './FixedTable';
import { Ideas, MORE, MoreFixed, StartFixed, useIdeas } from './Ideas';
import { useItemMark } from './ItemMark';
import { tileLook } from './looks';
import { Mosaic, mosaicOf, type MosaicItem } from './Mosaic';
import { Mark, NoteText } from './Note';
import { TableToggle, useTableView } from './TableView';
import { TryCut } from './TryCut';
import { useTrouble } from './trouble';
import { useWords } from './words';

type Which = 'all' | 'subs';
/** De entrada, los servicios más corrientes: con «Otra cosa», ocho. */
const SERVICES = 7;
const NONE: ReadonlySet<Id> = new Set();

export function FixedScreen({ which }: { which: Which }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const words = useWords();
  const currency = useCurrency();
  const wide = atLeast(useBreakpoint(), 'medium');
  const beside = useContext(InspectorContext).mode === 'inspector';
  const opened = useOpenDetail();
  const table = useTableView();
  const hasSubs = useModule('subscriptions');
  const list = useCuadraQuery(queryDefs.schedules(ws));
  const monthly = useCuadraQuery(queryDefs.monthlyFixed(ws));
  const subs = useCuadraQuery({ ...queryDefs.subscriptions(ws), enabled: hasSubs });
  const ideas = useIdeas(which === 'subs');
  const category = useCategoryIn();
  const mark = useItemMark();
  const [cut, setCut] = useState<ReadonlySet<Id>>(NONE);
  const [cutting, setCutting] = useState(false);
  const mine = useMemo(() => new Map([...(subs.data?.active ?? []), ...(subs.data?.cancelled ?? [])].map((s) => [s.scheduleId, s])), [subs.data]);
  const asks = useMemo(
    () => asksOf([...mine.values()], ideas.data ?? [], today),
    [mine, ideas.data, today],
  );

  const title = t(which === 'all' ? 'upcoming.fixed' : 'subscriptions.title');
  const fresh = which === 'all' ? newFixedPath(ws) : newFixedPath(ws, { subscription: true });
  const bare = <PageHeader title={title} />;
  const failed = [list, monthly, subs].find((q) => q.isError);
  if (failed !== undefined)
    return (
      <div className="up">
        {bare}
        <Banner tone="error" action={<Button onClick={() => void failed.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner>
      </div>
    );
  // Mientras no se sabe si hay algo, sin botón de crear: en blanco no lo lleva, y parpadeaba.
  if (list.data === undefined || monthly.data === undefined || (hasSubs && subs.data === undefined)) return <div className="up">{bare}<Skeleton rows={7} /></div>;

  const shown = which === 'all' ? list.data : list.data.filter((s) => mine.has(s.id));
  const running = shown.filter((s) => !resting(s));
  const actions = (
    <>
      {table ? <FixedExport list={shown} title={title} /> : null}
      {shown.length === 0 ? null : <TableToggle icon={LayoutGrid} label={t('upcoming.fixed.table.off')} />}
    </>
  );
  const create: PageCreate = {
    label: t(which === 'all' ? 'upcoming.new' : 'subscriptions.add'),
    short: t(which === 'all' ? 'upcoming.new.short' : 'subscriptions.add.short'),
    at: 'title',
    onSelect: () => go(fresh),
  };
  const services: StartItem[] = COMMON_SERVICES.filter((s) => ![...mine.values()].some((m) => matchService(m.description)?.key === s.key)).map((s) => ({
    id: s.key, label: s.name, children: spaceInitial(s.name), tint: tintOf(s.name), to: newFixedPath(ws, { subscription: true, name: s.name }),
  }));

  const groups = groupFixed(shown);
  const over = which === 'subs' && (subs.data?.savedYearlyMinor ?? 0) > 0 ? t('subscriptions.over.saved', { amount: words.money(subs.data!.savedYearlyMinor) }) : null;
  const rows = (some: typeof groups) =>
    some.map((g) => (
      <section key={g.id} className="up-part" aria-labelledby={g.id === 'expense' && (groups.length === 1 || which === 'subs') ? undefined : `up-g-${g.id}`}>
        {g.id === 'expense' && (groups.length === 1 || which === 'subs') ? null : (
          <div className="up-part__head">
            <h2 id={`up-g-${g.id}`} className="t-title-lg">{t(which === 'subs' && g.id === 'ended' ? 'subscriptions.over' : `upcoming.group.${g.id}`)}</h2>
            {g.id === 'income' ? <AmountText minor={monthly.data!.inMinor} currency={currency} neutral /> : g.id === 'ended' && over !== null ? <span className="t-body-sm">{over}</span> : null}
          </div>
        )}
        <List label={t(`upcoming.group.${g.id}`)}>{g.items.map((s) => <Row key={s.id} s={s} sub={mine.get(s.id)} all={mine} selected={opened === hrefFor({ type: 'schedule', id: s.id }, ws)} />)}</List>
      </section>
    ));

  // Sin ninguna en marcha, se crea desde las sugerencias: la cabecera no lo repite.
  if (which === 'all' && list.data.length === 0) return <div className="up">{bare}<StartFixed /></div>;
  if (which === 'subs' && running.length === 0)
    return (
      <div className="up">
        {asks.some((a) => a.kind === 'idea') ? <PageHeader title={title} create={create} actions={actions} /> : bare}
        {asks.some((a) => a.kind === 'idea') ? <Ideas max={6} paying /> : ideas.isPending ? null : (
          <Start ask={t('subscriptions.empty')} said={t('subscriptions.none')} items={[...services.slice(0, SERVICES), { id: 'other', label: t('upcoming.goal.common.other'), icon: Plus, tint: 8, to: fresh }]} />
        )}
        {rows(groups)}
      </div>
    );

  const out = groups.find((g) => g.id === 'expense')?.items ?? [];
  const [monthMinor, yearMinor] = which === 'all' ? [monthly.data.outMinor, monthly.data.outYearlyMinor] : [subs.data!.monthlyMinor, subs.data!.yearlyMinor];
  // Las que aún no se cobran no suman: tampoco se dibujan.
  const paid = out.filter((s) => mine.get(s.id)?.status !== 'trial');
  const inMinor = which === 'all' ? monthly.data.inMinor : 0;
  const few = which === 'all' && list.data.length <= FEW;
  const alone = few && list.data.length === 1;

  const open = (s: ScheduleView) => () => go(hrefFor({ type: 'schedule', id: s.id }, ws));
  const look = (s: ScheduleView): { tint: Tint; icon: MosaicItem['icon'] } => {
    if (mine.has(s.id)) return { tint: tintOf(s.description), icon: spaceInitial(s.description) };
    const own = category(s.values);
    const { icon: Icon, tint } = own === null && s.debtId !== null ? thingMark('debt') : tileLook(own ?? { label: s.description });
    return { tint, icon: <Icon /> };
  };
  const tiles = paid.map((s): MosaicItem => ({ id: s.id, name: s.description, monthlyMinor: s.monthlyMinor, onOpen: open(s), ...look(s) }));
  const kinds = new Map(paid.map((s) => [s.id, category(s.values)]));
  const drawn = few || table ? [] : mosaicOf(tiles, (i) => { const c = kinds.get(i.id) ?? null; return { id: c?.id ?? '', name: c?.label ?? t('upcoming.budget.none') }; }, wide);
  const cuts = cuttable(shown, new Set(mine.keys())).filter((s) => mine.get(s.id)?.status !== 'trial');
  const saved = cuts.reduce((n, s) => (cut.has(s.id) ? n + s.monthlyMinor : n), 0);
  const tryCut = (
    <TryCut cut={cut} onCut={setCut} items={cuts.map((s) => ({ id: s.id, name: s.description, mark: mine.has(s.id) ? <Mark name={s.description} /> : mark(s), monthlyMinor: s.monthlyMinor, yearlyMinor: s.yearlyMinor }))} />
  );

  return (
    <div className="up">
      <PageHeader title={title} create={create} actions={actions} />
      {alone ? null : (
        <div className="up-sum">
          <section className="up-head__figure" aria-label={title}>
            <p className="up-head__label">{t(which === 'subs' ? 'subscriptions.month' : monthly.data.approximate ? 'upcoming.monthly.about' : 'upcoming.monthly')}</p>
            <AmountText minor={monthMinor - saved} currency={currency} size="l" neutral animate />
            <p className="up-head__meta">
              {t('subscriptions.year', { amount: words.money(yearMinor - cuts.reduce((n, s) => (cut.has(s.id) ? n + s.yearlyMinor : n), 0)) })}
              {inMinor > 0 && monthMinor > inMinor ? <span className="up-warn">{t('upcoming.monthly.short', { in: words.money(inMinor), net: words.money(monthMinor - inMinor) })}</span> : null}
            </p>
          </section>
          {few || !hasSubs ? null : (
            <ButtonGroup<Which>
              label={t('upcoming.fixed')}
              value={which}
              onChange={(w) => go(`/e/${ws}/por-venir/${w === 'all' ? 'fijos' : 'suscripciones'}`)}
              options={[{ value: 'all', label: t('upcoming.fixed.all') }, { value: 'subs', label: t('subscriptions.title') }]}
            />
          )}
        </div>
      )}
      {drawn.length === 0 ? null : <Mosaic items={drawn} inMinor={inMinor} leftMinor={inMinor - monthMinor + saved} cut={cut} wide={wide} />}
      {table ? null : <AskCard asks={asks} paying={which === 'subs'} onCut={(ids) => { setCut(new Set(ids)); setCutting(true); }} />}
      {table || few || beside || cuts.length === 0 ? null : <Button className="up-cutting" variant="secondary" icon={Scissors} onClick={() => setCutting(true)}>{t('upcoming.cut')}</Button>}
      {table ? <FixedTable list={shown} title={title} selected={opened} />
        : few ? <Pieces label={title}>{groups.flatMap((g) => g.items).map((s) => <FixedPiece key={s.id} s={s} alone={alone} />)}</Pieces>
        : rows(groups)}
      {table ? null : which === 'all' ? <MoreFixed names={list.data.map((s) => s.description)} />
        : running.length > FEW || asks.some((a) => a.kind === 'idea') || ideas.isPending ? null : <Start more ask={t('subscriptions.more')} items={services.slice(0, MORE)} />}
      {table || cuts.length === 0 ? null : beside ? <RestPanel title={t('upcoming.cut')}>{tryCut}</RestPanel>
        : cutting ? <InspectorPanel title={t('upcoming.cut')} onClose={() => setCutting(false)}>{tryCut}</InspectorPanel> : null}
    </div>
  );
}

/** Lo que pesa al mes, y al lado lo que es al año. Debajo, cuándo cae y lo que tenga de nuevo. */
function Row({ s, sub, all, selected }: { s: ScheduleView; sub: SubscriptionView | undefined; all: ReadonlyMap<Id, SubscriptionView>; selected: boolean }) {
  const t = useT();
  const go = useGo();
  const words = useWords();
  const today = useToday();
  const mark = useItemMark();
  const trouble = useTrouble()(s);
  const to = hrefFor({ type: 'schedule', id: s.id }, useWorkspaceId());
  const rest = resting(s);
  const once = onceOn(s.rule) !== null;
  const note = sub === undefined ? null : noteOf(sub, today);
  const news = trouble ?? (sub !== undefined && note !== null && note.kind !== 'next' && note.kind !== 'paused' ? <NoteText sub={sub} all={[...all.values()]} brief /> : null);
  return (
    <WideRow
      rowId={s.id}
      lead={sub === undefined ? mark(s) : <Mark name={s.description} />}
      title={s.description}
      cells={[
        { id: 'when', value: rest ? words.rule(s.rule) : words.when(s.rule, s.next?.date ?? null) },
        { id: 'news', value: news, ...(trouble !== null || isNews(note) ? { tone: 'warn' as const } : {}) },
      ]}
      amount={<FixedAmount minor={once || rest ? s.amountMinor : s.monthlyMinor} kind={s.kind} estimate={s.amountIsEstimate} plain />}
      {...(once || rest || s.kind === 'transfer' ? {} : { trailingMeta: t('upcoming.perYear', { amount: words.money(s.yearlyMinor) }) })}
      muted={rest}
      selected={selected}
      href={hrefOf(to)}
      onOpen={() => go(to)}
    />
  );
}
