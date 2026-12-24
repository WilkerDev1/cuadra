// Las filas de las tablas de Por venir. En la de la Agenda, lo que se mueve entre cuentas propias no entra ni sale: va sin cifra a
// los lados.
import type { ForecastItem, ForecastView, IsoDate, Minor } from '../../../core';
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

export interface PathLine {
  date: IsoDate;
  inMinor: Minor;
  outMinor: Minor;
  balanceMinor: Minor;
  /** El saldo de ese día sin el cambio que se prueba. */
  wasMinor: Minor | null;
  lowest: boolean;
}

/** El camino del saldo en filas: hoy, los días en que algo entra o sale (con o sin el cambio) y el último. */
export function pathLines(view: Pick<ForecastView, 'points' | 'lowest'>, before?: Pick<ForecastView, 'points'>): PathLine[] {
  const was = new Map(before?.points.map((p) => [p.date, p]));
  const last = view.points.length - 1;
  return view.points.flatMap((p, i) => {
    const b = was.get(p.date);
    if (i !== 0 && i !== last && p.date !== view.lowest.date && p.inMinor === 0 && p.outMinor === 0 && (b === undefined || (b.inMinor === 0 && b.outMinor === 0))) return [];
    return [{ date: p.date, inMinor: p.inMinor, outMinor: p.outMinor, balanceMinor: p.balanceMinor, wasMinor: b?.balanceMinor ?? null, lowest: p.date === view.lowest.date }];
  });
}
