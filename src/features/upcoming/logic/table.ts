// Las filas de la tabla de la Agenda. Lo que se mueve entre cuentas propias no entra ni sale: va sin cifra a los lados.
import type { ForecastItem, IsoDate, Minor } from '../../../core';
import type { AgendaDay } from './days';

export interface AgendaLine {
  item: ForecastItem;
  date: IsoDate;
  what: string;
  from: string;
  inMinor: Minor;
  outMinor: Minor;
  /** El saldo al acabar su día. `null` en lo atrasado: cuenta hoy, no en su fecha. */
  leftMinor: Minor | null;
  late: boolean;
  /** El monto cambia cada vez. */
  about: boolean;
}

export function tableRows(items: readonly ForecastItem[], days: readonly AgendaDay[], from: (i: ForecastItem) => string): AgendaLine[] {
  const left = new Map(days.map((d) => [d.date, d.leftMinor]));
  return items.map((item) => ({
    item,
    date: item.date,
    what: item.description,
    from: from(item),
    inMinor: Math.max(0, item.netMinor),
    outMinor: Math.max(0, -item.netMinor),
    leftMinor: left.get(item.date) ?? null,
    late: item.state === 'overdue',
    about: item.amountIsEstimate,
  }));
}
