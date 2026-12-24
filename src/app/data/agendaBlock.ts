// Qué impide dar por hecha una fecha. Sin React: lo usan Por venir y el registro de un toque de Buscar.
import type { AgendaReason, Cuadra, Id, IsoDate, OccurrenceRef, ScheduleAgendaItem } from '../../core';

/** Lo que solo espera un sí. Con cualquier otro motivo, registrarlo fallaría: se dice antes de tocar. */
const WAITING: readonly (AgendaReason | null)[] = [null, 'confirm', 'estimate', 'held'];
type Block = Exclude<AgendaReason, 'confirm' | 'estimate' | 'held'>;
export const blockOf = (item: Pick<ScheduleAgendaItem, 'reason'>): Block | null => (WAITING.includes(item.reason) ? null : (item.reason as Block));

/**
 * La fecha de un fijo que se puede dar por hecha de un toque sin tenerla delante (desde Buscar): la única que toca, de
 * este mes, con su monto. `null`: hay que mirarla en su ficha, porque aún no llega, porque hay varias o viene de un mes
 * anterior (el toque no diría cuál), porque cambia de monto, porque algo lo impide o porque parece que ya está anotada.
 * Registrarla dos veces es peor que un toque más.
 */
export async function dueNow(c: Pick<Cuadra, 'schedules'>, ws: Id, scheduleId: Id, today: IsoDate): Promise<OccurrenceRef | null> {
  const [agenda, noted] = await Promise.all([c.schedules.agenda(ws, { from: today, to: today }), c.schedules.noted(ws)]);
  const open = agenda.filter((i) => i.source === 'schedule' && i.scheduleId === scheduleId);
  const due = open.length === 1 ? open[0]! : undefined;
  if (due === undefined || due.dueDate.slice(0, 7) < today.slice(0, 7) || due.amountIsEstimate || blockOf(due) !== null) return null;
  return noted.some((n) => n.scheduleId === scheduleId && n.dueDate === due.dueDate) ? null : { scheduleId, dueDate: due.dueDate };
}
