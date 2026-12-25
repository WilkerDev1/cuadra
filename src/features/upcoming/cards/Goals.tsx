// Inicio: los apartados abiertos.
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { AmountText, ListItem } from '../../../ui';
import { GoalLine } from '../components/goals';
import { GoalMark } from '../components/looks';
import { Card } from './Card';

const SHOWN = 3;

export function Component() {
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const open = useCuadraQuery(queryDefs.goalsOverview(ws)).data?.open ?? [];
  if (open.length === 0) return null;
  return (
    <Card id="goals" titleKey="upcoming.goals" to="por-venir/apartados">
      {open.slice(0, SHOWN).map((g) => {
        const to = hrefFor({ type: 'goal', id: g.id }, ws);
        return <ListItem key={g.id} className="up-under up-row" lead={<GoalMark goal={g} />} title={g.name} trailing={<AmountText minor={g.savedMinor} currency={currency} neutral />} href={hrefOf(to)} onOpen={() => go(to)} control={<GoalLine g={g} />} />;
      })}
    </Card>
  );
}
