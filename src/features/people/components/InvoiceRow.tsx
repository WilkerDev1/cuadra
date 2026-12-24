import type { ReactNode } from 'react';
import { useCurrency } from '../../../app/data/hooks';
import { useToday } from '../../../app/state/day';
import type { InvoiceSummary } from '../../../core';
import { useT } from '../../../i18n';
import { formatShortDate } from '../../../i18n/format';
import { Button, WideRow, type ListItemProps } from '../../../ui';
import { daysToPay } from '../logic/invoices';
import { dueText } from '../logic/people';
import { invoiceTitle } from '../paper/invoicePaper';
import { usePlace } from '../use';
import { PaperMark } from './PaperMark';
import { StateWord } from './StateWord';

/** Un borrador se sigue escribiendo; lo demás se mira. */
export const invoicePath = (i: Pick<InvoiceSummary, 'id' | 'state'>): string => (i.state === 'draft' ? `facturas/${i.id}/editar` : `facturas/${i.id}`);
export const isWaiting = (i: Pick<InvoiceSummary, 'kind' | 'state'>): boolean => i.kind === 'invoice' && (i.state === 'open' || i.state === 'partial' || i.state === 'overdue');

/** Una factura, cotización o nota de crédito en su fila. `withPerson: false` en la ficha de la persona, que ya dice quién es. */
export function InvoiceRow({ i, withPerson = true, selected = false, place }: { i: InvoiceSummary; withPerson?: boolean; selected?: boolean; place?: ListItemProps['place'] }) {
  const t = useT();
  const today = useToday();
  const currency = useCurrency();
  const { go, open } = usePlace();
  const number = invoiceTitle(i, t);
  const who = i.contact?.name ?? t('invoices.noCustomer');
  const waits = isWaiting(i);
  const took = daysToPay(i);
  const when: ReactNode = waits ? (dueText(i.dueDate, today, t) ?? formatShortDate(i.issueDate, today)) : took !== null ? t('invoices.took', { n: took }) : formatShortDate(i.issueDate, today);
  return (
    <WideRow
      rowId={i.id}
      lead={<PaperMark contact={i.contact} state={i.state} kind={i.kind} />}
      title={withPerson ? who : i.description === '' ? number : i.description}
      name={`${number}, ${who}`}
      cells={[
        { id: 'number', value: number },
        { id: 'when', value: when, ...(i.state === 'overdue' ? { tone: 'warn' as const } : {}) },
        ...(withPerson ? [{ id: 'what', value: i.description, wide: true }] : []),
      ]}
      minor={waits ? i.pendingMinor : i.totalMinor}
      currency={currency}
      trailingMeta={<StateWord state={i.state} kind={i.kind} />}
      voided={i.state === 'voided'}
      selected={selected}
      {...(withPerson ? { action: waits ? <Button size="sm" aria-label={t('contacts.collectFrom', { name: `${who}, ${number}` })} onClick={() => go(`personas/cobrar?factura=${i.id}`)}>{t('contacts.collect')}</Button> : null } : {})}
      {...(place === undefined ? {} : { place })}
      {...open(invoicePath(i))}
    />
  );
}
