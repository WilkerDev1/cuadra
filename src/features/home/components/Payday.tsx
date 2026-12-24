// «Hasta que cobres»: la cifra de Inicio en un espacio personal. Sin un ingreso fijo anotado no hay fecha y se enseña el saldo.
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useHomeCards } from '../../../app/registry/hooks';
import { useToday } from '../../../app/state/day';
import type { Currency, Minor, PaydayView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText } from '../../../ui';

export type KnownPayday = PaydayView & { next: NonNullable<PaydayView['next']>; leftMinor: Minor; days: number };
const known = (p: PaydayView): p is KnownPayday => p.next !== null && p.leftMinor !== null && p.days !== null;

/** undefined mientras llega; null si no toca (Inicio no lleva la tarjeta, ningún ingreso fijo, o no se pudo leer). */
export function usePayday(): KnownPayday | null | undefined {
  const on = useHomeCards().some((c) => c.id === 'payday');
  const q = useCuadraQuery({ ...queryDefs.payday(useWorkspaceId()), enabled: on });
  if (!on || q.isError) return null;
  if (q.data === undefined) return undefined;
  return known(q.data) ? q.data : null;
}

function useWords(p: KnownPayday) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const short = p.leftMinor < 0;
  return {
    label: t(short ? 'home.payday.short' : 'home.payday.left', { date: formatShortDate(p.next.date, today) }),
    pace: p.perDayMinor === null || short ? t('home.payday.days', { n: p.days }) : t('home.payday.perDay', { amount: money(p.perDayMinor), n: p.days }),
    minor: Math.abs(p.leftMinor),
  };
}

interface PaydayFigureProps {
  payday: KnownPayday;
  balanceMinor: Minor;
  currency: Currency;
  /** Si nombra a su sección. */
  id?: string;
}

export function PaydaySlab(props: PaydayFigureProps) {
  const t = useT();
  return (
    <section className="home-mslab" aria-label={t('home.payday.title')}>
      <PaydayFigure {...props} />
    </section>
  );
}

export function PaydayFigure({ payday, balanceMinor, currency, id }: PaydayFigureProps) {
  const t = useT();
  const money = useMoneyFormat();
  const w = useWords(payday);
  return (
    <>
      <p id={id} className="home-slab__label">{w.label}</p>
      <AmountText minor={w.minor} size="hero" highlight animate onForest neutral currency={currency} />
      <p className="home-mslab__meta">{w.pace}</p>
      <Link to={`/e/${useWorkspaceId()}/hasta-cobrar`} className="home-mslab__more" preventScrollReset>
        {t('home.payday.balance', { amount: money(balanceMinor) })}
        <ChevronRight aria-hidden="true" />
      </Link>
    </>
  );
}

export function PaydayPanel({ payday }: { payday: KnownPayday }) {
  const t = useT();
  const currency = useCurrency();
  const w = useWords(payday);
  return (
    <section className="home-payday" aria-label={t('home.payday.title')}>
      <Link to={`/e/${useWorkspaceId()}/hasta-cobrar`} className="home-payday__link" preventScrollReset>
        <span className="home-payday__label">{w.label}</span>
        <AmountText minor={w.minor} size="l" neutral animate currency={currency} />
        <span className="home-payday__pace">{w.pace}</span>
        <ChevronRight aria-hidden="true" />
      </Link>
    </section>
  );
}
