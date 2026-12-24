import { Plus, X } from 'lucide-react';
import { FixedAmount } from '../../../app/data/FixedAmount';
import { undoAction, withAction } from '../../../app/data/answers';
import { useMoneyFormat, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { COMMON_SERVICES, matchService, type ScheduleRule, type SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { Start, type StartItem } from '../../../app/registry/start';
import { AmountText, Banner, Button, FEW, HeroAmount, IconButton, List, ListItem, PageHeader, Skeleton, spaceInitial } from '../../../ui';
import { Mark, NoteText } from '../components/Note';
import { useRowParts } from '../components/rowParts';
import { MORE } from '../components/Ideas';
import { useWords } from '../components/words';
import { newFixedPath } from '../logic/form';
import { tintOf } from '../logic/subscription';
import '../upcoming.css';

/** De entrada, los más corrientes: con «Otra cosa», ocho. */
const SERVICES = 7;

/** Por venir → Suscripciones: cuánto suman, cada una con lo suyo, y las que se vieron en lo anotado. */
export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const q = useCuadraQuery(queryDefs.subscriptions(ws));
  const seen = useCuadraQuery(queryDefs.subscriptionIdeas(ws));
  const ideas = seen.data ?? [];
  const accept = useCuadraMutation((c, key: string) => withAction(c.subscriptions.accept(ws, key)), {
    successToast: (s) => ({ key: 'subscriptions.toast.added', params: { name: s.value.description } }),
    undo: undoAction,
  });
  const dismiss = useCuadraMutation(async (c, key: string) => ({ value: await c.subscriptions.dismiss(ws, key), warnings: [], auditActionId: null }));
  const words = useWords();
  const parts = useRowParts();

  const header = (
    <PageHeader
      title={t('subscriptions.title')}
      create={{ label: t('subscriptions.add'), onSelect: () => go(newFixedPath(ws, { subscription: true })) }}
    />
  );
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('subscriptions.retry')}</Button>}>{t('subscriptions.error')}</Banner></div>;
  if (q.data === undefined) return <div className="up"><PageHeader title={t('subscriptions.title')} /><Skeleton rows={6} /></div>;
  const { active, cancelled, monthlyMinor, yearlyMinor, savedYearlyMinor } = q.data;
  const all = [...active, ...cancelled];

  /** Los servicios corrientes que aún no están, con su inicial. */
  const services = (taken: readonly SubscriptionView[]): StartItem[] => {
    const has = new Set(taken.map((s) => matchService(s.description)?.key));
    return COMMON_SERVICES.filter((s) => !has.has(s.key)).map((s) => ({ id: s.key, label: s.name, children: spaceInitial(s.name), tint: tintOf(s.name), to: newFixedPath(ws, { subscription: true, name: s.name }) }));
  };

  const row = (s: SubscriptionView) => (
    <ListItem
      key={s.scheduleId}
      lead={<Mark name={s.description} />}
      title={s.description}
      name={s.description}
      {...parts({ amount: (size) => <AmountText minor={s.amountMinor} currency={currency} size={size} neutral />, when: <NoteText sub={s} all={all} /> })}
      trailingMeta={words.rule(s.rule)}
      muted={s.status === 'cancelled' || s.status === 'finished' || s.status === 'paused'}
      href={hrefOf(hrefFor({ type: 'schedule', id: s.scheduleId }, ws))}
      onOpen={() => go(hrefFor({ type: 'schedule', id: s.scheduleId }, ws))}
    />
  );

  return (
    <div className="up">
      {header}
      {active.length === 0 ? null : <HeroAmount label={t('subscriptions.month')} minor={monthlyMinor} currency={currency} meta={t('subscriptions.year', { amount: money(yearlyMinor) })} />}
      {ideas.length === 0 ? null : (
        <section className="up-part" aria-labelledby="subs-ideas">
          <h2 id="subs-ideas" className="t-title-lg">
            {t('subscriptions.found')}
          </h2>
          <List label={t('subscriptions.found')}>
            {ideas.map((s) => (
              <ListItem
                key={s.key}
                lead={<Mark name={s.draft.description} />}
                title={s.draft.description}
                {...parts({
                  amount: (size) => <FixedAmount minor={s.draft.amountMinor} kind="expense" estimate={s.draft.amountIsEstimate ?? false} size={size} plain />,
                  when: words.rule(s.draft.rule as ScheduleRule),
                  control: (
                  <span className="up-answer">
                    <Button size="sm" variant="secondary" loading={accept.isPending && accept.variables === s.key} onClick={() => accept.mutate(s.key)} aria-label={`${t('subscriptions.found.yes')}: ${s.draft.description}`}>
                      {t('subscriptions.found.yes')}
                    </Button>
                    <IconButton size="sm" icon={X} label={t('subscriptions.found.no', { name: s.draft.description })} onClick={() => dismiss.mutate(s.key)} />
                  </span>
                  ),
                })}
              />
            ))}
          </List>
        </section>
      )}
      {active.length > 0 ? <List label={t('subscriptions.title')}>{active.map(row)}</List> : ideas.length > 0 || seen.isPending ? null : (
        <Start ask={t('subscriptions.empty')} said={t('subscriptions.none')} items={[...services([]).slice(0, SERVICES), { id: 'other', label: t('upcoming.goal.common.other'), icon: Plus, tint: 8, to: newFixedPath(ws, { subscription: true }) }]} />
      )}
      {active.length === 0 || active.length > FEW || ideas.length > 0 || seen.isPending ? null : <Start more ask={t('subscriptions.more')} items={services(all).slice(0, MORE)} />}
      {cancelled.length === 0 ? null : (
        <section className="up-part" aria-labelledby="subs-over">
          <h2 id="subs-over" className="t-title-lg">
            {t('subscriptions.over')}
          </h2>
          {savedYearlyMinor === 0 ? null : <p className="t-body-sm">{t('subscriptions.over.saved', { amount: money(savedYearlyMinor) })}</p>}
          <List label={t('subscriptions.over')}>{cancelled.map(row)}</List>
        </section>
      )}
    </div>
  );
}
