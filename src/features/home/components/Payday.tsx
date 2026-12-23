// «Hasta que cobres»: la cifra de Inicio en un espacio personal. Sin un ingreso fijo anotado no hay fecha y se enseña el saldo.
import { ChevronRight } from 'lucide-react';
import { Link } from 'react-router';
import { useCurrency, useMoneyFormat, useWorkspace, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useToday } from '../../../app/state/day';
import type { Currency, Minor, PaydayView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText } from '../../../ui';

export type KnownPayday = PaydayView & { next: NonNullable<PaydayView['next']>; leftMinor: Minor; days: number };
const known = (p: PaydayView): p is KnownPayday => p.next !== null && p.leftMinor !== null && p.days !== null;

/** undefined mientras llega; null si no aplica (otro tipo de espacio, ningún ingreso fijo, o no se pudo leer). */
export function usePayday(): KnownPayday | null | undefined {
  const workspaceId = useWorkspaceId();
  const ws = useWorkspace(workspaceId).data;
  const personal = ws?.templateId === 'personal';
  const q = useCuadraQuery({ ...queryDefs.payday(workspaceId), enabled: personal });
  if (ws !== undefined && !personal) return null;
  if (q.isError) return null;
  if (q.data === undefined) return undefined;
  return known(q.data) ? q.data : null;
}

export const shortDate = (iso: string, today: string): string => (iso.slice(0, 4) === today.slice(0, 4) ? formatDate(iso).replace(/ \d{4}$/, '') : formatDate(iso));

function useWords(p: KnownPayday) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const short = p.leftMinor < 0;
  return {
    label: t(short ? 'home.payday.short' : 'home.payday.left', { date: shortDate(p.next.date, today) }),
    pace: p.perDayMinor === null || short ? t('home.payday.days', { n: p.days }) : t('home.payday.perDay', { amount: money(p.perDayMinor), n: p.days }),
    minor: Math.abs(p.leftMinor),
  };
}

export function PaydaySlab({ payday, balanceMinor, currency }: { payday: KnownPayday; balanceMinor: Minor; currency: Currency }) {
  const t = useT();
  const money = useMoneyFormat();
  const w = useWords(payday);
  return (
    <section className="home-mslab" aria-label={t('home.payday.title')}>
      <p className="home-slab__label">{w.label}</p>
      <AmountText minor={w.minor} size="hero" highlight animate onForest neutral currency={currency} />
      <p className="home-mslab__meta">{w.pace}</p>
      <Link to={`/e/${useWorkspaceId()}/hasta-cobrar`} className="home-mslab__more" preventScrollReset>
        {t('home.payday.balance', { amount: money(balanceMinor) })}
        <ChevronRight aria-hidden="true" />
      </Link>
    </section>
  );
}

export function PaydayCard() {
  const payday = usePayday();
  return payday === undefined || payday === null ? null : <Panel payday={payday} />;
}

function Panel({ payday }: { payday: KnownPayday }) {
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
