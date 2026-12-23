// Aceptar una idea de fijo. Contestar a una fecha lo comparten Por venir y Pendientes (`app/data/answers`).
import { useWorkspaceId } from '../../../app/data/hooks';
import { useCuadraMutation } from '../../../app/data/useCuadraMutation';
import { useModule } from '../../../app/registry/hooks';
import type { Id, Mutation, ScheduleSuggestion } from '../../../core';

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
