import type { Id, ScheduleAgendaItem } from '../../core';
import { entityPath } from '../registry/entities';
import { hrefFor } from '../registry/links';

/** A dónde lleva una fecha de la agenda: la ficha del fijo en esa fecha, la deuda, la factura, la tarjeta o el movimiento ya anotado. */
export function itemPath(item: ScheduleAgendaItem, ws: Id): string | null {
  if (item.source === 'transaction' && item.transactionId !== null) return hrefFor({ type: 'movement', id: item.transactionId }, ws);
  if (item.source === 'card' && item.toAccountId !== null) return hrefFor({ type: 'account', id: item.toAccountId }, ws);
  if (item.source === 'invoice' && item.invoice !== undefined) return entityPath(ws, 'invoice', item.invoice.id);
  if (item.scheduleId !== null) return hrefFor({ type: 'schedule', id: item.scheduleId, dueDate: item.dueDate }, ws);
  return item.debtId === null ? null : entityPath(ws, 'debt', item.debtId);
}
