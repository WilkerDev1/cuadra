// Cómo se dicen las cosas en Por venir: una regla, una fecha, un monto que puede cambiar.
import { useMemo } from 'react';
import { useCurrency, useMoneyFormat, useMoneyParse } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { IsoDate, Minor, ScheduleKind, ScheduleRule } from '../../../core';
import { useT } from '../../../i18n';
import { formatLongDay, formatShortDate, isNearDate, minorToDecimalString } from '../../../i18n/format';
import { AmountText, type AmountSize } from '../../../ui';
import { ruleWords } from '../../../app/data/ruleWords';

export function useWords() {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  return useMemo(
    () => ({
      rule: (rule: ScheduleRule) => ruleWords(rule, t),
      /** «15 dic». */
      short: (iso: IsoDate) => formatShortDate(iso, today),
      /** «martes 15 dic». */
      long: (iso: IsoDate) => formatLongDay(iso, { year: !isNearDate(iso, today) }),
      /** «~RD$2,300.00» si el monto cambia cada vez. */
      money: (minor: Minor, estimate = false) => `${estimate ? '~' : ''}${money(minor)}`,
    }),
    [t, today, money],
  );
}

/** El monto de un fijo. Con «~» si es una estimación; el lector oye «más o menos». */
export function FixedAmount({ minor, kind, estimate = false, size = 'row', plain = false }: { minor: Minor; kind: ScheduleKind; estimate?: boolean; size?: AmountSize; plain?: boolean }) {
  const t = useT();
  const currency = useCurrency();
  return (
    <span className="up-amount">
      {estimate ? (
        <>
          <span aria-hidden="true" className="up-amount__about">~</span>
          <span className="visually-hidden">{t('upcoming.about')} </span>
        </>
      ) : null}
      <AmountText minor={minor} currency={currency} size={size} {...(plain || kind === 'transfer' ? { neutral: true } : { kind })} />
    </span>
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
