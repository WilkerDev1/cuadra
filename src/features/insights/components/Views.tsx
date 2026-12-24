// Guardar lo que se ve, cambiarle el nombre, duplicarlo y quitarlo.
import { useState } from 'react';
import { Copy, Pencil, Save, Trash2 } from 'lucide-react';
import type { Id, SavedView, TxFilter } from '../../../core';
import { useCuadra } from '../../../app/data/CuadraProvider';
import { errorMessage } from '../../../app/data/errorMessage';
import { useUiStore } from '../../../app/state/uiStore';
import { useT } from '../../../i18n';
import { Dialog, Field as FormField, Input, type MenuItem } from '../../../ui';
import { toRecipe, type SummaryState } from '../model/state';

type NameDialog = { mode: 'save' | 'rename'; name: string; error: string | null } | null;

export interface ViewActionsInput {
  ws: Id;
  view: SavedView<'summary'> | null;
  dirty: boolean;
  state: SummaryState;
  /** Lo que se ve, con el camino ya hecho filtro. */
  filter: TxFilter;
  /** Abrir una vista. `null`: la misma pantalla, suelta. */
  onOpen: (id: Id | null) => void;
}

export function useViewActions({ ws, view, dirty, state, filter, onOpen }: ViewActionsInput) {
  const t = useT();
  const cuadra = useCuadra();
  const pushToast = useUiStore((s) => s.pushToast);
  const [dialog, setDialog] = useState<NameDialog>(null);
  const [removing, setRemoving] = useState(false);
  const [busy, setBusy] = useState(false);
  const recipe = () => toRecipe(state, filter);
  const run = async (work: () => Promise<string>, failed?: (message: string) => void) => {
    setBusy(true);
    try {
      pushToast({ message: await work() });
      return true;
    } catch (e) {
      const message = errorMessage(e, t);
      if (failed === undefined) pushToast({ message: 'common.error.toast', params: { message }, tone: 'warn' });
      else failed(message);
      return false;
    } finally {
      setBusy(false);
    }
  };
  const saveNew = () => setDialog({ mode: 'save', name: '', error: null });
  const saveChanges = () =>
    void run(async () => {
      await cuadra.views.update(view!.id, { recipe: recipe() });
      onOpen(view!.id);
      return 'insights.views.updated';
    });
  const confirm = async () => {
    if (dialog === null) return;
    const done = await run(
      async () => {
        if (dialog.mode === 'rename') {
          await cuadra.views.update(view!.id, { name: dialog.name });
          return 'insights.views.renamed';
        }
        const r = await cuadra.views.save({ workspaceId: ws, name: dialog.name, recipe: recipe() });
        onOpen(r.value.id);
        return 'insights.views.saved';
      },
      (error) => setDialog({ ...dialog, error }),
    );
    if (done) setDialog(null);
  };
  const duplicate = () =>
    void run(async () => {
      // Tal como se ve, con los cambios sin guardar si los hay.
      const r = await cuadra.views.duplicate(view!.id);
      if (dirty) await cuadra.views.update(r.value.id, { recipe: recipe() });
      onOpen(r.value.id);
      return 'insights.views.duplicated';
    });
  const remove = async () => {
    const done = await run(async () => {
      await cuadra.views.remove(view!.id);
      onOpen(null);
      return 'insights.views.removed';
    });
    if (done) setRemoving(false);
  };
  const items: MenuItem[] =
    view === null
      ? [{ id: 'save', label: t('insights.views.saveTitle'), icon: Save, onSelect: saveNew }]
      : [
          { id: 'saveAs', label: t('insights.views.saveAs'), icon: Save, onSelect: saveNew },
          { id: 'rename', label: t('insights.views.rename'), icon: Pencil, onSelect: () => setDialog({ mode: 'rename', name: view.name, error: null }) },
          { id: 'duplicate', label: t('insights.views.duplicate'), icon: Copy, onSelect: duplicate },
          { id: 'remove', label: t('insights.views.remove'), icon: Trash2, tone: 'danger', onSelect: () => setRemoving(true) },
        ];
  const rename = dialog?.mode === 'rename';
  const dialogs = (
    <>
      <Dialog
        open={dialog !== null}
        onClose={() => setDialog(null)}
        title={t(rename ? 'insights.views.renameTitle' : 'insights.views.saveTitle')}
        confirmLabel={t(rename ? 'insights.views.rename' : 'insights.views.save')}
        confirmLoading={busy}
        onConfirm={() => void confirm()}
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <FormField label={t('insights.views.name')} {...(dialog?.error ? { error: dialog.error } : {})}>
            <Input
              value={dialog?.name ?? ''}
              maxLength={120}
              required
              onChange={(e) => {
                const name = e.currentTarget.value;
                setDialog((d) => (d === null ? d : { ...d, name, error: null }));
              }}
            />
          </FormField>
        </form>
      </Dialog>
      <Dialog
        open={removing}
        onClose={() => setRemoving(false)}
        variant="destructive"
        title={t('insights.views.removeTitle', { name: view?.name ?? '' })}
        description={t('insights.views.removeDesc')}
        confirmLabel={t('insights.views.remove')}
        confirmLoading={busy}
        onConfirm={() => void remove()}
      />
    </>
  );
  return { items, dialogs, saveNew, saveChanges, busy };
}
