// El monto de un fijo, igual en Por venir y en Pendientes.
import type { Minor, ScheduleKind } from '../../core';
import { useT } from '../../i18n';
import { AmountText, type AmountSize } from '../../ui';
import { useCurrency } from './hooks';

/** Con «aprox.» delante si cambia cada vez: así los decimales siguen en columna. */
export function FixedAmount({ minor, kind, estimate = false, size = 'row', plain = false, highlight = false }: { minor: Minor; kind: ScheduleKind; estimate?: boolean; size?: AmountSize; plain?: boolean; /** La cifra de la pieza bosque. */ highlight?: boolean }) {
  const t = useT();
  const currency = useCurrency();
  return (
    <span className="up-amount nowrap">
      {estimate ? (
        <>
          <span aria-hidden="true" className="t-meta">{t('upcoming.about')} </span>
          <span className="visually-hidden">{t('upcoming.about.say')} </span>
        </>
      ) : null}
      <AmountText minor={minor} currency={currency} size={size} {...(plain || kind === 'transfer' ? { neutral: true } : { kind })} {...(highlight ? { highlight, onForest: true, animate: true } : {})} />
    </span>
  );
}
