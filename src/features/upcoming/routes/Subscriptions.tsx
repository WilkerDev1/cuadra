import { Check, Plus, X } from 'lucide-react';
import { useMoneyFormat, useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { COMMON_SERVICES, type ScheduleRule, type SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Chip, EmptyState, HeroAmount, IconButton, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { Mark, NoteText } from '../components/Note';
import { undoAction, withAction } from '../components/answers';
import { useRowParts } from '../components/rowParts';
import { FixedAmount, useWords } from '../components/words';
import { newFixedPath } from '../logic/form';
import '../upcoming.css';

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
      actions={
        <Button variant="secondary" icon={Plus} onClick={() => go(newFixedPath(ws, { subscription: true }))}>
          {t('subscriptions.add')}
        </Button>
      }
    />
  );
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('subscriptions.retry')}</Button>}>{t('subscriptions.error')}</Banner></div>;
  if (q.data === undefined) return <div className="up">{header}<Skeleton rows={6} /></div>;
  const { active, cancelled, monthlyMinor, yearlyMinor, savedYearlyMinor } = q.data;
  const all = [...active, ...cancelled];

  const row = (s: SubscriptionView) => (
    <ListItem
      key={s.scheduleId}
      lead={<Mark name={s.description} />}
      title={s.description}
      name={s.description}
      meta={<NoteText sub={s} all={all} />}
      muted={s.status === 'cancelled' || s.status === 'finished' || s.status === 'paused'}
      trailing={<AmountText minor={s.amountMinor} currency={currency} neutral />}
      trailingMeta={words.rule(s.rule)}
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
                    <Button size="sm" variant="secondary" icon={Check} loading={accept.isPending && accept.variables === s.key} onClick={() => accept.mutate(s.key)} aria-label={`${t('subscriptions.found.yes')}: ${s.draft.description}`}>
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
        <EmptyState
          message={t('subscriptions.empty')}
          action={COMMON_SERVICES.slice(0, 6).map((s) => (
            <Chip key={s.key} onClick={() => go(newFixedPath(ws, { subscription: true, name: s.name }))}>
              {s.name}
            </Chip>
          ))}
        />
      )}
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
