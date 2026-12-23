// Salir de la app a una página web, siempre porque la persona lo tocó. En la app instalada (Tauri) no se abre una web
// dentro de la ventana, que no tendría vuelta: se copia la dirección y se dice.
import { useUiStore } from '../state/uiStore';
import { hasNativeSaver } from './download';

export function openExternal(url: string): void {
  if (!hasNativeSaver()) {
    window.open(url, '_blank', 'noopener');
    return;
  }
  const { pushToast } = useUiStore.getState();
  navigator.clipboard.writeText(url).then(
    () => pushToast({ message: 'common.link.copied', params: { url } }),
    () => pushToast({ message: 'common.link.manual', params: { url } }),
  );
}
