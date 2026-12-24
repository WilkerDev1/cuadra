// El fondo del camino: ya no hay más que repartir. Cuánto fue cada mes y los movimientos, el más grande arriba.
import type { Field } from '../../../core';
import { useCategoryIn } from '../../../app/data/categories';
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { hrefFor, hrefOf } from '../../../app/registry/links';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Button, List, MovementRow, Steps } from '../../../ui';
import type { Answer } from '../data';
import { sided, type Span } from '../model/look';
import { measureOf, movementsHref, shortPeriodLabel } from '../model/series';
import type { Measure } from '../model/state';
import { stepName, usePartLook, useSaid } from './parts';

const TOP = 8;

export function Moves({ answer, measure, fields, onSpan }: { answer: Answer; measure: Measure; fields: readonly Field[]; onSpan: (span: Span) => void }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const currency = useCurrency();
  const category = useCategoryIn();
  const said = useSaid(measure);
  const last = answer.state.path.at(-1);
  const look = usePartLook(last?.groupBy ?? null, fields);
  const filter = sided({ ...answer.filter, period: { from: answer.counted.from, to: answer.counted.to } }, measure);
  const rows = useCuadraQuery({ ...queryDefs.transactions(ws, filter, { limit: TOP, sort: { by: 'amount', dir: 'desc' } }), keepPrevious: true });
  const count = answer.flows.count;
  const items = rows.data?.items ?? [];
  return (
    <div className="ins-beside">
      <Steps
        label={t('insights.bars')}
        tint={last === undefined || last.key === null ? 'var(--c-primary)' : look({ key: last.key, label: '' }).tint}
        columns={answer.columns.map((c) => ({
          id: c.key,
          label: shortPeriodLabel(c.key, answer.window.unit, false),
          name: `${stepName(t, c.key, answer.window.unit)}, ${said(measureOf(c.flows, measure))}`,
          value: measureOf(c.flows, measure),
          said: said(measureOf(c.flows, measure), { short: true }),
          on: c.on,
        }))}
        onColumn={(id) => onSpan(answer.columns.find((c) => c.key === id)!.span)}
      />
      <div className="ins-moves">
        <List label={t('insights.moves')}>
          {items.map((r) => {
            const to = hrefFor({ type: 'movement', id: r.id }, ws);
            return (
              <div role="listitem" key={r.id}>
                <MovementRow
                  title={r.description.trim() === '' ? t(`ui.kind.${r.kind}`) : r.description}
                  meta={[formatShortDate(r.date, today)]}
                  kind={r.kind}
                  category={category(r.values)}
                  minor={r.amountMinor}
                  currency={currency}
                  symbol={false}
                  wrap
                  href={hrefOf(to)}
                  onOpen={() => go(to)}
                />
              </div>
            );
          })}
        </List>
        {count <= items.length ? null : (
          <Button variant="secondary" className="ins-moves__all" onClick={() => go(movementsHref(ws, filter))}>{t('insights.moves.all', { n: count })}</Button>
        )}
      </div>
    </div>
  );
}
