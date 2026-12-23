// Lo que se hace al momento y se puede deshacer: guarda, avisa y deja «Deshacer» en el aviso. Si algo falla lo dice y
// devuelve `false`; nunca rechaza.
import { useCallback } from 'react';
import { t, type TranslateParams } from '../../i18n';
import { useUiStore } from '../state/uiStore';
import { errorMessage } from './errorMessage';

export type Undo = () => Promise<unknown>;

export function useReversible(): (act: () => Promise<Undo>, toast?: { key: string; params?: TranslateParams; about?: string }) => Promise<boolean> {
  const pushToast = useUiStore((s) => s.pushToast);
  return useCallback(
    async (act, toast) => {
      const warn = (error: unknown) => {
        pushToast({ message: 'common.error.toast', params: { message: errorMessage(error, t) }, tone: 'warn' });
      };
      try {
        const undo = await act();
        if (toast !== undefined) pushToast({ message: toast.key, ...(toast.params === undefined ? {} : { params: toast.params }), ...(toast.about === undefined ? {} : { about: toast.about }), undo: () => void undo().catch(warn) });
        return true;
      } catch (error) {
        warn(error);
        return false;
      }
    },
    [pushToast],
  );
}
