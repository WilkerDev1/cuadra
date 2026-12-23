/// <reference lib="webworker" />
// Deja un archivo SQLite dentro del almacén OPFS de la app (mismo VFS, carpeta y nombre que usa db.worker.ts).
import sqlite3InitModule from '@sqlite.org/sqlite-wasm';
import { SAHPOOL_DIRECTORY } from '../../src/data/wasm/protocol';
import { SAHPOOL_NAME } from '../../src/data/wasm/workerHost';

self.addEventListener('message', (event: MessageEvent<Uint8Array>) => {
  void (async () => {
    try {
      const sqlite3 = await sqlite3InitModule();
      const pool = await sqlite3.installOpfsSAHPoolVfs({ name: SAHPOOL_NAME, directory: SAHPOOL_DIRECTORY, initialCapacity: 6, preserveOnInitFailure: true });
      await pool.importDb('/cuadra.sqlite3', event.data);
      pool.pauseVfs();
      self.postMessage({ ok: true });
    } catch (err) {
      self.postMessage({ ok: false, error: String(err) });
    }
  })();
});
