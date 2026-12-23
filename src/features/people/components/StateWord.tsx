import type { InvoiceKind, InvoiceState } from '../../../core';
import { useT } from '../../../i18n';

/** En qué está una factura, con palabras. Una cotización o una nota de crédito emitidas no son algo por cobrar. */
export function StateWord({ state, kind }: { state: InvoiceState; kind: InvoiceKind }) {
  const t = useT();
  return <span className="ppl-state" data-state={state}>{t(state === 'open' && kind !== 'invoice' ? `invoices.open.${kind}` : `invoices.state.${state}`)}</span>;
}
