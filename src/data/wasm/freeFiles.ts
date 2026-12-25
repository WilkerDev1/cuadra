// Al recargar deprisa, el worker de la página anterior tarda un momento en soltar los archivos de opfs-sahpool. Si el
// VFS se instala antes, sqlite-wasm lo deja en la consola como error (NoModificationAllowedError): se mira primero.
import { SAHPOOL_DIRECTORY } from './protocol';

interface PoolFile {
  kind: string;
  createSyncAccessHandle(): Promise<{ close(): void }>;
}

export interface WaitOptions {
  /** Lo más que se espera. Pasado, se instala igual y el fallo sale como siempre. */
  timeoutMs?: number;
  stepMs?: number;
}

/**
 * Vuelve cuando se pueden tomar los archivos del libro. Con ellos libres es una sola pasada; sin OPFS o sin libro
 * todavía, ni eso. Nunca falla.
 */
export async function waitForFreeFiles({ timeoutMs = 1000, stepMs = 10 }: WaitOptions = {}): Promise<void> {
  let files: PoolFile[] = [];
  try {
    const root = await navigator.storage.getDirectory();
    const pool = await (await root.getDirectoryHandle(SAHPOOL_DIRECTORY)).getDirectoryHandle('.opaque');
    for await (const file of (pool as unknown as { values(): AsyncIterable<PoolFile> }).values()) {
      if (file.kind === 'file') files.push(file);
    }
  } catch {
    return;
  }
  const deadline = Date.now() + timeoutMs;
  for (let step = stepMs; ; step = Math.min(step * 2, 100)) {
    const busy = await Promise.all(
      files.map(async (file) => {
        try {
          (await file.createSyncAccessHandle()).close();
          return null;
        } catch (err) {
          return (err as { name?: unknown }).name === 'NoModificationAllowedError' ? file : null;
        }
      }),
    );
    files = busy.filter((file) => file !== null);
    if (files.length === 0 || Date.now() + step > deadline) return;
    await new Promise((resolve) => setTimeout(resolve, step));
  }
}
