import { useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { SubscriptionView } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { SpaceMark } from '../../../ui';
import { isNews, noteOf, tintFor } from '../logic/subscription';

export function Mark({ name, size }: { name: string; size?: string }) {
  return <SpaceMark id={name} name={name} color={tintFor(name)} {...(size === undefined ? {} : { size })} />;
}

/** `detail`: en su ficha, donde la próxima fecha y el aviso de un cobro tras cancelarla ya se ven aparte. */
export function NoteText({ sub, all, detail = false, brief = false }: { sub: SubscriptionView; all: readonly SubscriptionView[]; detail?: boolean; /** En una fila: cuánto subió, sin desde cuándo. */ brief?: boolean }) {
  const t = useT();
  const money = useMoneyFormat();
  const today = useToday();
  const n = noteOf(sub, today);
  if (n === null || (detail && (n.kind === 'next' || n.kind === 'after' || n.kind === 'paused' || n.kind === 'finished'))) return null;
  const date = 'date' in n ? formatShortDate(n.date, today) : '';
  const text =
    n.kind === 'price' ? brief ? t(n.up ? 'upcoming.sub.up' : 'upcoming.sub.down', { amount: money(n.amountMinor) }) : t(n.up ? 'subscriptions.up' : 'subscriptions.down', { amount: money(n.amountMinor), date })
    : n.kind === 'trial' ? t('subscriptions.trial', { n: n.daysLeft, date })
    : n.kind === 'same' ? t('subscriptions.same', { names: new Intl.ListFormat('es').format(n.ids.map((id) => all.find((s) => s.scheduleId === id)?.description ?? '')) })
    : n.kind === 'cancelled' ? t('subscriptions.cancelledOn', { date })
    : t(`subscriptions.${n.kind}`, { date });
  return <span className={isNews(n) ? 'up-warn' : undefined}>{text}</span>;
}
