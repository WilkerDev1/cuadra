// Por venir → Apartados: lo que está guardado para algo, y cuánto le falta a cada cosa.
import { ChevronRight, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useT } from '../../../i18n';
import { Start } from '../../../app/registry/start';
import { AmountText, Banner, Button, FEW, HeroAmount, List, ListItem, PageHeader, Pieces, Skeleton } from '../../../ui';
import { ArrivalLine } from '../components/ArrivalLine';
import { GoalCard } from '../components/goals';
import { GoalMark, goalIcon } from '../components/looks';
import { MORE } from '../components/Ideas';
import { useWords } from '../components/words';
import { GOAL_STARTS, goalTint, startsLeft, type GoalKind } from '../logic/goalLook';
import '../upcoming.css';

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
      create={{ label: t('upcoming.goal.new'), onSelect: () => go(fresh) }}
    />
  );
  if (q.isError) return <div className="up">{header}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (q.data === undefined) return <div className="up"><PageHeader title={t('upcoming.goals')} /><Skeleton rows={6} /></div>;
  const { savedMinor, availableMinor, open, closed } = q.data;
  const start = (kind: GoalKind) => {
    const name = t(`upcoming.goal.common.${kind}`);
    return { id: kind, label: name, icon: goalIcon(name), tint: goalTint({ name, color: null }), to: `${fresh}?cual=${encodeURIComponent(name)}` };
  };
  const alone = open.length === 1;
  return (
    <div className="up">
      {/* Sin ninguno, se crea desde las sugerencias. */}
      {open.length === 0 ? <PageHeader title={t('upcoming.goals')} /> : header}
      {/* Con uno solo, lo apartado es él: va en su pieza, con lo que queda disponible. */}
      {open.length === 0 || alone ? null : (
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
      {open.length === 0 ? (
        <Start ask={t('upcoming.goal.empty')} said={t('upcoming.goal.none')} items={[...GOAL_STARTS.map(start), { id: 'other', label: t('upcoming.goal.common.other'), icon: Plus, tint: 8, to: fresh }]} />
      ) : (
        <Pieces label={t('upcoming.goals')}>{open.map((g) => <GoalCard key={g.id} g={g} {...(alone ? { availableMinor } : {})} />)}</Pieces>
      )}
      {open.length === 0 || open.length > FEW ? null : <Start more ask={t('upcoming.goal.more')} items={startsLeft(open.map((g) => g.name), MORE).map(start)} />}
      {closed.length === 0 ? null : (
        <section className="up-part" aria-labelledby="up-closed">
          <h2 id="up-closed" className="t-title-lg">{t('upcoming.goal.closedOnes')}</h2>
          <List label={t('upcoming.goal.closedOnes')}>
            {closed.map((g) => {
              const to = hrefFor({ type: 'goal', id: g.id }, ws);
              return <ListItem key={g.id} className="up-row" lead={<GoalMark goal={g} />} title={g.name} muted trailing={<AmountText minor={g.savedMinor} currency={currency} neutral />} href={hrefOf(to)} onOpen={() => go(to)} />;
            })}
          </List>
        </section>
      )}
    </div>
  );
}
