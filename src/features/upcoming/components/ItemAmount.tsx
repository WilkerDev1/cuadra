// La cifra de una cosa por venir. Casi todo sale, así que lo que sale va en su tinta normal y lo que entra se distingue.
import { useCurrency } from '../../../app/data/hooks';
import type { ForecastItem } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, type AmountSize } from '../../../ui';

export function ItemAmount({ item, size = 'row' }: { item: Pick<ForecastItem, 'amountMinor' | 'amountIsEstimate' | 'netMinor' | 'kind'>; size?: AmountSize }) {
  const t = useT();
  const currency = useCurrency();
  const way = item.netMinor > 0 ? ({ kind: 'income' } as const) : item.netMinor < 0 ? ({ neutral: true } as const) : ({ kind: 'transfer', neutral: true } as const);
  return (
    <span className="up-amount nowrap">
      {item.amountIsEstimate ? (
        <>
          <span aria-hidden="true" className="t-meta">{t('upcoming.about')} </span>
          <span className="visually-hidden">{t('upcoming.about.say')} </span>
        </>
      ) : null}
      <AmountText minor={item.netMinor < 0 ? -item.amountMinor : item.amountMinor} currency={currency} size={size} {...way} />
    </span>
  );
}
