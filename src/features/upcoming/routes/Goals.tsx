// Por venir → Apartados: lo que está guardado para algo, llenándose, y en qué mes llega cada cosa. En ancho, al lado se prueba
// a apartar más y se ve en su vaso; en estrecho eso va en la ficha.
import { useContext, useState } from 'react';
import { ChevronRight, GlassWater, Plus } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { InspectorContext, RestPanel, useOpenDetail } from '../../../app/registry/inspector';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { Start } from '../../../app/registry/start';
import type { GoalView, Minor } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Banner, Button, Chip, FEW, List, ListItem, PageHeader, Skeleton } from '../../../ui';
import { ArrivalLine } from '../components/ArrivalLine';
import { GoalExport, GoalTable } from '../components/GoalTable';
import { MORE } from '../components/Ideas';
import { Jar } from '../components/Jar';
import { GoalMark, goalIcon } from '../components/looks';
import { TableToggle, useTableView } from '../components/TableView';
import { TryPace } from '../components/TryPace';
import { useWords } from '../components/words';
import { GOAL_STARTS, goalTint, startsLeft, type GoalKind } from '../logic/goalLook';
import '../upcoming.css';

export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const q = useCuadraQuery(queryDefs.goalsOverview(ws));
  const table = useTableView();
  const opened = useOpenDetail();
  const beside = useContext(InspectorContext).mode === 'inspector';
  const [trying, setTrying] = useState<{ id: string; minor: Minor | null } | null>(null);
  const fresh = `/e/${ws}/por-venir/apartados/nuevo`;
  const bare = <PageHeader title={t('upcoming.goals')} />;
  if (q.isError) return <div className="up">{bare}<Banner tone="error" action={<Button onClick={() => void q.refetch()}>{t('upcoming.retry')}</Button>}>{t('upcoming.error')}</Banner></div>;
  if (q.data === undefined) return <div className="up">{bare}<Skeleton rows={6} /></div>;
  const { savedMinor, availableMinor, open, closed } = q.data;
  const start = (kind: GoalKind) => {
    const name = t(`upcoming.goal.common.${kind}`);
    return { id: kind, label: name, icon: goalIcon(name), tint: goalTint({ name, color: null }), to: `${fresh}?cual=${encodeURIComponent(name)}` };
  };
  const old = closed.length === 0 ? null : (
    <section className="up-part" aria-labelledby="up-closed">
      <h2 id="up-closed" className="t-title-lg">{t('upcoming.goal.closedOnes')}</h2>
      <List label={t('upcoming.goal.closedOnes')}>
        {closed.map((g) => <Closed key={g.id} g={g} />)}
      </List>
    </section>
  );
  // Sin ninguno, se crea desde las sugerencias.
  if (open.length === 0)
    return (
      <div className="up">
        {bare}
        <ArrivalLine />
        <Start ask={t('upcoming.goal.empty')} said={t('upcoming.goal.none')} items={[...GOAL_STARTS.map(start), { id: 'other', label: t('upcoming.goal.common.other'), icon: Plus, tint: 8, to: fresh }]} />
        {old}
      </div>
    );
  // Se empieza por el que no llega a su fecha; si todos van bien, por el primero que falte.
  const filling = open.filter((g) => (g.remainingMinor ?? 0) > 0);
  const on = filling.find((g) => g.id === trying?.id) ?? filling.find((g) => g.targetDate !== null) ?? filling[0];
  const pace = trying !== null && trying.id === on?.id ? trying.minor : null;
  return (
    <div className="up">
      <PageHeader
        title={t('upcoming.goals')}
        create={{ label: t('upcoming.goal.new'), short: t('upcoming.goal.new.short'), at: 'title', onSelect: () => go(fresh) }}
        actions={
          <>
            {table ? <GoalExport goals={[...open, ...closed]} /> : null}
            <TableToggle icon={GlassWater} label={t('upcoming.goal.table.off')} />
          </>
        }
      />
      <Figure alone={open.length === 1} savedMinor={savedMinor} availableMinor={availableMinor} />
      <ArrivalLine />
      {table ? (
        <GoalTable goals={[...open, ...closed]} selected={opened} />
      ) : (
        <ul className="up-jars" aria-label={t('upcoming.goals')}>
          {open.map((g) => <Jar key={g.id} g={g} trying={beside && pace !== null && g.id === on?.id} selected={opened === hrefFor({ type: 'goal', id: g.id }, ws)} {...(pace !== null && g.id === on?.id ? { paceMinor: pace } : {})} />)}
        </ul>
      )}
      {on === undefined || table || (!beside && open.length > 1) ? null : (
        <RestPanel title={t('upcoming.pace.more')} inline="up-part">
          {filling.length === 1 ? null : (
            <div className="up-pick" role="group" aria-label={t('upcoming.goals')}>
              {filling.slice(0, MOST).map((g) => <Chip key={g.id} selected={g.id === on.id} icon={goalIcon(g.name)} onClick={() => setTrying({ id: g.id, minor: null })}>{g.name}</Chip>)}
            </div>
          )}
          <TryPace g={on} paceMinor={pace} onPace={(minor) => setTrying({ id: on.id, minor })} onPut={(minor) => go(`${hrefFor({ type: 'goal', id: on.id }, ws)}?mover=apartar&monto=${minor}`)} />
        </RestPanel>
      )}
      {table ? null : open.length > FEW ? null : <Start more ask={t('upcoming.goal.more')} items={startsLeft(open.map((g) => g.name), MORE).map(start)} />}
      {table ? null : old}
    </div>
  );
}

/** Con más, elegir uno es abrir su ficha: allí también se prueba. */
const MOST = 8;

/** Con uno solo, lo apartado es él y va en su vaso: aquí, lo que queda para apartar. */
function Figure({ alone, savedMinor, availableMinor }: { alone: boolean; savedMinor: Minor; availableMinor: Minor }) {
  const t = useT();
  const ws = useWorkspaceId();
  const words = useWords();
  const currency = useCurrency();
  const to = `/e/${ws}/cuentas`;
  return (
    <section className="up-head__figure" aria-label={t('upcoming.goals')}>
      <p className="up-head__label">{t(alone ? 'upcoming.goal.availableNow' : 'upcoming.goal.saved')}</p>
      <AmountText minor={alone ? availableMinor : savedMinor} currency={currency} size="l" neutral animate />
      {alone ? null : (
        <Link to={to} className="up-head__meta up-hero__link">
          {t('upcoming.goal.available', { amount: words.money(availableMinor) })}
          <ChevronRight aria-hidden="true" />
        </Link>
      )}
    </section>
  );
}

function Closed({ g }: { g: GoalView }) {
  const go = useGo();
  const currency = useCurrency();
  const to = hrefFor({ type: 'goal', id: g.id }, useWorkspaceId());
  return <ListItem className="up-row" lead={<GoalMark goal={g} />} title={g.name} muted trailing={<AmountText minor={g.savedMinor} currency={currency} neutral />} href={hrefOf(to)} onOpen={() => go(to)} />;
}
