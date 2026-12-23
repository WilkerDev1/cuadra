// La cuenta de «Hasta que cobres», renglón por renglón: lo que hay, lo que sale antes y lo que queda.
import { useCurrency, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { AmountText, Banner, List, ListItem, Skeleton, Total } from '../../../ui';
import { shortDate } from '../components/Payday';
import '../home.css';

export function Component() {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const q = useCuadraQuery(queryDefs.payday(useWorkspaceId()));
  if (q.data === undefined) return <Skeleton rows={6} />;
  const p = q.data;
  if (p.next === null || p.leftMinor === null) return <Banner tone="info">{t('home.payday.none')}</Banner>;
  const row = (i: (typeof p.outs)[number]) => (
    <ListItem key={i.key} title={i.description} meta={shortDate(i.date, today)} trailing={<AmountText minor={i.amountMinor} currency={currency} {...(i.kind === 'transfer' ? { neutral: true } : { kind: i.kind })} />} />
  );
  return (
    <div className="payday">
      <p className="payday__have">
        <span>{t('home.payday.have')}</span>
        <AmountText minor={p.availableMinor} currency={currency} neutral />
      </p>
      {p.outs.length === 0 ? null : (
        <section aria-labelledby="payday-outs" className="payday__part">
          <h2 id="payday-outs" className="t-title">{t('home.payday.outs')}</h2>
          <List label={t('home.payday.outs')}>{p.outs.map(row)}</List>
        </section>
      )}
      <Total label={t(p.leftMinor < 0 ? 'home.payday.resultShort' : 'home.payday.result')} minor={Math.abs(p.leftMinor)} currency={currency} />
      {p.approximate ? <p className="t-body-sm">{t('home.payday.approx')}</p> : null}
      {p.waiting.length === 0 ? null : (
        <section aria-labelledby="payday-wait" className="payday__part">
          <h2 id="payday-wait" className="t-title">{t('home.payday.waiting')}</h2>
          <List label={t('home.payday.waiting')}>{p.waiting.map(row)}</List>
        </section>
      )}
    </div>
  );
}
