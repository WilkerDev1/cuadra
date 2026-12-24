// Lo que se contesta a una fecha de un fijo, siempre con su «Deshacer»: vuelve a pedirse y no queda nada anotado de más.
// Lo usan Por venir y Pendientes: el mismo botón hace lo mismo en los dos.
import type { Cuadra, Id, IsoDate, Mutation, OccurrenceRef, PostOverrides, ScheduleKind } from '../../core';
import { recordSaved } from '../moments';
import { blockOf } from './agendaBlock';
import { useMoneyFormat, useWorkspaceId } from './hooks';
import { useCuadraMutation } from './useCuadraMutation';

/** Lleva consigo la acción del historial, que es lo que se deshace. */
export async function withAction<T>(m: Promise<Mutation<T>>): Promise<Mutation<{ value: T; actionId: Id | null }>> {
  const done = await m;
  return { ...done, value: { value: done.value, actionId: done.auditActionId } };
}
/** Deshace esa acción: lo registrado vuelve a pedirse, lo creado no queda como terminado a medias. */
export const undoAction = (c: Cuadra, r: { actionId: Id | null }) => (r.actionId === null ? Promise.resolve() : c.schedules.undo(r.actionId));

/** «Pagado», «Llegó» o «Hecho»: la misma palabra en el botón y en el aviso. */
export const doneKey = (kind: ScheduleKind): string => `upcoming.done.${kind}`;

export function usePost() {
  const money = useMoneyFormat();
  return useCuadraMutation((c, i: OccurrenceRef & { overrides?: PostOverrides }) => withAction(c.schedules.post(i.scheduleId, i.dueDate, i.overrides ?? {})), {
    successToast: ({ value: { transaction: tx } }) => ({ key: `upcoming.toast.${tx.kind}`, params: { name: tx.description, amount: money(tx.amountMinor) } }),
    undo: undoAction,
    moment: (r) => recordSaved(r.value.transaction.id),
  });
}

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

export function usePostMany() {
  const ws = useWorkspaceId();
  return useCuadraMutation((c, refs: readonly OccurrenceRef[]) => withAction(c.schedules.postMany(ws, refs)), {
    successToast: ({ value }) => ({ key: value.failed.length === 0 ? 'upcoming.toast.many' : 'upcoming.toast.some', params: { n: value.done.length, failed: value.failed.length } }),
    undo: undoAction,
  });
}

export function useSkip() {
  return useCuadraMutation((c, i: OccurrenceRef & { name: string }) => withAction(c.schedules.skip(i.scheduleId, i.dueDate)), {
    successToast: (_, i) => ({ key: 'upcoming.toast.skipped', params: { name: i.name } }),
    undo: undoAction,
  });
}

/** Da la fecha por hecha con un movimiento que ya estaba: no se anota otro. */
export function useLinkNoted() {
  return useCuadraMutation((c, i: OccurrenceRef & { transactionId: Id }) => withAction(c.schedules.link(i.scheduleId, i.dueDate, i.transactionId)), {
    successToast: ({ value }) => ({ key: 'upcoming.toast.linked', params: { name: value.transaction.description } }),
    undo: undoAction,
  });
}
