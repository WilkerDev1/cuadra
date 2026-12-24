// Un OPFS de mentira para el SQLite de Node, que no tiene ninguno.
import type { Sqlite3Static } from '@sqlite.org/sqlite-wasm';

/**
 * El SQLite de Node con un OPFS de mentira: los archivos viven en `files` y sobreviven al «worker». `fail` hace fallar
 * la instalación, como cuando el worker de la página anterior aún no soltó los archivos.
 */
export function withOpfs(loadSqlite: () => Promise<Sqlite3Static>, files: Map<string, Uint8Array>, fail: () => boolean = () => false): () => Promise<Sqlite3Static> {
  return async () => {
    const real = await loadSqlite();
    class PoolDb extends real.oo1.DB {
      constructor(private readonly file: string) {
        super(':memory:', 'c');
        const bytes = files.get(file);
        if (bytes === undefined) {
          files.set(file, new Uint8Array());
        } else if (bytes.byteLength > 0) {
          const p = real.wasm.allocFromTypedArray(bytes);
          const flags = real.capi.SQLITE_DESERIALIZE_FREEONCLOSE | real.capi.SQLITE_DESERIALIZE_RESIZEABLE;
          this.checkRc(real.capi.sqlite3_deserialize(this.pointer!, 'main', p, bytes.byteLength, bytes.byteLength, flags));
        }
      }
      override close(): void {
        if (this.pointer !== undefined) files.set(this.file, real.capi.sqlite3_js_db_export(this.pointer));
        super.close();
      }
    }
    const pool = {
      isPaused: () => false,
      pauseVfs: () => undefined,
      getFileNames: () => [...files.keys()],
      importDb: async (name: string, bytes: Uint8Array) => {
        files.set(name, bytes.slice());
        return bytes.byteLength;
      },
      unlink: (name: string) => files.delete(name),
      OpfsSAHPoolDb: PoolDb,
    };
    return Object.assign(Object.create(real) as Sqlite3Static, {
      installOpfsSAHPoolVfs: async () => {
        if (fail()) throw new Error('NoModificationAllowedError: Access Handles cannot be created');
        return pool as never;
      },
    });
  };
}
