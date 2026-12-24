// get/put de bytes en IndexedDB. Sirve para dos cosas:
// 1) el modo de respaldo sin OPFS (:memory: hidratado desde aquí y volcado tras cada escritura);
// 2) las copias automáticas del archivo SQLite antes de migrar o restaurar.
// Funciona igual en el hilo principal y dentro del worker.

/** Almacén mínimo de bytes por clave. El worker lo recibe así para poder probarlo con un Map. */
export interface ByteStore {
  get(key: string): Promise<Uint8Array | undefined>;
  put(key: string, bytes: Uint8Array): Promise<void>;
  delete(key: string): Promise<void>;
  keys(): Promise<string[]>;
  /** Lo que ocupa, sin leerlo si se puede. 0 si no está. */
  size(key: string): Promise<number>;
}

export const IDB_NAME = 'cuadra-2';
export const IDB_STORE = 'bytes';
/** Clave de la base en modo memory-idb. */
export const MEMORY_DB_KEY = 'db:main';
/** Prefijo de las imágenes de SQLite que se apartan. De las de antes de migrar quedan las MAX_AUTO_SNAPSHOTS más recientes. */
export const SNAPSHOT_PREFIX = 'snapshot:';
export const MAX_AUTO_SNAPSHOTS = 3;

export function isIndexedDbAvailable(factory: IDBFactory | undefined = globalThis.indexedDB): boolean {
  return typeof factory !== 'undefined' && factory !== null;
}

export function idbRequest<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexeddb_error'));
  });
}

/** Se resuelve cuando la transacción quedó confirmada: hasta entonces no hay nada guardado. */
export function transactionDone(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error ?? new Error('indexeddb_tx_failed'));
    tx.onabort = () => reject(tx.error ?? new Error('indexeddb_tx_aborted'));
  });
}

export function openIdb(factory: IDBFactory, name: string, create: (db: IDBDatabase) => void): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = factory.open(name, 1);
    req.onupgradeneeded = () => create(req.result);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error ?? new Error('indexeddb_open_failed'));
    req.onblocked = () => reject(new Error('indexeddb_blocked'));
  });
}

export async function openIdbStore(
  options: { name?: string; factory?: IDBFactory } = {},
): Promise<ByteStore> {
  const factory = options.factory ?? globalThis.indexedDB;
  if (!isIndexedDbAvailable(factory)) throw new Error('indexeddb_unavailable');
  const db = await openIdb(factory, options.name ?? IDB_NAME, (next) => next.createObjectStore(IDB_STORE));

  const withStore = async <T>(mode: IDBTransactionMode, fn: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> => {
    const tx = db.transaction(IDB_STORE, mode);
    const done = transactionDone(tx);
    done.catch(() => undefined); // si falla la petición, el error que sale es el suyo
    const result = await idbRequest(fn(tx.objectStore(IDB_STORE)));
    await done; // en escritura, solo damos por guardado lo que la transacción confirmó
    return result;
  };

  return {
    async get(key) {
      const value = await withStore<unknown>('readonly', (s) => s.get(key));
      if (value === undefined) return undefined;
      if (value instanceof Uint8Array) return value;
      if (value instanceof ArrayBuffer) return new Uint8Array(value);
      if (value instanceof Blob) return new Uint8Array(await value.arrayBuffer());
      throw new Error(`indexeddb_unexpected_value:${key}`);
    },
    async put(key, bytes) {
      // Las apartadas van como Blob: así se sabe lo que ocupan sin leerlas.
      const value = key.startsWith(SNAPSHOT_PREFIX) ? new Blob([bytes as Uint8Array<ArrayBuffer>]) : bytes;
      try {
        await withStore('readwrite', (s) => s.put(value, key));
      } catch (err) {
        if (value === bytes || (err instanceof DOMException && err.name === 'QuotaExceededError')) throw err;
        await withStore('readwrite', (s) => s.put(bytes, key));
      }
    },
    async delete(key) {
      await withStore('readwrite', (s) => s.delete(key));
    },
    async keys() {
      const keys = await withStore('readonly', (s) => s.getAllKeys());
      return keys.map(String);
    },
    async size(key) {
      const value = await withStore<unknown>('readonly', (s) => s.get(key));
      return value instanceof Blob ? value.size : value instanceof Uint8Array || value instanceof ArrayBuffer ? value.byteLength : 0;
    },
  };
}

/** Etiqueta de las imágenes que se guardan antes de actualizar el esquema: son las únicas que se echan unas a otras. */
const MIGRATION_LABEL = /^snapshot:[^Z]*Z:before-migrate-/;

/** Aparta una imagen de SQLite con clave ordenable por fecha. Devuelve la clave usada. */
export async function saveSnapshot(store: ByteStore, label: string, bytes: Uint8Array, at: Date = new Date()): Promise<string> {
  const taken = new Set(await store.keys());
  const base = `${SNAPSHOT_PREFIX}${at.toISOString()}:${label}`;
  let key = base;
  for (let n = 2; taken.has(key); n++) key = `${base}-${n}`;
  await store.put(key, bytes);
  if (MIGRATION_LABEL.test(key)) {
    const old = [...taken, key].filter((k) => MIGRATION_LABEL.test(k)).sort();
    for (const k of old.slice(0, Math.max(0, old.length - MAX_AUTO_SNAPSHOTS))) await store.delete(k);
  }
  return key;
}

/** Store en memoria con la misma interfaz (pruebas y entornos sin IndexedDB). */
export function createMemoryByteStore(): ByteStore {
  const map = new Map<string, Uint8Array>();
  return {
    get: async (key) => map.get(key),
    put: async (key, bytes) => {
      map.set(key, bytes.slice());
    },
    delete: async (key) => {
      map.delete(key);
    },
    keys: async () => [...map.keys()],
    size: async (key) => map.get(key)?.byteLength ?? 0,
  };
}
