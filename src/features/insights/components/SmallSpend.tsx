// Gastos hormiga: las compras pequeñas que se repiten, por lo que son. Un dato: sin color de alarma, sin consejo.
import { useCurrency, useMoneyFormat, useSpaceClock, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useModule } from '../../../app/registry/hooks';
import { hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { monthKey, monthRange, type Id, type IsoDate, type SmallSpendView, type SpaceClock } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, Button, List, ListItem } from '../../../ui';
import '../insights.css';

type Range = { from: IsoDate; to: IsoDate };
export const groupName = (t: ReturnType<typeof useT>, g: { key: string; label: string | null }): string => g.label ?? t(`insights.small.group.${g.key}`);
/** El mes en curso, como lo cuenta el espacio. */
export const thisMonth = ({ today, rules }: SpaceClock): Range => monthRange(monthKey(today(), rules), rules);
export const smallQuery = (ws: Id, range: Range, limit?: number) => queryDefs.smallSpend(ws, range, limit);

export function SmallSpendSection({ range }: { range: Range }) {
  const on = useModule('small_spend');
  return on ? <Groups range={range} showEmpty /> : null;
}

export function SmallSpendCard() {
  return <Groups range={thisMonth(useSpaceClock())} limit={3} />;
}

function Groups({ range, limit, showEmpty = false }: { range: Range; limit?: number; showEmpty?: boolean }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const data = useCuadraQuery(smallQuery(ws, range, limit)).data;
  // Sin dos semanas anotadas no se sabe qué es pequeño: no se dice nada.
  if (data === undefined || data.capMinor === null || (data.groups.length === 0 && !showEmpty)) return null;
  const base = `/e/${ws}/resumen/hormiga`;
  const open = (g: SmallSpendView['groups'][number]) => `${base}/${encodeURIComponent(g.key)}?periodo=${range.from}..${range.to}`;
  return (
    <section className="hormiga" aria-labelledby="small-h">
      <div className="hormiga__head">
        <h2 id="small-h" className="t-title-lg">{t('insights.small.title')}</h2>
        {data.groups.length === 0 ? null : <AmountText minor={data.totalMinor} currency={currency} size="m" neutral />}
      </div>
      {data.groups.length === 0 ? (
        <p className="t-body">{t('insights.small.none')}</p>
      ) : (
        <List label={t('insights.small.title')}>
          {data.groups.map((g) => (
            <ListItem
              key={g.key}
              flow
              title={groupName(t, g)}
              meta={[t('insights.small.count', { n: g.count }), ...(g.trend === null || g.trend.direction === 'same' ? [] : [t(`insights.small.${g.trend.direction}`)])].join(' · ')}
              trailing={<AmountText minor={g.totalMinor} currency={currency} neutral />}
              {...(g.yearlyMinor === null ? {} : { trailingMeta: t('insights.small.yearly', { amount: money(g.yearlyMinor, { whole: true }) }) })}
              href={hrefOf(open(g))}
              onOpen={() => go(open(g))}
            />
          ))}
        </List>
      )}
      {limit === undefined ? (
        <Button variant="ghost" className="hormiga__cap" onClick={() => go(base)}>
          {t('insights.small.until', { amount: money(data.capMinor) })}
        </Button>
      ) : null}
    </section>
  );
}
