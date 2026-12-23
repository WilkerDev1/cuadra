// El saldo: siempre arriba. En el móvil, a sangre con la línea del mes, o con lo que queda hasta cobrar si Inicio lo lleva; en el panel, la pizarra con su evolución y, si
// Inicio lleva «Este mes», las dos cifras del periodo dentro.
import { Link } from 'react-router';
import type { HomeCardProps } from '../../../app/registry/types';
import { useHomeCards } from '../../../app/registry/hooks';
import type { DashboardData } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, InfoTip, MoneyNotes, Sparkline } from '../../../ui';
import { BalanceChart } from '../components/BalanceChart';
import { PaydaySlab, usePayday } from '../components/Payday';
import { useCompare, useWidth } from '../components/shared';
import { periodFilter } from '../logic/period';
import { useHomeLinks } from '../useHomeModel';
import { useCardData, usePanel } from './data';
import '../home.css';

export function Component({ layout }: HomeCardProps) {
  const home = useCardData(layout);
  if (home === null) return null;
  return layout === 'narrow' ? <Narrow d={home.d} /> : <Slab d={home.d} period={periodFilter(home.sel, home.today)} />;
}

function Narrow({ d }: { d: DashboardData }) {
  const t = useT();
  const [ref, width] = useWidth<HTMLDivElement>(320);
  const payday = usePayday();
  // La cifra grande sale una vez: el sitio espera a saber si es el saldo o lo que queda hasta el cobro.
  if (payday === undefined) return <div className="home-mslab" aria-busy="true" />;
  if (payday !== null) return <PaydaySlab payday={payday} balanceMinor={d.balance.totalMinor} currency={d.currency} />;
  // De la apertura del mes al cierre de hoy: lo programado para después no se dibuja.
  const trend = [d.dailyOpeningMinor, ...d.daily.filter((x) => x.date <= d.today).map((x) => x.balanceMinor)];
  return (
    <section className="home-mslab" aria-label={t('home.balance.label')}>
      <p className="home-slab__label">{t('home.balance.label')}</p>
      <AmountText minor={d.balance.totalMinor} size="hero" highlight animate onForest currency={d.currency} />
      <MoneyNotes todayMinor={d.balance.totalMinor} scheduledMinor={d.balance.scheduledMinor} archivedMinor={d.balance.archivedMinor} currency={d.currency} onForest />
      {trend.length > 1 ? (
        <div ref={ref} className="home-mslab__spark">
          <Sparkline values={trend} label={t('home.balance.trend', { period: d.period.label.replace(/ \d{4}$/, '') })} width={width} height={48} onForest />
        </div>
      ) : null}
      <p className="home-mslab__meta">{t('home.balance.accounts', { n: d.accounts.length, date: formatDate(d.today).replace(/ \d{4}$/, '') })}</p>
    </section>
  );
}

function Slab({ d, period }: { d: DashboardData; period: ReturnType<typeof periodFilter> }) {
  const t = useT();
  const compare = useCompare();
  const links = useHomeLinks();
  const { chart, prevName, label } = usePanel(d);
  const month = useHomeCards().some((c) => c.id === 'month');
  const before = d.previousPeriod?.totals;
  const prevChange = before === undefined ? null : before.inMinor - before.outMinor + before.transfersInMinor - before.transfersOutMinor + before.openingsMinor;
  return (
    <section className="home-slab" aria-label={t('home.balance.label')}>
      <div className="home-slab__hero">
        <p className="home-slab__label">{t('home.balance.label')}</p>
        <AmountText minor={d.balance.totalMinor} size="hero" highlight animate onForest currency={d.currency} />
        <MoneyNotes todayMinor={d.balance.totalMinor} scheduledMinor={d.balance.scheduledMinor} archivedMinor={d.balance.archivedMinor} currency={d.currency} onForest />
        <p className="home-slab__change">
          <AmountText minor={Math.abs(d.balance.periodChangeMinor)} kind={d.balance.periodChangeMinor < 0 ? 'expense' : 'income'} size="m" onForest currency={d.currency} />
          <span>{t('home.balance.change', { period: label })}</span>
        </p>
        {prevChange === null ? null : <p className="home-slab__meta">{prevName === null ? '' : compare(d.balance.periodChangeMinor, prevChange, prevName)}</p>}
        {month ? (
          <Kpis d={d} periodName={label} prevName={prevName} hrefIn={links.movements({ period, kinds: ['income'] })} hrefOut={links.movements({ period, kinds: ['expense'] })} />
        ) : null}
      </div>
      <div className="home-slab__chart">
        <BalanceChart chart={chart} periodLabel={label} prevLabel={chart.prev === null ? null : prevName} currency={d.currency} />
      </div>
    </section>
  );
}

function Kpis({ d, periodName, prevName, hrefIn, hrefOut }: { d: DashboardData; periodName: string; prevName: string | null; hrefIn: string; hrefOut: string }) {
  const t = useT();
  const compare = useCompare();
  const cur = d.period.totals;
  const prev = d.previousPeriod;
  const line = (c: number, p: number | undefined) => (prev === null || prevName === null || p === undefined ? null : <span className="home-kpi__cmp">{compare(c, p, prevName)}</span>);
  return (
    <div className="home-kpis">
      <Link to={hrefIn} className="home-kpi" aria-label={t('home.kpi.open', { what: t('home.kpi.in').toLowerCase(), period: periodName })}>
        <span className="home-kpi__label">{t('home.kpi.in')}</span>
        <AmountText minor={cur.inMinor} kind="income" size="m" onForest currency={d.currency} />
        {line(cur.inMinor, prev?.totals.inMinor)}
      </Link>
      <Link to={hrefOut} className="home-kpi" aria-label={t('home.kpi.open', { what: t('home.kpi.out').toLowerCase(), period: periodName })}>
        <span className="home-kpi__label">{t('home.kpi.out')}</span>
        <AmountText minor={cur.outMinor} kind="expense" size="m" onForest currency={d.currency} />
        {line(cur.outMinor, prev?.totals.outMinor)}
      </Link>
      <InfoTip className="home-kpi__info">{t('home.kpi.info')}</InfoTip>
    </div>
  );
}
