import { useNavigate } from 'react-router';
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
  const navigate = useNavigate();
  const links = useHomeLinks();
  const { chart, label } = usePanel(d);
  const href = (b: { from: string; to: string }) => links.movements(bucketFilter(b));
  return <FlowChart chart={chart} periodLabel={label} currency={d.currency} hrefFor={href} onOpen={(b) => void navigate(href(b))} />;
}
