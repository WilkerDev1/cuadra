import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { parsePeriodParam } from '../../../app/data/txFilterUrl';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useSheet } from '../../../app/registry/sheet';
import { useToday } from '../../../app/state/day';
import { monthRange, resolvePeriod, systemClock } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Banner, List, ListItem, Skeleton } from '../../../ui';
import { groupName, smallQuery } from '../components/SmallSpend';
import '../insights.css';

const ALL = 100;

/** Los movimientos de un grupo. */
export function Component() {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const { groupKey = '' } = useParams();
  const [sp] = useSearchParams();
  const asked = resolvePeriod(parsePeriodParam(sp.get('periodo')) ?? { preset: 'this_month' }, systemClock);
  const month = monthRange(today.slice(0, 7));
  const q = useCuadraQuery(smallQuery(ws, { from: asked.from ?? month.from, to: asked.to ?? month.to }, ALL));
  const group = q.data?.groups.find((g) => g.key === groupKey);
  const { setTitle } = useSheet();
  const title = group === undefined ? null : groupName(t, group);
  useEffect(() => {
    setTitle(title);
    return () => setTitle(null);
  }, [setTitle, title]);
  if (q.data === undefined) return <Skeleton rows={6} />;
  if (group === undefined) return <Banner tone="info">{t('insights.small.missing')}</Banner>;
  return (
    <div className="hormiga">
      <header className="hormiga__sum">
        <AmountText minor={group.totalMinor} currency={currency} size="l" neutral />
        <p className="t-body">{t('insights.small.times', { count: t('insights.small.count', { n: group.count }), amount: money(group.averageMinor) })}</p>
        <p className="t-body-sm">{t('insights.small.yearly', { amount: money(group.yearlyMinor) })}</p>
      </header>
      <List label={title ?? ''}>
        {group.movements.map((m) => (
          <ListItem key={m.id} title={m.description} meta={formatDate(m.date)} trailing={<AmountText minor={m.amountMinor} currency={currency} neutral />} href={hrefOf(`/e/${ws}/movimientos/${m.id}`)} onOpen={() => go(`/e/${ws}/movimientos/${m.id}`)} />
        ))}
      </List>
    </div>
  );
}
