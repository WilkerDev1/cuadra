// El monto de un fijo, igual en Por venir y en Pendientes.
import type { Minor, ScheduleKind } from '../../core';
import { useT } from '../../i18n';
import { AmountText, type AmountSize } from '../../ui';
import { useCurrency } from './hooks';

/** Con «~» si es una estimación; el lector oye «más o menos». */
export function FixedAmount({ minor, kind, estimate = false, size = 'row', plain = false }: { minor: Minor; kind: ScheduleKind; estimate?: boolean; size?: AmountSize; plain?: boolean }) {
  const t = useT();
  const currency = useCurrency();
  return (
    <span className="nowrap">
      {estimate ? (
        <>
          <span aria-hidden="true">~</span>
          <span className="visually-hidden">{t('upcoming.about')} </span>
        </>
      ) : null}
      <AmountText minor={minor} currency={currency} size={size} {...(plain || kind === 'transfer' ? { neutral: true } : { kind })} />
    </span>
  );
}
