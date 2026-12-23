// Lo que «Datos del negocio» enseña a la derecha de su fila en la lista de Ajustes.
import { queryDefs } from '../../app/data/queryDefs';
import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { useToday } from '../../app/state/day';
import { formatTaxId, guessTaxId, type Id } from '../../core';
import { useT } from '../../i18n';

/** El RNC o la cédula que sale en las facturas, o que todavía no hay. */
export function useDocumentsValue(wsId: Id | undefined) {
  const t = useT();
  const today = useToday();
  const { data } = useCuadraQuery({ ...queryDefs.invoiceDefaults(wsId ?? '', { kind: 'invoice', date: today }), enabled: wsId !== undefined });
  if (data === undefined) return undefined;
  const doc = guessTaxId(data.issuer.taxId);
  return doc === null ? data.issuer.taxId || t('invoices.settings.noTaxId') : <span className="num">{formatTaxId(doc)}</span>;
}
