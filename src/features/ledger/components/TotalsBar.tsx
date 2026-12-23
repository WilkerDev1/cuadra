// Totales del filtro: entradas, salidas y neto de lo que ya se movió. Lo fechado después de hoy va en letra pequeña;
// transferencias y saldos iniciales, aparte (no suman aquí).
import type { CashTotals, Currency, Totals } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, InfoTip, MoneyNotes } from '../../../ui';

export function TotalsBar({ cash, totals, currency }: { cash: CashTotals; totals: Totals; currency: Currency }) {
  const t = useT();
  return (
    <section className="lg-totals" aria-label={t('ledger.totals.label')}>
      <dl className="lg-totals__list">
        <div className="lg-totals__item">
          <dt>{t('ledger.totals.in')}</dt>
          <dd>
            {/* Un cero no es una entrada ni una salida: va en tinta neutra, sin signo ni color */}
            <AmountText minor={cash.inMinor} {...(cash.inMinor === 0 ? { neutral: true } : { kind: 'income' as const })} currency={currency} size="m" />
          </dd>
        </div>
        <div className="lg-totals__item">
          <dt>{t('ledger.totals.out')}</dt>
          <dd>
            <AmountText minor={cash.outMinor} {...(cash.outMinor === 0 ? { neutral: true } : { kind: 'expense' as const })} currency={currency} size="m" />
          </dd>
        </div>
        <div className="lg-totals__item lg-totals__item--net">
          <dt>
            {t('ledger.totals.net')}
            <InfoTip>{t('ledger.totals.tip')}</InfoTip>
          </dt>
          <dd>
            <AmountText minor={cash.netMinor} currency={currency} size="m" rule="double" animate />
          </dd>
        </div>
      </dl>
      {cash.scheduled === null ? null : (
        <MoneyNotes todayMinor={cash.netMinor} scheduledMinor={cash.scheduled.netMinor} currency={currency} />
      )}
      <p className="lg-totals__count">
        {t('ledger.totals.count', { n: totals.count })}
        {totals.voidedCount > 0 ? ` · ${t('ledger.totals.voided', { n: totals.voidedCount })}` : ''}
      </p>
    </section>
  );
}
