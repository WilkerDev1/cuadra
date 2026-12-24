import { useEffect, useRef, useState } from 'react';
import type { Id } from '../../core';
import { useT } from '../../i18n';
import { Checkbox, Dialog, Field, FieldGroup, FieldNote, Input } from '../../ui';
import { saveBackup } from '../data/backupFile';
import { useCuadra } from '../data/CuadraProvider';
import { errorMessage } from '../data/errorMessage';
import { useAuth } from '../data/hooks';
import { useUiStore } from '../state/uiStore';

/** El nombre escrito coincide con el del espacio (ignora espacios sobrantes en los extremos de lo escrito). */
export const purgeNameMatches = (name: string, typed: string): boolean => typed.trim() === name;

/**
 * Eliminar un espacio para siempre: hay que escribir su nombre, y antes se guarda un respaldo solo de él, cifrado si hay
 * contraseña. Si esa copia no llega a guardarse, no se borra nada; y si el navegador no dice si llegó, lo confirma la
 * persona con un segundo toque.
 */
export function PurgeDialog({ ws, open, onClose, onDone }: { ws: { id: Id; name: string } | null; open: boolean; onClose: () => void; onDone?: () => void }) {
  const t = useT();
  const cuadra = useCuadra();
  const auth = useAuth();
  const [typed, setTyped] = useState('');
  const [copy, setCopy] = useState(true);
  const [attempted, setAttempted] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  /** Nombre del respaldo que se mandó a descargar y nadie sabe aún si llegó. */
  const [sent, setSent] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);

  const wsId = ws?.id;
  useEffect(() => {
    if (!open) return;
    setTyped('');
    setCopy(true);
    setAttempted(false);
    setBusy(false);
    setError(null);
    setSent(null);
  }, [open, wsId]);

  if (ws === null) return null;
  const mismatch = attempted && !purgeNameMatches(ws.name, typed);

  const confirm = async () => {
    // Enter dos veces no borra ni guarda dos veces.
    if (busy) return;
    setAttempted(true);
    if (!purgeNameMatches(ws.name, typed)) return input.current?.focus();
    setBusy(true);
    setError(null);
    try {
      if (copy && sent === null) {
        const out = await saveBackup(cuadra, { scope: 'workspace', workspaceId: ws.id }, { encrypt: auth.enabled, ask: t('workspaces.purge.backup') });
        if (out.outcome === 'cancelled') {
          setError(t('workspaces.purge.noCopy'));
          return;
        }
        if (out.outcome === 'sent') {
          setSent(out.suggestedName);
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
      description={sent === null ? t('workspaces.purge.body') : t('workspaces.purge.sent', { name: sent })}
      confirmLabel={t(sent === null ? 'workspaces.purge.confirm' : 'workspaces.purge.confirmSent')}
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
        <FieldGroup>
          <Field label={t('workspaces.purge.field')} help={ws.name} error={mismatch ? t('workspaces.purge.mismatch') : undefined}>
            <Input
              ref={input}
              value={typed}
              onChange={(e) => {
                setTyped(e.target.value);
                setAttempted(false);
                setError(null);
              }}
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              enterKeyHint="done"
            />
          </Field>
          {sent === null ? <Checkbox label={t('workspaces.purge.backup')} checked={copy} onChange={setCopy} /> : null}
        </FieldGroup>
        {error === null ? null : <FieldNote>{error}</FieldNote>}
        <button type="submit" hidden />
      </form>
    </Dialog>
  );
}
