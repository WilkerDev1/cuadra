// Cómo se dicen las cosas en Por venir: una regla, una fecha, un monto que puede cambiar.
import { useMemo } from 'react';
import { useCurrency, useMoneyFormat, useMoneyParse } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { onceOn, type IsoDate, type Minor, type ScheduleRule } from '../../../core';
import { useT } from '../../../i18n';
import { formatLongDay, formatMonthOf, formatShortDate, isNearDate, minorToDecimalString } from '../../../i18n/format';
import { ruleWords } from '../../../app/data/ruleWords';
import { saysWhen } from '../logic/fixed';

export function useWords() {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  return useMemo(
    () => ({
      rule: (rule: ScheduleRule) => ruleWords(rule, t),
      /** «Cada día 5»; con la fecha si la regla no la deja ver: «Cada 2 meses, el 5 · 5 feb». Lo que pasa una sola vez, su fecha. */
      when: (rule: ScheduleRule, next: IsoDate | null = null) => {
        const once = onceOn(rule);
        if (once !== null) return formatShortDate(once, today);
        return next === null || saysWhen(rule, next, today) ? ruleWords(rule, t) : `${ruleWords(rule, t)} · ${formatShortDate(next, today)}`;
      },
      /** «15 dic». */
      short: (iso: IsoDate) => formatShortDate(iso, today),
      /** «martes 15 dic». */
      long: (iso: IsoDate) => formatLongDay(iso, { year: !isNearDate(iso, today) }),
      /** «marzo de 2027»; corto, «mar 2027». `month` es `2027-03`. */
      month: (month: string, short = false) => formatMonthOf(month, today, { short }),
      /** «mar», donde el año ya se sabe. */
      monthName: (month: string) => formatMonthOf(month, `${month}-01`, { short: true }),
      /** «aprox. RD$2,300.00» si el monto cambia cada vez. */
      money: (minor: Minor, estimate = false) => (estimate ? `${t('upcoming.about')} ${money(minor)}` : money(minor)),
    }),
    [t, today, money],
  );
}

/** Texto de un campo de monto y al revés. `null`: no es un monto mayor que cero. */
export function useAmountField() {
  const parse = useMoneyParse();
  const currency = useCurrency();
  return useMemo(
    () => ({
      prefix: currency.symbol ?? currency.code,
      text: (minor: Minor) => (minor === 0 ? '' : minorToDecimalString(minor, currency.minorDigits)),
      read: (text: string): Minor | null => {
        const r = parse(text);
        return r.ok && r.value > 0 ? r.value : null;
      },
      /** Vacío vale cero: no poner nada en un apartado es una respuesta. */
      readOrZero: (text: string): Minor | null => {
        if (text.trim() === '') return 0;
        const r = parse(text);
        return r.ok && r.value >= 0 ? r.value : null;
      },
    }),
    [parse, currency],
  );
}
