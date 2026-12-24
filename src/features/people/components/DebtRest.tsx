// El panel cuando no hay ninguna deuda elegida: lo primero que se paga o se cobra y lo que viene después, cada cosa en su día.
import { Wallet } from 'lucide-react';
import { useCurrency } from '../../../app/data/hooks';
import { RestPanel } from '../../../app/registry/inspector';
import type { DebtPlan, DebtStatus } from '../../../core';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Agenda, AmountText, Button, tap } from '../../../ui';
import { comingOf, type Coming } from '../logic/debts';
import { dueText } from '../logic/people';
import { sideWord, usePlace } from '../use';
import { WhoMark } from './WhoMark';

const NEXT = 8;

export function DebtRest({ plans, loose }: { plans: readonly DebtPlan[]; loose: readonly DebtStatus[] }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { open } = usePlace();
  const [first, ...rest] = comingOf(plans, loose, today);
  const what = (c: Coming) => (c.installment ? t(`debts.coming.${c.side}`) : sideWord(c.side));
  return (
    <RestPanel title={t('contacts.today')}>
      <div className="ppl-today">
        {first === undefined ? <p className="ppl-today__none">{t('debts.coming.none')}</p> : <First c={first} what={what(first)} />}
        {rest.length === 0 ? null : (
          <section aria-labelledby="ppl-next">
            <h3 id="ppl-next">{t('contacts.today.next')}</h3>
            <Agenda items={rest.slice(0, NEXT).map((c) => ({ id: c.debtId, day: formatShortDate(c.date, today), date: c.date, late: c.late, title: c.name, meta: what(c), amount: <AmountText minor={c.minor} currency={currency} neutral />, ...open(`deudas/${c.debtId}`) }))} />
          </section>
        )}
      </div>
    </RestPanel>
  );
}

function First({ c, what }: { c: Coming; what: string }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { go, open } = usePlace();
  const { href, onOpen } = open(`deudas/${c.debtId}`);
  return (
    <div className="ppl-first">
      <WhoMark contactId={c.contactId} name={c.name} />
      <a className="ppl-first__name" href={href} onClick={tap(onOpen)}>{c.name}</a>
      <p className="ppl-first__when" data-late={c.late || undefined}>{[what, c.installment && !c.late ? formatShortDate(c.date, today) : dueText(c.date, today, t)].filter((x) => x !== null).join(' · ')}</p>
      <div className="ppl-first__sum"><AmountText minor={c.minor} currency={currency} size="l" neutral animate /></div>
      <Button variant="filled" icon={Wallet} onClick={() => go(`personas/cobrar?deuda=${c.debtId}`)}>{t(c.side === 'owed' ? 'contacts.collect' : 'contacts.pay')}</Button>
    </div>
  );
}
