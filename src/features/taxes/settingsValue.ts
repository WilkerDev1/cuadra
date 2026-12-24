import { useCuadraQuery } from '../../app/data/useCuadraQuery';
import { formatTaxId, type Id } from '../../core';
import { t } from '../../i18n';
import { taxDefs } from './data';

/** A la derecha de «Impuestos» en Ajustes: el RNC puesto, o que falta. */
export function useProfileValue(ws: Id | undefined): string | undefined {
  const { data } = useCuadraQuery({ ...taxDefs.profile(ws ?? ''), enabled: ws !== undefined });
  if (data === undefined) return undefined;
  return data?.taxId == null ? t('taxes.settings.none') : formatTaxId(data.taxId);
}
