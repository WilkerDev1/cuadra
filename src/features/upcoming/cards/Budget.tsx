// Inicio: las categorías que más piden mirarse este mes.
import { useCurrency, useSpaceProfile, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { movementsHref } from '../../../app/data/txFilterUrl';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { AmountText, ListItem } from '../../../ui';
import { BudgetLine } from '../components/budget';
import { byNeed, spentFilter } from '../logic/budget';
import { Card } from './Card';

const SHOWN = 3;

export function Component() {
  const go = useGo();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const { rules } = useSpaceProfile();
  const b = useCuadraQuery(queryDefs.budget(ws)).data;
  if (b === undefined || b.out.rows.length === 0) return null;
  return (
    <Card id="budget" titleKey="upcoming.budget" to="por-venir/presupuesto">
      {byNeed(b.out.rows).slice(0, SHOWN).map((r) => {
        const to = movementsHref(ws, spentFilter(b, r.optionId, rules));
        return <ListItem key={r.optionId} className="up-under up-row" title={r.label} trailing={<AmountText minor={r.usedMinor} currency={currency} neutral />} href={hrefOf(to)} onOpen={() => go(to)} control={<BudgetLine r={r} />} />;
      })}
    </Card>
  );
}
