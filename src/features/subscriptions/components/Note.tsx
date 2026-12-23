import { useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { SpaceMark } from '../../../ui';
import { isNews, noteOf, tintFor } from '../logic';

/** «10 jul», sin año si es este. */
export const shortDate = (iso: string, today: string): string => (iso.slice(0, 4) === today.slice(0, 4) ? formatDate(iso).replace(/ \d{4}$/, '') : formatDate(iso));

export function Mark({ name, size }: { name: string; size?: string }) {
  return <SpaceMark id={name} name={name} color={tintFor(name)} {...(size === undefined ? {} : { size })} />;
}

export function NoteText({ sub, all }: { sub: SubscriptionView; all: readonly SubscriptionView[] }) {
  const t = useT();
  const money = useMoneyFormat();
  const today = useToday();
  const n = noteOf(sub, today);
  if (n === null) return null;
  const date = 'date' in n ? shortDate(n.date, today) : '';
  const text =
    n.kind === 'price' ? t(n.up ? 'subscriptions.up' : 'subscriptions.down', { amount: money(n.amountMinor), date })
    : n.kind === 'trial' ? t('subscriptions.trial', { n: n.daysLeft, date })
    : n.kind === 'same' ? t('subscriptions.same', { names: new Intl.ListFormat('es').format(n.ids.map((id) => all.find((s) => s.scheduleId === id)?.description ?? '')) })
    : n.kind === 'cancelled' ? t('subscriptions.cancelledOn', { date })
    : t(`subscriptions.${n.kind}`, { date });
  return <span className={isNews(n) ? 'subs-news' : undefined}>{text}</span>;
}
