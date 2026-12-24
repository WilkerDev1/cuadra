// Deshacer entero lo que se hizo de una vez, y decir lo que pasó: qué se queda, o qué cambió después y dónde verlo. Lo usan
// Historial y lo que hizo o anotó un asistente.
import type { AuditEntry, Id } from '../../core';
import { useT } from '../../i18n';
import type { ChangeContext } from '../data/changes';
import { errorMessage } from '../data/errorMessage';
import { usePushToast } from '../data/hooks';
import { changedSince, groupUndone, undoReport, WHOLE_GROUP } from '../data/undone';
import { useCuadraMutation } from '../data/useCuadraMutation';
import { useGo } from '../registry/navigation';

/** Lo que se dice cuando no se deshizo. Lo que se tocó después se respeta: eso lo decide el núcleo. */
export function useRefused(ws: Id, ctx: ChangeContext): (error: unknown, whole: readonly AuditEntry[]) => void {
  const t = useT();
  const go = useGo();
  const pushToast = usePushToast();
  return (error, whole) => {
    const what = changedSince(error, whole, ctx, ws);
    if (what === null) return void pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
    const to = what.to;
    pushToast({ message: 'auditlog.undo.changed', params: { what: what.name }, tone: 'warn', ...(to === null ? {} : { action: { label: 'auditlog.undo.see', run: () => go(to) } }) });
  };
}

export function useUndoGroup(ws: Id, ctx: ChangeContext) {
  const t = useT();
  const refused = useRefused(ws, ctx);
  return useCuadraMutation(
    async (c, group: Id) => {
      // El grupo entero, no lo que la fila enseña: de ahí salen lo que queda a la vista y lo que cambió.
      let whole: readonly AuditEntry[] = [];
      try {
        whole = (await c.audit.list(ws, { group, limit: WHOLE_GROUP })).items;
        const { filed } = await c.undo.outlook(ws, group);
        const run = await c.undo.group(null, ws, group);
        return { value: run.status === 'already' ? undoReport(0, [], t) : groupUndone(whole, t, filed), warnings: [], auditActionId: null };
      } catch (error) {
        refused(error, whole);
        throw error;
      }
    },
    { successToast: (said) => said, errorToast: false },
  );
}
