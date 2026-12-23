// Lo que se contesta a una fecha, siempre con su «Deshacer»: vuelve a pedirse y no queda nada anotado de más.
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { recordSaved } from '../../../app/moments';
import type { Cuadra, Id, Mutation, OccurrenceRef, PostOverrides, ScheduleKind, ScheduleSuggestion } from '../../../core';
import { useModule } from '../../../app/registry/hooks';
import { useMoneyFormat } from '../../../app/data/hooks';

/** Lleva consigo la acción del historial, que es lo que se deshace. */
export async function withAction<T>(m: Promise<Mutation<T>>): Promise<Mutation<{ value: T; actionId: Id | null }>> {
  const done = await m;
  return { ...done, value: { value: done.value, actionId: done.auditActionId } };
}
const undoSchedules = (c: Cuadra, r: { actionId: Id | null }) => (r.actionId === null ? Promise.resolve() : c.schedules.undo(r.actionId));

/** «Pagado», «Llegó» o «Hecho»: la misma palabra en el botón y en el aviso. */
export const doneKey = (kind: ScheduleKind): string => `upcoming.done.${kind}`;

export function usePost() {
  const money = useMoneyFormat();
  return useCuadraMutation((c, i: OccurrenceRef & { overrides?: PostOverrides }) => withAction(c.schedules.post(i.scheduleId, i.dueDate, i.overrides ?? {})), {
    successToast: ({ value: { transaction: tx } }) => ({ key: `upcoming.toast.${tx.kind}`, params: { name: tx.description, amount: money(tx.amountMinor) } }),
    undo: undoSchedules,
    moment: (r) => recordSaved(r.value.transaction.id),
  });
}

export function usePostMany() {
  const ws = useWorkspaceId();
  return useCuadraMutation((c, refs: readonly OccurrenceRef[]) => withAction(c.schedules.postMany(ws, refs)), {
    successToast: ({ value }) => ({ key: value.failed.length === 0 ? 'upcoming.toast.many' : 'upcoming.toast.some', params: { n: value.done.length, failed: value.failed.length } }),
    undo: undoSchedules,
  });
}

export function useSkip() {
  return useCuadraMutation((c, i: OccurrenceRef & { name: string }) => withAction(c.schedules.skip(i.scheduleId, i.dueDate)), {
    successToast: (_, i) => ({ key: 'upcoming.toast.skipped', params: { name: i.name } }),
    undo: undoSchedules,
  });
}

/** Da la fecha por hecha con un movimiento que ya estaba: no se anota otro. */
export function useLinkNoted() {
  return useCuadraMutation((c, i: OccurrenceRef & { transactionId: Id }) => withAction(c.schedules.link(i.scheduleId, i.dueDate, i.transactionId)), {
    successToast: ({ value }) => ({ key: 'upcoming.toast.linked', params: { name: value.transaction.description } }),
    undo: undoSchedules,
  });
}

/** «Sí, se repite»: el fijo sale tal como se vio en lo anotado. */
export function useAcceptIdea() {
  const ws = useWorkspaceId();
  const subscriptions = useModule('subscriptions');
  return useCuadraMutation(
    async (c, idea: ScheduleSuggestion): Promise<Mutation<{ id: Id; name: string }>> => {
      if (idea.subscription && subscriptions) {
        const m = await c.subscriptions.accept(ws, idea.key);
        return { ...m, value: { id: m.value.scheduleId, name: m.value.description } };
      }
      const m = await c.schedules.create(idea.draft);
      return { ...m, value: { id: m.value.id, name: m.value.description } };
    },
    { successToast: (s) => ({ key: 'upcoming.toast.created', params: { name: s.name } }), undo: (c, s) => c.schedules.end(s.id) },
  );
}
