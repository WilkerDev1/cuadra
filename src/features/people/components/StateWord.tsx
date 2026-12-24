import type { InvoiceKind, InvoiceState } from '../../../core';
import { useT, type TFunction } from '../../../i18n';

/** En qué está una factura, con palabras. Una cotización o una nota de crédito emitidas no son algo por cobrar. */
export const stateText = ({ state, kind }: { state: InvoiceState; kind: InvoiceKind }, t: TFunction): string => t(state === 'open' && kind !== 'invoice' ? `invoices.open.${kind}` : `invoices.state.${state}`);

export function StateWord({ state, kind }: { state: InvoiceState; kind: InvoiceKind }) {
  return <span className="ppl-state" data-state={state}>{stateText({ state, kind }, useT())}</span>;
}
