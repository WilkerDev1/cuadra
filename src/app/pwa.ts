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
    onRegisteredSW: (_url, registration) => {
      if (registration !== undefined) void relieveOldServiceWorker(registration);
    },
  });
}

/**
 * Hasta la 0.1 la app se publicaba un nivel más arriba. En esos navegadores queda allí el service worker de relevo
 * (scripts/pages/root-sw.js) con una copia de la app: cuando el de aquí ya la tiene guardada, se le avisa para que la
 * suelte. A cualquier otro service worker de esa dirección el mensaje no le dice nada.
 */
async function relieveOldServiceWorker(own: ServiceWorkerRegistration): Promise<void> {
  const parent = new URL('../', own.scope).href;
  if (parent === own.scope) return; // publicada en la raíz del dominio
  const all = await navigator.serviceWorker.getRegistrations();
  const old = all.find((r) => r.scope === parent);
  if (old === undefined) return;
  await activated(own);
  old.active?.postMessage({ type: 'CUADRA_APP_READY' });
  await old.update().catch(() => undefined); // sin red: se intenta en el próximo arranque
}

function activated(registration: ServiceWorkerRegistration): Promise<void> {
  if (registration.active !== null) return Promise.resolve();
  const worker = registration.installing ?? registration.waiting;
  return new Promise((resolve) => {
    worker?.addEventListener('statechange', () => {
      if (worker.state === 'activated') resolve();
    });
  });
}
