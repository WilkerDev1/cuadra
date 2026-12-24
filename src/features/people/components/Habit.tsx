// Su costumbre: cada cuánto paga, lo comprado este año mes a mes y lo que suele llevar. Sin bastantes veces no se dice nada.
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useT } from '../../../i18n';
import { formatPeriod } from '../../../i18n/format';
import { AmountText, DetailSection, LeafRows, MonthBars, personTint } from '../../../ui';
import { habitLines } from '../logic/agenda';
import { useHome } from './StartPeople';

/** Con dinero en menos meses, las columnas serían una sola barra. */
const MONTHS_FROM = 2;

export function Habit({ id }: { id: string }) {
  const t = useT();
  const ws = useWorkspaceId();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const home = useHome();
  const h = useCuadraQuery(queryDefs.contactHabits(ws, id)).data;
  if (h === undefined) return null;
  const lines = habitLines(h, t);
  const drawn = h.months.filter((m) => m.amountMinor > 0).length >= MONTHS_FROM;
  if (lines.length === 0 && !drawn && h.usual.length === 0) return null;
  const year = h.way === null ? '' : t(`contacts.year.${h.way}${home ? '.home' : ''}`);
  return (
    <DetailSection title={t('contacts.habit')}>
      <div className="ppl-habit">
        {lines.length === 0 ? null : <ul>{lines.map((l) => <li key={l.id} data-warn={l.warn}>{l.text}</li>)}</ul>}
        {!drawn ? null : (
          <div className="ppl-habit__year">
            <p>{year}</p>
            <AmountText minor={h.yearMinor} currency={currency} size="m" neutral />
            <MonthBars title={year} tint={personTint(id)} currency={currency} months={h.months.map((m) => ({ id: m.month, label: formatPeriod(`${m.month}-01`, 'month'), minor: m.amountMinor }))} />
          </div>
        )}
        {h.usual.length === 0 ? null : (
          <LeafRows rows={h.usual.map((u) => ({ id: u.text, title: u.text, meta: t('contacts.habit.times', { n: u.times }), amount: t('contacts.habit.about', { amount: money(u.typicalMinor) }) }))} />
        )}
      </div>
    </DetailSection>
  );
}
