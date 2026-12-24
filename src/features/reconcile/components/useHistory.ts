// Lo hecho en una conciliación, en orden, para que `Z` vaya de lo último a lo primero. Es uno solo por conciliación: lo
// comparten la mesa y «Emparejar», que se abre aparte.
import { useMemo } from 'react';
import { errorMessage } from '../../../app/data/errorMessage';
import { usePushToast } from '../../../app/data/hooks';
import type { Undo } from '../../../app/data/useReversible';
import { useUiStore } from '../../../app/state/uiStore';
import type { Id } from '../../../core';
import { t, type TranslateParams } from '../../../i18n';

interface Entry {
  undo: Undo;
  toast: number | null;
  used: boolean;
}
const stacks = new Map<Id, Entry[]>();

export function useHistory(id: Id, onFail: () => void) {
  const pushToast = usePushToast();
  const warn = (error: unknown) => void pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
  const take = async (entry: Entry) => {
    // El aviso y `Z` apuntan a lo mismo: se deshace una vez. El aviso sirve aunque la pantalla ya no esté.
    if (entry.used) return;
    entry.used = true;
    stacks.set(id, (stacks.get(id) ?? []).filter((x) => x !== entry));
    if (entry.toast !== null) useUiStore.getState().dismissToast(entry.toast);
    try {
      await entry.undo();
    } catch (error) {
      warn(error);
      onFail();
    }
  };
  const forget = useMemo(() => () => void stacks.delete(id), [id]);
  return {
    warn,
    forget,
    remember(undo: Undo, toast?: { key: string; params?: TranslateParams }) {
      const entry: Entry = { undo, toast: null, used: false };
      stacks.set(id, [...(stacks.get(id) ?? []), entry]);
      if (toast !== undefined) entry.toast = pushToast({ message: toast.key, about: id, undo: () => void take(entry), ...(toast.params === undefined ? {} : { params: toast.params }) });
    },
    undoLast() {
      const last = stacks.get(id)?.at(-1);
      if (last !== undefined) void take(last);
    },
  };
}
