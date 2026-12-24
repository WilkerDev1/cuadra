// Qué impide dar por hecha una fecha. Sin React: lo usan Por venir y el registro de un toque de Buscar.
import type { AgendaReason, ScheduleAgendaItem } from '../../core';

/** Lo que solo espera un sí. Con cualquier otro motivo, registrarlo fallaría: se dice antes de tocar. */
const WAITING: readonly (AgendaReason | null)[] = [null, 'confirm', 'estimate', 'held'];
type Block = Exclude<AgendaReason, 'confirm' | 'estimate' | 'held'>;
export const blockOf = (item: Pick<ScheduleAgendaItem, 'reason'>): Block | null => (WAITING.includes(item.reason) ? null : (item.reason as Block));
