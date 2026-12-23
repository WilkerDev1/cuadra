import type { HomeCardProps } from '../../../app/registry/types';
import { Recent } from '../components/Side';
import { groupByDay } from '../logic/chart';
import { useCategoryField, useHomeLinks } from '../useHomeModel';
import { useCardData } from './data';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const links = useHomeLinks();
  const category = useCategoryField();
  const d = useCardData(layout)?.d;
  if (d === undefined) return null;
  return (
    <Recent
      rows={d.recent}
      currency={d.currency}
      today={d.today}
      accounts={d.accounts}
      category={category}
      hrefFor={links.tx}
      allHref={links.movements()}
      {...(layout === 'narrow' ? { layout: 'days', groups: groupByDay(d.recent) } : { layout: 'flat', max: 6 })}
    />
  );
}
