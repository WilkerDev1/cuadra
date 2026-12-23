// El total de lo filtrado: lo que entró, lo que salió, el neto y cuántos son. Es de lo que ya se movió; lo fechado después
// de hoy va aparte. Las transferencias y los saldos iniciales no suman: no son entrada ni salida. Primero el resultado y
// luego sus dos lados, que además filtran.
import type { CashTotals, Currency, Totals, TxFilter } from '../../../core';
import { useT } from '../../../i18n';
import { AmountText, InfoTip, InOut, MoneyNotes } from '../../../ui';

export function TotalsBar({ cash, totals, currency, filter, onFilter }: { cash: CashTotals; totals: Totals; currency: Currency; filter: TxFilter; onFilter?: (filter: TxFilter) => void }) {
  const t = useT();
  /** Deja solo ese lado o, si ya estaba solo, lo quita. */
  const only = (kind: 'income' | 'expense') => () => {
    const { kinds, ...rest } = filter;
    onFilter?.(kinds?.length === 1 && kinds[0] === kind ? rest : { ...rest, kinds: [kind] });
  };
  return (
    <section className="lg-totals" aria-label={t('ledger.totals.label')}>
      <div className="lg-totals__line">
        <p className="lg-totals__net">
          {t('ledger.totals.net')}
          <AmountText minor={cash.netMinor} currency={currency} neutral animate />
          <InfoTip>{t('ledger.totals.tip')}</InfoTip>
        </p>
        {cash.scheduled === null ? null : <MoneyNotes todayMinor={cash.netMinor} scheduledMinor={cash.scheduled.netMinor} currency={currency} />}
        <p className="lg-totals__count">
          {t('ledger.totals.count', { n: totals.count })}
          {totals.voidedCount > 0 ? ` · ${t('ledger.totals.voided', { n: totals.voidedCount })}` : ''}
        </p>
      </div>
      <InOut inMinor={cash.inMinor} outMinor={cash.outMinor} currency={currency} {...(onFilter === undefined ? {} : { onOpenIn: only('income'), onOpenOut: only('expense') })} />
    </section>
  );
}
