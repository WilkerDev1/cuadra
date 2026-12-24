// Una deuda sin cuotas en su fila: de quién es, cuándo vence y cuánto falta. Las cerradas y las que ya están en cero, igual.
import { useCurrency, useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { DebtStatus } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Button, WideRow, type ListItemProps } from '../../../ui';
import { debtStanding, debtWhen } from '../logic/people';
import { sideWord, usePlace } from '../use';
import { WhoMark } from './WhoMark';

export function DebtRow({ d, selected = false, place }: { d: DebtStatus; selected?: boolean; place?: ListItemProps['place'] }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const money = useMoneyFormat();
  const { go, open } = usePlace();
  const standing = debtStanding(d);
  const waits = standing === 'overdue' || standing === 'pending';
  const when = debtWhen(d, today, t, money);
  const last = d.lastEntryDate === null || (waits && d.nextDueDate === null) ? '' : t('contacts.last', { date: formatShortDate(d.lastEntryDate, today) });
  return (
    <WideRow
      rowId={d.id}
      lead={<WhoMark contactId={d.contactId} name={d.name} />}
      title={d.name}
      cells={[{ id: 'when', value: when, ...(standing === 'overdue' ? { tone: 'warn' as const } : {}) }, { id: 'last', value: last, wide: true }]}
      minor={d.settledAt === null ? Math.max(d.balanceMinor, 0) : d.chargedMinor}
      currency={currency}
      trailingMeta={sideWord(d.side)}
      muted={standing === 'closed'}
      selected={selected}
      action={waits ? <Button size="sm" aria-label={t(d.side === 'owed' ? 'contacts.collectFrom' : 'contacts.payTo', { name: d.name })} onClick={() => go(`personas/cobrar?deuda=${d.id}`)}>{t(d.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}</Button> : null}
      {...(place === undefined ? {} : { place })}
      {...open(`deudas/${d.id}`)}
    />
  );
}
