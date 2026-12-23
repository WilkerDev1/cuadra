import type { InvoiceState } from '../../../core';
import { useT } from '../../../i18n';

/** En qué está una factura, con palabras. Solo lo vencido lleva color. */
export function StateWord({ state }: { state: InvoiceState }) {
  const t = useT();
  return <span className="ppl-state" data-state={state}>{t(`invoices.state.${state}`)}</span>;
}
