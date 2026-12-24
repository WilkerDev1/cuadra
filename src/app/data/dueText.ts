// Cuándo vence algo, dicho como se dice. Un solo sitio: Personas, Facturas, Pendientes y las fichas dicen la misma fecha igual.
import type { IsoDate } from '../../core';
import type { TFunction } from '../../i18n';
import { dayDiff, formatShortDate } from '../../i18n/format';

/** Más atrás, los días ya no dicen nada: se da la fecha. */
const COUNTED_DAYS = 30;

const say = (family: string) => (date: IsoDate, today: IsoDate, t: TFunction): string => {
  const days = dayDiff(date, today);
  if (days < -COUNTED_DAYS) return t(`${family}.was`, { date: formatShortDate(date, today) });
  if (days < 0) return t(`${family}.late`, { n: -days });
  if (days === 0) return t(`${family}.today`);
  return days === 1 ? t(`${family}.tomorrow`) : t(`${family}.on`, { date: formatShortDate(date, today) });
};

const due = say('contacts.due');
/** «Venció hace 3 días», «Vence hoy», «Vence el 29 dic». */
export const dueText = (date: IsoDate | null, today: IsoDate, t: TFunction): string | null => (date === null ? null : due(date, today, t));

/** Lo que llega o se mueve no vence: «Tocaba ayer», «Toca hoy». */
export const turnText = say('attention.turn');

/** La fecha de un fijo: lo que se paga vence; lo que llega o se mueve, toca. */
export const scheduleText = (kind: unknown, date: IsoDate, today: IsoDate, t: TFunction): string => (kind === 'expense' ? due : turnText)(date, today, t);
