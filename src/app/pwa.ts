import { isNative } from '../data';
import { useUiStore } from './state/uiStore';

/**
 * Registra el service worker (solo en producción) y avisa al shell cuando hay una versión nueva. En la app nativa no:
 * los archivos ya van dentro del ejecutable y una caché vieja taparía los de la versión recién instalada.
 */
export async function registerServiceWorker(): Promise<void> {
  if (!import.meta.env.PROD || isNative() || !('serviceWorker' in navigator)) return;
  const { registerSW } = await import('virtual:pwa-register');
  const update = registerSW({
    onNeedRefresh: () => useUiStore.getState().setUpdateReady(() => void update(true)),
  });
}
