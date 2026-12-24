// La Agenda: qué grupo toca, qué se puede contestar en cada fila y qué entra en «Registrar los 6».
import { addDays, type AgendaReason, type Id, type IsoDate, type OccurrenceRef, type PaydayView, type ScheduleAgendaItem } from '../../../core';

export type GroupId = 'overdue' | 'today' | 'before' | 'after';
export interface AgendaGroup<T extends ScheduleAgendaItem = ScheduleAgendaItem> {
  id: GroupId;
  items: T[];
}

const WEEK_DAYS = 7;

/** Dónde se parte la lista: el día de cobro o, sin ingreso fijo por delante, una semana. */
export const splitDay = (payday: Pick<PaydayView, 'next'> | undefined, today: IsoDate): IsoDate => payday?.next?.date ?? addDays(today, WEEK_DAYS);

export function groupAgenda<T extends ScheduleAgendaItem>(items: readonly T[], split: IsoDate): AgendaGroup<T>[] {
  const groups: Record<GroupId, T[]> = { overdue: [], today: [], before: [], after: [] };
  for (const i of items) groups[i.state === 'overdue' ? 'overdue' : i.state === 'today' ? 'today' : i.date < split ? 'before' : 'after'].push(i);
  return (['overdue', 'today', 'before', 'after'] as const).flatMap((id) => (groups[id].length === 0 ? [] : [{ id, items: groups[id] }]));
}

/** Lo que solo espera un sí. Con cualquier otro motivo, registrarlo fallaría: se dice antes de tocar. */
const WAITING: readonly (AgendaReason | null)[] = [null, 'confirm', 'estimate', 'held'];
export const blockOf = (item: Pick<ScheduleAgendaItem, 'reason'>): Exclude<AgendaReason, 'confirm' | 'estimate' | 'held'> | null =>
  WAITING.includes(item.reason) ? null : (item.reason as Exclude<AgendaReason, 'confirm' | 'estimate' | 'held'>);

export type Answer = 'post' | 'ask' | 'pay_card' | 'collect' | null;

/** Qué hace su botón. `ask`: el monto cambia cada vez, así que primero se escribe. `collect`: cobrarle o pagarle a alguien. */
export function answerOf(item: ScheduleAgendaItem): Answer {
  if (item.source === 'card') return 'pay_card';
  if (item.source === 'debt' || item.source === 'invoice') return 'collect';
  if (item.source !== 'schedule' || item.scheduleId === null || blockOf(item) !== null) return null;
  return item.amountIsEstimate ? 'ask' : 'post';
}

export const refOf = (item: Pick<ScheduleAgendaItem, 'scheduleId' | 'dueDate'>): OccurrenceRef => ({ scheduleId: item.scheduleId as Id, dueDate: item.dueDate });
export const refKey = (ref: OccurrenceRef): string => `${ref.scheduleId}:${ref.dueDate}`;

/** Las que se registran de una vez: monto fijo, sin nada que lo impida y sin sospecha de que ya estén anotadas. */
export function bulkOf(items: readonly ScheduleAgendaItem[], noted: ReadonlySet<string>): OccurrenceRef[] {
  return items.filter((i) => answerOf(i) === 'post' && !noted.has(refKey(refOf(i)))).map(refOf);
}
