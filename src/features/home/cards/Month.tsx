// Lo que entró y lo que salió en el periodo en curso del espacio: este mes, esta quincena o esta semana. En el panel van dentro de la pizarra, con el saldo.
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';
import type { HomeCardProps } from '../../../app/registry/types';
import { useT } from '../../../i18n';
import { AmountText, InfoTip } from '../../../ui';
import { useCompare } from '../components/shared';
import { useHomeLinks } from '../useHomeModel';
import { againstOf, useCardData } from './data';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const t = useT();
  const links = useHomeLinks();
  const compare = useCompare();
  const home = useCardData(layout);
  if (home === null || layout === 'wide') return null;
  const { d, period } = home;
  const month = d.period.totals;
  const prev = d.previousPeriod?.totals;
  const against = againstOf(d);
  const line = (cur: number, before: number | undefined) => (against === null || before === undefined ? null : <span className="home-month__cmp">{compare(cur, before, against)}</span>);
  return (
    <section className="home-month" aria-labelledby="home-month-h">
      <div className="home-sec-head">
        <h2 id="home-month-h" className="home-h2">
          {t(`home.kpi.this.${home.sel.kind}`)}
        </h2>
        <InfoTip>{t('home.kpi.info')}</InfoTip>
      </div>
      <div className="home-month__pair">
        <Link to={links.movements({ period, kinds: ['income'] })} className="home-month__cell">
          <span className="home-month__label">
            <ArrowDownLeft aria-hidden="true" className="home-month__icon home-month__icon--in" />
            {t('home.kpi.in')}
          </span>
          <AmountText minor={month.inMinor} kind="income" size="m" currency={d.currency} />
          {line(month.inMinor, prev?.inMinor)}
        </Link>
        <Link to={links.movements({ period, kinds: ['expense'] })} className="home-month__cell">
          <span className="home-month__label">
            <ArrowUpRight aria-hidden="true" className="home-month__icon home-month__icon--out" />
            {t('home.kpi.out')}
          </span>
          <AmountText minor={month.outMinor} kind="expense" size="m" currency={d.currency} />
          {line(month.outMinor, prev?.outMinor)}
        </Link>
      </div>
    </section>
  );
}
