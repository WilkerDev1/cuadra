// Ficha de una tarjeta: el corte que hay que pagar y hasta cuándo. Pagarla es una transferencia con ese monto ya puesto.
import { CalendarClock } from 'lucide-react';
import { useCurrency, useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate, minorToDecimalString } from '../../../i18n/format';
import { AmountText, Button, cx } from '../../../ui';

export function CardBill({ accountId }: { accountId: Id }) {
  const t = useT();
  const go = useGo();
  const ws = useWorkspaceId();
  const today = useToday();
  const money = useMoneyFormat();
  const currency = useCurrency();
  const card = useCuadraQuery(queryDefs.card(ws, accountId)).data;
  if (card === undefined) return null;
  const edit = () => go(`/e/${ws}/cuentas/${accountId}/corte`);
  const bill = card.bill;
  if (bill === null)
    return (
      <Button variant="secondary" icon={CalendarClock} className="card-bill__set" onClick={edit}>
        {t('accounts.card.set')}
      </Button>
    );
  const owes = bill.leftMinor > 0;
  const pay = `/e/${ws}/transferencia?hacia=${accountId}&monto=${minorToDecimalString(bill.leftMinor, currency.minorDigits)}`;
  return (
    <section className="card-bill" aria-label={t('accounts.card.title')}>
      <div className="card-bill__main">
        <p className={cx('card-bill__when', bill.state === 'late' && 'is-late')}>
          {t(owes ? (bill.state === 'late' ? 'accounts.card.late' : 'accounts.card.open') : bill.state === 'none' ? 'accounts.card.none' : 'accounts.card.paid', { date: formatShortDate(bill.dueOn, today) })}
        </p>
        {owes ? <AmountText minor={bill.leftMinor} currency={currency} size="m" neutral /> : null}
        <p className="card-bill__meta">
          {[...(bill.billMinor > 0 && bill.leftMinor !== bill.billMinor ? [t('accounts.card.bill', { date: formatShortDate(bill.closedOn, today), amount: money(bill.billMinor) })] : []), t('accounts.card.closes', { date: formatShortDate(bill.nextClosing, today) })].join(' · ')}
        </p>
      </div>
      <div className="card-bill__actions">
        {owes ? (
          <Button variant="filled" onClick={() => go(pay)}>
            {t('accounts.card.pay')}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={edit}>
          {t('accounts.card.edit')}
        </Button>
      </div>
    </section>
  );
}
