import { useT } from '../../i18n';
import { EditableValue, type EditableValueProps } from '../../ui';
import { useUiStore } from '../state/uiStore';
import { errorMessage } from './errorMessage';

export interface EditableFieldProps extends Omit<EditableValueProps, 'errorText'> {
  /** Cómo se dice un valor en el aviso, si `value` es un id o un monto en texto. */
  say?: (value: string) => string;
}

/**
 * Editar un dato en el sitio, con su aviso y su «Deshacer», que vuelve a guardar lo de antes. `onSave` llama al
 * servicio; el historial lo pone el núcleo.
 */
export function EditableField({ say = (v) => v, onSave, label, value, ...rest }: EditableFieldProps) {
  const t = useT();
  const pushToast = useUiStore((s) => s.pushToast);
  const save = async (next: string) => {
    const before = value;
    await onSave(next);
    const undo = async () => {
      try {
        await onSave(before);
      } catch (error) {
        pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
      }
    };
    pushToast(next === '' ? { message: 'common.edit.cleared', params: { label }, undo: () => void undo() } : { message: 'common.edit.saved', params: { label, value: say(next) }, undo: () => void undo() });
  };
  return <EditableValue {...rest} label={label} value={value} onSave={save} errorText={(error) => errorMessage(error, t)} />;
}
