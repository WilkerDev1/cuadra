// Ficha de una tarjeta: el corte que hay que pagar y hasta cuándo. Pagarla es una transferencia con ese monto ya puesto.
import { CalendarClock } from 'lucide-react';
import { useMoneyFormat, useWorkspaceId } from '../../../app/data/hooks';
import { queryDefs } from '../../../app/data/queryDefs';
import { useCuadraQuery } from '../../../app/data/useCuadraQuery';
import { useGo } from '../../../app/registry/navigation';
import { useToday } from '../../../app/state/day';
import type { Id } from '../../../core';
import { useT } from '../../../i18n';
import { formatDate } from '../../../i18n/format';
import { AmountText, Button, cx } from '../../../ui';
import { useCurrency } from '../data';

const dated = (iso: string, today: string) => (iso.slice(0, 4) === today.slice(0, 4) ? formatDate(iso).replace(/ \d{4}$/, '') : formatDate(iso));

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
        {t('ledger.card.set')}
      </Button>
    );
  const owes = bill.leftMinor > 0;
  const pay = `/e/${ws}/transferencia?hacia=${accountId}&monto=${(bill.leftMinor / 10 ** currency.minorDigits).toFixed(currency.minorDigits)}`;
  return (
    <section className="card-bill" aria-label={t('ledger.card.title')}>
      <div className="card-bill__main">
        <p className={cx('card-bill__when', bill.state === 'late' && 'is-late')}>
          {t(owes ? (bill.state === 'late' ? 'ledger.card.late' : 'ledger.card.open') : bill.state === 'none' ? 'ledger.card.none' : 'ledger.card.paid', { date: dated(bill.dueOn, today) })}
        </p>
        {owes ? <AmountText minor={bill.leftMinor} currency={currency} size="m" neutral /> : null}
        <p className="card-bill__meta">
          {[...(bill.billMinor > 0 && bill.leftMinor !== bill.billMinor ? [t('ledger.card.bill', { date: dated(bill.closedOn, today), amount: money(bill.billMinor) })] : []), t('ledger.card.closes', { date: dated(bill.nextClosing, today) })].join(' · ')}
        </p>
      </div>
      <div className="card-bill__actions">
        {owes ? (
          <Button variant="filled" onClick={() => go(pay)}>
            {t('ledger.card.pay')}
          </Button>
        ) : null}
        <Button variant="ghost" onClick={edit}>
          {t('ledger.card.edit')}
        </Button>
      </div>
    </section>
  );
}
