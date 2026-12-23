// Lo que se dice de una cuenta en su fila, y cómo se dice un día.
import { useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { IsoDate } from '../../../core';
import { useT, type TFunction } from '../../../i18n';
import { dayDiff, formatShortDate } from '../../../i18n/format';
import type { AccountNote } from '../logic/accounts';

/** «hoy», «ayer», «el 12 dic»: sigue a un verbo. */
export function whenOf(t: TFunction, iso: IsoDate, today: IsoDate): string {
  const diff = dayDiff(iso, today);
  return diff === 0 ? t('accounts.when.today') : diff === -1 ? t('accounts.when.yesterday') : t('accounts.when.date', { date: formatShortDate(iso, today) });
}

export function Notes({ notes }: { notes: readonly AccountNote[] }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  return notes.map((n, i) => (
    <span key={n.code}>
      {i === 0 ? '' : ' · '}
      <span className={n.warn ? 'acc-warn' : undefined}>
        {t(`accounts.note.${n.code}`, {
          ...(n.amountMinor === undefined ? {} : { amount: money(n.amountMinor) }),
          ...(n.date === undefined ? {} : { date: formatShortDate(n.date, today), when: whenOf(t, n.date, today) }),
        })}
      </span>
    </span>
  ));
}
