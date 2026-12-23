import type { Currency, InvoiceSummary } from '../../../core';
import { useToday } from '../../../app/state/day';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { AmountText, List, ListItem } from '../../../ui';
import { dueText } from '../logic/people';
import { invoiceTitle } from '../paper/invoicePaper';
import { usePlace } from '../use';
import { StateWord } from './StateWord';

/** Un borrador se sigue escribiendo; lo demás se mira. */
export const invoicePath = (i: Pick<InvoiceSummary, 'id' | 'state'>): string => (i.state === 'draft' ? `facturas/${i.id}/editar` : `facturas/${i.id}`);

/** Facturas y cotizaciones en filas. `withPerson: false` en la ficha de la persona, que ya dice quién es. */
export function InvoiceList({ items, currency, label, withPerson = true, selected = null }: { items: readonly InvoiceSummary[]; currency: Currency; label: string; withPerson?: boolean; selected?: string | null }) {
  const t = useT();
  const today = useToday();
  const { open } = usePlace();
  return (
    <List label={label}>
      {items.map((i) => {
        const number = invoiceTitle(i, t);
        const late = i.state === 'overdue' || i.state === 'open' || i.state === 'partial' ? dueText(i.dueDate, today, t) : null;
        const who = i.contact?.name ?? t('invoices.noCustomer');
        const amount = i.state === 'partial' || i.state === 'overdue' || i.state === 'open' ? i.pendingMinor : i.totalMinor;
        return (
          <ListItem
            key={i.id}
            rowId={i.id}
            wrap
            title={withPerson ? who : i.description === '' ? number : i.description}
            name={`${number}, ${who}`}
            meta={[number, late ?? formatShortDate(i.issueDate, today)].join(' · ')}
            muted={i.state === 'voided'}
            selected={selected === i.id}
            trailing={<AmountText minor={amount} currency={currency} neutral voided={i.state === 'voided'} />}
            trailingMeta={<StateWord state={i.state} kind={i.kind} />}
            {...open(invoicePath(i))}
          />
        );
      })}
    </List>
  );
}
