// Los lectores de fotos y de PDF pesan un mega comprimidos y mucha gente no los usa: no van en lo que la app instalada se
// descarga de entrada (vite.config.ts). Al abrir la pantalla que los usa se traen con calma, y el service worker los guarda
// (caché `cuadra-lectores`). En escritorio y Android viajan dentro del programa.

const asked = new Set<string>();

/** Trae un lector cuando la pantalla esté quieta, una vez por sesión. Si no se puede, se traerá al usarlo. */
export function keepForLater(name: string, bring: () => Promise<unknown>): void {
  // Sin service worker no hay dónde guardarlo: en desarrollo, y en las apps nativas, que no lo necesitan.
  if (asked.has(name) || typeof navigator === 'undefined' || !navigator.serviceWorker?.controller) return;
  // Con el ahorro de datos puesto, solo lo que se pida de verdad.
  if ((navigator as { connection?: { saveData?: boolean } }).connection?.saveData === true) return;
  asked.add(name);
  if (!navigator.onLine) {
    addEventListener('online', () => {
      asked.delete(name);
      keepForLater(name, bring);
    }, { once: true });
    return;
  }
  const go = () => void bring().catch(() => asked.delete(name));
  if (typeof requestIdleCallback === 'function') requestIdleCallback(go, { timeout: 10_000 });
  else setTimeout(go, 3_000);
}
