import { useHomeCards } from '../../../app/registry/hooks';
import { useGo } from '../../../app/registry/navigation';
import type { HomeCardProps } from '../../../app/registry/types';
import { FlowChart } from '../components/FlowChart';
import { bucketFilter } from '../logic/buckets';
import { useHomeLinks } from '../useHomeModel';
import type { DashboardData } from '../../../core';
import { useCardData, usePanel } from './data';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const d = useCardData(layout)?.d;
  return d === undefined ? null : <Flow d={d} />;
}

function Flow({ d }: { d: DashboardData }) {
  const go = useGo();
  const links = useHomeLinks();
  const { chart, label } = usePanel(d);
  // Con «Este mes» en Inicio, la pizarra ya las dice.
  const said = useHomeCards().some((c) => c.id === 'month');
  const href = (b: { from: string; to: string }) => links.movements(bucketFilter(b));
  return <FlowChart chart={chart} totals={said ? null : d.period.totals} periodLabel={label} currency={d.currency} hrefFor={href} onOpen={(b) => go(href(b))} />;
}
