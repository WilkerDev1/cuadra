import type { ContactStatementLine, Currency, Minor } from '../../../core';
import { useMoneyFormat } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatDateShort } from '../../../i18n/format';
import { AmountText, List, ListItem } from '../../../ui';
import { statementLabel } from '../logic/people';
import { usePlace } from '../use';

/** La cuenta de alguien, línea a línea, con lo que quedaba después de cada una. */
export function AccountLines({ lines, currency, label }: { lines: readonly ContactStatementLine[]; currency: Currency; label: string }) {
  const t = useT();
  const today = useToday();
  const money = useMoneyFormat();
  const { open } = usePlace();
  const left = (minor: Minor) => (minor < 0 ? t('contacts.line.credit', { amount: money(-minor) }) : t('contacts.line.left', { amount: money(minor) }));
  return (
    <List label={label}>
      {lines.map((l, i) => {
        // Cada línea abre lo que la hizo: la factura, el movimiento o, si solo se fió, la deuda.
        const to = l.invoiceId !== null ? `facturas/${l.invoiceId}` : l.transactionId !== null ? `movimientos/${l.transactionId}` : `deudas/${l.debtId}`;
        const down = l.chargeMinor === 0;
        return (
          <ListItem
            key={`${l.date}-${i}`}
            title={statementLabel(l, t)}
            meta={formatDateShort(l.date, today)}
            trailing={
              <span className="ppl-line" data-down={down || undefined}>
                <span aria-hidden="true">{down ? '−' : '+'}</span>
                <AmountText minor={down ? l.paymentMinor : l.chargeMinor} currency={currency} neutral />
              </span>
            }
            trailingMeta={left(l.balanceMinor)}
            {...open(to)}
          />
        );
      })}
    </List>
  );
}
