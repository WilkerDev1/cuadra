// Lo que entró y lo que salió este mes. En el panel van dentro de la pizarra, con el saldo.
import { ArrowDownLeft, ArrowUpRight } from 'lucide-react';
import { Link } from 'react-router';
import type { HomeCardProps } from '../../../app/registry/types';
import { useT } from '../../../i18n';
import { AmountText, InfoTip } from '../../../ui';
import { useCompare } from '../components/shared';
import { useHomeLinks } from '../useHomeModel';
import { useCardData } from './data';
import '../home.css';

const PERIOD = { preset: 'this_month' as const };

export function Component({ layout }: HomeCardProps) {
  const t = useT();
  const links = useHomeLinks();
  const compare = useCompare();
  const home = useCardData(layout);
  if (home === null || layout === 'wide') return null;
  const { d } = home;
  const month = d.period.totals;
  const prev = d.previousPeriod;
  const prevName = prev?.label.replace(/ \d{4}$/, '') ?? '';
  return (
    <section className="home-month" aria-labelledby="home-month-h">
      <div className="home-sec-head">
        <h2 id="home-month-h" className="home-h2">
          {t('home.kpi.month')}
        </h2>
        <InfoTip>{t('home.kpi.info')}</InfoTip>
      </div>
      <div className="home-month__pair">
        <Link to={links.movements({ period: PERIOD, kinds: ['income'] })} className="home-month__cell">
          <span className="home-month__label">
            <ArrowDownLeft aria-hidden="true" className="home-month__icon home-month__icon--in" />
            {t('home.kpi.in')}
          </span>
          <AmountText minor={month.inMinor} kind="income" size="m" currency={d.currency} />
          {prev === null ? null : <span className="home-month__cmp">{compare(month.inMinor, prev.totals.inMinor, prevName)}</span>}
        </Link>
        <Link to={links.movements({ period: PERIOD, kinds: ['expense'] })} className="home-month__cell">
          <span className="home-month__label">
            <ArrowUpRight aria-hidden="true" className="home-month__icon home-month__icon--out" />
            {t('home.kpi.out')}
          </span>
          <AmountText minor={month.outMinor} kind="expense" size="m" currency={d.currency} />
          {prev === null ? null : <span className="home-month__cmp">{compare(month.outMinor, prev.totals.outMinor, prevName)}</span>}
        </Link>
      </div>
    </section>
  );
}
