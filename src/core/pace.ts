// Trabajo largo sin congelar la pantalla: cada poco cede el hilo, dice por dónde va y atiende la cancelación. Cancelar
// lanza: dentro de una escritura, la transacción se deshace entera.

export interface Progress {
  /** `read`: leer las filas. `compare`: buscar lo ya anotado. `propose`: proponer. `save`: guardar. */
  phase: 'read' | 'compare' | 'propose' | 'save';
  done: number;
  total: number;
}
export interface PaceOptions {
  onProgress?: (p: Progress) => void;
  signal?: AbortSignal;
}
/** Se llama en cada fila: solo cuesta algo cuando toca ceder. */
export type Pace = (phase: Progress['phase'], done: number, total: number) => Promise<void> | void;

/** Lo que la pantalla puede esperar sin notarlo. */
const SLICE_MS = 24;

const yieldThread = (): Promise<void> =>
  new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel();
    port1.onmessage = () => {
      port1.close();
      resolve();
    };
    port2.postMessage(null);
  });

export const wasCancelled = (error: unknown): boolean => error instanceof Error && error.name === 'AbortError';

export function createPace({ onProgress, signal }: PaceOptions = {}): Pace {
  let since = performance.now();
  let last: Progress['phase'] | null = null;
  return (phase, done, total) => {
    const now = performance.now();
    if (phase === last && done < total && now - since < SLICE_MS) return;
    signal?.throwIfAborted();
    last = phase;
    onProgress?.({ phase, done, total });
    return yieldThread().then(() => {
      signal?.throwIfAborted();
      since = performance.now();
    });
  };
}
