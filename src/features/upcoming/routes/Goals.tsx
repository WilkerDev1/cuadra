// Por venir → Apartados: lo que está guardado para algo, y cuánto le falta a cada cosa.
import { ChevronRight, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import type { GoalView } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Chip, EmptyState, HeroAmount, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { ArrivalLine } from '../components/ArrivalLine';
import { GoalLine } from '../components/goals';
import { useWords } from '../components/words';
import '../upcoming.css';

const COMMON = ['emergency', 'christmas', 'trip', 'school', 'home'] as const;

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const q = useCuadraQuery(queryDefs.goalsOverview(ws));
  const fresh = `/e/${ws}/por-venir/apartados/nuevo`;
  const header = (
    <PageHeader
      title={t('upcoming.goals')}
      actions={
        <Button variant="secondary" icon={Plus} onClick={() => go(fresh)}>
          {t('upcoming.goal.new')}
        </Button>
      }
    />
  );
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (q.data === undefined) return <div className="up">{header}<Skeleton rows={6} /></div>;
  const { savedMinor, availableMinor, open, closed } = q.data;
  const row = (g: GoalView) => {
    const to = hrefFor({ type: 'goal', id: g.id }, ws);
    return (
      <ListItem
        key={g.id}
        className="up-under up-row"
        title={g.name}
        muted={g.state === 'closed'}
        trailing={<AmountText minor={g.savedMinor} currency={currency} neutral />}
        {...(g.targetMinor === null ? {} : { trailingMeta: t('upcoming.goal.of', { amount: words.money(g.targetMinor) }) })}
        href={hrefOf(to)}
        onOpen={() => go(to)}
        control={
          <GoalLine g={g}>
            {g.state === 'closed' ? null : <Button size="sm" variant="secondary" onClick={() => go(`${to}?mover=apartar`)} aria-label={t('upcoming.goal.putIn', { name: g.name })}>{t('upcoming.goal.put')}</Button>}
          </GoalLine>
        }
      />
    );
  };
  return (
    <div className="up">
      {/* Sin ninguno, el botón de crear son las sugerencias. */}
      {open.length === 0 ? <PageHeader title={t('upcoming.goals')} /> : header}
      {open.length === 0 ? null : (
        <HeroAmount
          label={t('upcoming.goal.saved')}
          minor={savedMinor}
          currency={currency}
          meta={
            <Link to={`/e/${ws}/cuentas`} className="up-hero__link">
              {t('upcoming.goal.available', { amount: words.money(availableMinor) })}
              <ChevronRight aria-hidden="true" />
            </Link>
          }
        />
      )}
      <ArrivalLine />
      {open.length > 0 ? <List label={t('upcoming.goals')}>{open.map(row)}</List> : (
        <EmptyState
          message={t('upcoming.goal.empty')}
          action={
            <span className="up-chips">
              {COMMON.map((c) => {
                const name = t(`upcoming.goal.common.${c}`);
                return <Chip key={c} onClick={() => go(`${fresh}?cual=${encodeURIComponent(name)}`)}>{name}</Chip>;
              })}
              <Chip icon={Plus} onClick={() => go(fresh)}>{t('upcoming.goal.common.other')}</Chip>
            </span>
          }
        />
      )}
      {closed.length === 0 ? null : (
        <section className="up-part" aria-labelledby="up-closed">
          <h2 id="up-closed" className="t-title-lg">{t('upcoming.goal.closedOnes')}</h2>
          <List label={t('upcoming.goal.closedOnes')}>{closed.map(row)}</List>
        </section>
      )}
    </div>
  );
}
