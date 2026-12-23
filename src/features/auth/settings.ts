// Lo que Seguridad enseña y deja cambiar desde la lista de Ajustes y su buscador.
import { useAuth } from '../../app/data/auth';
import { useUiStore } from '../../app/state/uiStore';
import { useT } from '../../i18n';

export function useSecurityValue() {
  const t = useT();
  const { status } = useAuth();
  return status === null ? undefined : t(status.enabled ? 'auth.value.on' : 'auth.value.off');
}

export const useHideAmounts = () => [useUiStore((s) => s.prefs.hideAmounts), (on: boolean) => useUiStore.getState().setPref('hideAmounts', on)] as const;
