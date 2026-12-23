import { useEffect, useState } from 'react';
import type { Id } from '../../core';
import { useT } from '../../i18n';
import { Checkbox, Dialog, Field, Input } from '../../ui';
import { useCuadra } from '../data/CuadraProvider';
import { saveTextFile } from '../data/download';
import { errorMessage } from '../data/errorMessage';
import { useUiStore } from '../state/uiStore';

/** El nombre escrito coincide con el del espacio (ignora espacios sobrantes en los extremos de lo escrito). */
export const purgeNameMatches = (name: string, typed: string): boolean => typed.trim() === name;

/**
 * Eliminar un espacio para siempre: hay que escribir su nombre, y antes se guarda un respaldo solo de él. Si esa copia no
 * llega a guardarse, no se borra nada.
 */
export function PurgeDialog({ ws, open, onClose, onDone }: { ws: { id: Id; name: string } | null; open: boolean; onClose: () => void; onDone?: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const [typed, setTyped] = useState('');
  const [copy, setCopy] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const wsId = ws?.id;
  useEffect(() => {
    if (!open) return;
    setTyped('');
    setCopy(true);
    setAttempted(false);
    setBusy(false);
    setError(null);
  }, [open, wsId]);

  if (ws === null) return null;
  const mismatch = attempted && !purgeNameMatches(ws.name, typed);

  const confirm = async () => {
    setAttempted(true);
    if (!purgeNameMatches(ws.name, typed)) return;
    setBusy(true);
    setError(null);
    try {
      if (copy) {
        const out = await cuadra.backup.export({ scope: 'workspace', workspaceId: ws.id });
        if ((await saveTextFile(out.text, out.suggestedName)) !== 'saved') {
          setError(t('workspaces.purge.noCopy'));
          return;
        }
      }
      await cuadra.workspaces.purge(ws.id, ws.name);
      const ui = useUiStore.getState();
      if (ui.lastWorkspaceId === ws.id) ui.setLastWorkspaceId(null);
      ui.pushToast({ message: 'workspaces.toast.purged', params: { name: ws.name } });
      onClose();
      onDone?.();
    } catch (e) {
      setError(errorMessage(e, t));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      open={open}
      onClose={onClose}
      variant="destructive"
      title={t('workspaces.purge.title', { name: ws.name })}
      description={t('workspaces.purge.body')}
      confirmLabel={t('workspaces.purge.confirm')}
      cancelLabel={t('workspaces.purge.cancel')}
      onConfirm={() => void confirm()}
      confirmLoading={busy}
    >
      <form
        className="ajform"
        onSubmit={(e) => {
          e.preventDefault();
          void confirm();
        }}
      >
        <Field label={t('workspaces.purge.field')} help={ws.name} error={mismatch ? t('workspaces.purge.mismatch') : (error ?? undefined)}>
          <Input
            value={typed}
            onChange={(e) => {
              setTyped(e.target.value);
              setAttempted(false);
            }}
            autoComplete="off"
            autoCapitalize="off"
            spellCheck={false}
          />
        </Field>
        <Checkbox label={t('workspaces.purge.backup')} checked={copy} onChange={setCopy} />
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
