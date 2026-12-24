// Cómo se llama una fila para quien no la ve: en un estado de cuenta el mismo concepto se repite, así que lleva su día y su monto.
import { useMoneyFormat } from '../../../app/data/hooks';
import type { IsoDate, Minor } from '../../../core';
import { formatShortDate } from '../../../i18n/format';

export function useRowName(today: IsoDate): (description: string, date: IsoDate, minor: Minor) => string {
  const money = useMoneyFormat();
  return (description, date, minor) => [description, formatShortDate(date, today), money(minor)].join(', ');
}
