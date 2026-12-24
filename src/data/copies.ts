// Las copias automáticas (core/ports: CopyStore) en el IndexedDB de este dispositivo: en el navegador, con o sin OPFS,
// y en el webview de Tauri. Van en su propia base, aparte del libro, y cada una es un respaldo entero como Blob: el
// navegador lo guarda en disco sin pasarlo por memoria. También se enseñan las imágenes de SQLite que se guardan antes
// de actualizar el esquema o al apartar un segundo libro (idbStore: `snapshot:`), que se convierten al abrirlas.
import { DomainError } from '../core/errors';
import type { CopyReason, CopyStore, SafetyCopy } from '../core/ports';
import { idbRequest, isIndexedDbAvailable, openIdb, openIdbStore, SNAPSHOT_PREFIX, transactionDone, type ByteStore } from './wasm/idbStore';

/** Donde está cada copia: la ficha y el archivo se escriben y se borran juntos. */
export interface CopyShelf {
  put(copy: SafetyCopy, file: Blob): Promise<void>;
  copies(): Promise<SafetyCopy[]>;
  file(id: string): Promise<Blob | undefined>;
  remove(id: string): Promise<void>;
}

export interface DeviceCopiesDeps {
  shelf?: () => Promise<CopyShelf>;
  images?: () => Promise<ByteStore>;
  /** Convierte una imagen de SQLite en un respaldo que se puede restaurar. null: aquí no se puede y no se enseñan. */
  toArchive: ((image: Uint8Array) => Promise<Blob>) | null;
}

const COPIES_DB = 'cuadra-2-copias';
const SHEETS = 'fichas';
const FILES = 'archivos';

/** Reintenta si abrir falló: una pestaña ocupada no deja las copias rotas hasta recargar. */
function once<T>(open: () => Promise<T>): () => Promise<T> {
  let opened: Promise<T> | null = null;
  return () => {
    opened ??= open().catch((err: unknown) => {
      opened = null;
      throw err;
    });
    return opened;
  };
}

const newestFirst = (a: SafetyCopy, b: SafetyCopy): number => (a.createdAt === b.createdAt ? (a.id < b.id ? 1 : -1) : a.createdAt < b.createdAt ? 1 : -1);

/** `snapshot:<fecha ISO>:<etiqueta>` */
const IMAGE_KEY = /^snapshot:(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z):(.*)$/s;

function reasonOf(label: string): CopyReason {
  if (label.startsWith('antes-de-restaurar')) return 'restore';
  return label.startsWith('otro-libro') ? 'other_book' : 'migration';
}

/** undefined: aquí no hay IndexedDB. */
export function createDeviceCopies(deps: DeviceCopiesDeps): CopyStore | undefined {
  if (deps.shelf === undefined && !isIndexedDbAvailable()) return undefined;
  const shelf = once(deps.shelf ?? openCopyShelf);
  const images = once(deps.images ?? (() => openIdbStore()));
  const isImage = (id: string): boolean => IMAGE_KEY.test(id);

  async function imageCopies(): Promise<SafetyCopy[]> {
    if (deps.toArchive === null) return [];
    const store = await images();
    const out: SafetyCopy[] = [];
    for (const id of (await store.keys()).filter((k) => k.startsWith(SNAPSHOT_PREFIX))) {
      const [, createdAt, label] = IMAGE_KEY.exec(id) ?? [];
      if (createdAt === undefined || label === undefined) continue;
      out.push({ id, createdAt, reason: reasonOf(label), bytes: await store.size(id), workspaces: null, transactions: null });
    }
    return out;
  }

  return {
    async save(copy, file) {
      await (await shelf()).put(copy, file);
    },
    async list() {
      return [...(await (await shelf()).copies()), ...(await imageCopies())].sort(newestFirst);
    },
    async open(id) {
      if (isImage(id) && deps.toArchive !== null) {
        const image = await (await images()).get(id);
        if (image !== undefined) return deps.toArchive(image);
      } else {
        const file = await (await shelf()).file(id);
        if (file !== undefined) return file;
      }
      throw new DomainError('not_found', { entity: 'copy', id });
    },
    async remove(id) {
      if (isImage(id)) await (await images()).delete(id);
      else await (await shelf()).remove(id);
    },
  };
}

async function openCopyShelf(): Promise<CopyShelf> {
  const db = await openIdb(globalThis.indexedDB, COPIES_DB, (next) => {
    next.createObjectStore(SHEETS, { keyPath: 'id' });
    next.createObjectStore(FILES);
  });
  const put = async (copy: SafetyCopy, file: Blob | ArrayBuffer): Promise<void> => {
    const tx = db.transaction([SHEETS, FILES], 'readwrite', { durability: 'strict' });
    const done = transactionDone(tx);
    try {
      tx.objectStore(FILES).put(file, copy.id);
      tx.objectStore(SHEETS).put(copy);
    } catch (err) {
      tx.abort();
      await done.catch(() => undefined);
      throw err;
    }
    await done;
  };
  return {
    async put(copy, file) {
      try {
        await put(copy, file);
      } catch (err) {
        // Hay navegadores que no guardan Blobs en IndexedDB (Safari en modo privado): los mismos bytes, sueltos.
        if (err instanceof DOMException && err.name === 'QuotaExceededError') throw err;
        await put(copy, await file.arrayBuffer());
      }
    },
    copies: () => idbRequest(db.transaction(SHEETS).objectStore(SHEETS).getAll() as IDBRequest<SafetyCopy[]>),
    async file(id) {
      const found = await idbRequest<unknown>(db.transaction(FILES).objectStore(FILES).get(id));
      return found instanceof ArrayBuffer ? new Blob([found]) : (found as Blob | undefined);
    },
    async remove(id) {
      const tx = db.transaction([SHEETS, FILES], 'readwrite', { durability: 'strict' });
      const done = transactionDone(tx);
      tx.objectStore(SHEETS).delete(id);
      tx.objectStore(FILES).delete(id);
      await done;
    },
  };
}

/** Para pruebas. */
export function createMemoryShelf(): CopyShelf {
  const kept = new Map<string, { copy: SafetyCopy; file: Blob }>();
  return {
    put: async (copy, file) => void kept.set(copy.id, { copy, file }),
    copies: async () => [...kept.values()].map((k) => k.copy),
    file: async (id) => kept.get(id)?.file,
    remove: async (id) => void kept.delete(id),
  };
}
