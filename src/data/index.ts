// Punto de entrada de la capa de datos para el shell (src/app/boot.ts). Elige adaptador, protege la
// base con el candado entre pestañas, migra y devuelve el SqlDriver con el modo de persistencia.
//
// Orden (ARCHITECTURE.md 7.3 y ADR-9):
//   1. '__TAURI_INTERNALS__' in window → driver de Tauri (src/data/tauri, Oleada 3G).
//   2. Candado 'cuadra-db' (navigator.locks); si otra pestaña lo tiene → onBlocked(takeOver).
//   3. Worker con opfs-sahpool. 4. Si OPFS falla → ':memory:' + IndexedDB en el mismo worker.
//   5. Copia automática en IndexedDB antes de migrar una BD existente. 6. migrate().
import type { SqlDriver, SqlDriverInfo } from '../core/ports';
import { DomainError } from '../core/errors';
import { DataError } from './errors';
import { migrate, type MigrateResult } from './migrate';
import type { NativeShell } from './tauri/nativeShell';
import { isIndexedDbAvailable, openIdbStore, saveSnapshot, type ByteStore } from './wasm/idbStore';
import { acquireTabLock, type TabLockHandle, type TabLockOptions } from './wasm/tabLock';
import { openWasmDriver, spawnDbWorker, WorkerClient, type WasmDriver, type WorkerPortLike } from './wasm/wasmDriver';

export type { Row, SqlDriver, SqlDriverInfo, SqlExecutor, SqlParams, SqlValue } from '../core/ports';
export { DataError, SqlError, type DataErrorCode } from './errors';
export { LATEST_SCHEMA_VERSION } from './migrations';
export type { NativeShell } from './tauri/nativeShell';

/** Lo que recibe el destino de la copia previa a restaurar (forma de AutoCopy del núcleo). */
export interface RestoreCopy {
  name: string;
  createdAt: string;
  bytes: Uint8Array;
}

/**
 * Destino de la copia automática previa a restaurar un respaldo (CuadraDeps.backupAutoCopy): guarda el
 * archivo SQLite completo en IndexedDB junto a las copias previas a migrar (se conservan las más recientes).
 * Sin IndexedDB devuelve undefined y el núcleo guarda la copia dentro de la propia base.
 */
export function createRestoreCopySink(deps: { store?: ByteStore } = {}): ((copy: RestoreCopy) => Promise<void>) | undefined {
  if (deps.store === undefined && !isIndexedDbAvailable()) return undefined;
  let store: Promise<ByteStore> | null = null;
  return async (copy) => {
    store ??= deps.store === undefined ? openIdbStore() : Promise.resolve(deps.store);
    const at = new Date(copy.createdAt);
    let ready: ByteStore;
    try {
      ready = await store;
    } catch (err) {
      store = null; // un fallo al abrir no deja la restauración rota hasta recargar
      throw err;
    }
    await saveSnapshot(ready, `antes-de-restaurar:${copy.name}`, copy.bytes, Number.isNaN(at.getTime()) ? new Date() : at);
  };
}

export interface OpenDatabaseOptions {
  /**
   * Otra pestaña tiene la base abierta. La UI muestra "Cuadra está abierta en otra pestaña · Usar aquí"
   * y llama a takeOver() con el botón. openDatabase() sigue esperando hasta obtener el candado.
   */
  onBlocked?: (takeOver: () => void) => void;
  /**
   * Otra pestaña pidió "Usar aquí". Cuando se llama, esta pestaña YA cerró su base: todas las llamadas
   * fallan con DataError('database_released'). La UI muestra la pantalla de bloqueo.
   */
  onReleaseRequested?: () => void;
  /** Falló un volcado a IndexedDB (modo memory-idb). */
  onPersistError?: (message: string) => void;
}

export interface StorageStatus {
  kind: SqlDriverInfo['kind'];
  /** Igual que info.persistent: OPFS/archivo nativo true; :memory:+IDB true con riesgo; :memory: puro false. */
  persistent: boolean;
  /** Resultado de navigator.storage.persist(): true/false, o null si no existe o no aplica. */
  persistGranted: boolean | null;
  /** Por qué no se usó OPFS (mensaje del error), o null si se usó. */
  fallbackReason: string | null;
  /** memory-idb: se recuperaron datos guardados en IndexedDB. */
  restored: boolean;
  /** false si el navegador no tiene Web Locks (sin protección entre pestañas). */
  tabLock: boolean;
}

export interface OpenedDatabase extends SqlDriver {
  readonly storage: StorageStatus;
  readonly schema: MigrateResult;
  /** Vuelca ya lo pendiente (memory-idb). En OPFS y Tauri no hace nada. */
  flush(): Promise<void>;
}

/** Inyectables para pruebas; en la app se usan los del navegador. */
export interface OpenDatabaseDeps {
  isTauri?: () => boolean;
  spawnWorker?: () => WorkerPortLike;
  openByteStore?: () => Promise<ByteStore>;
  locks?: LockManager | null;
  createChannel?: TabLockOptions['createChannel'];
  storage?: Pick<StorageManager, 'persist'> | null;
  /** ¿Este navegador ya guardó el libro en OPFS alguna vez? Por defecto, una marca en localStorage. */
  opfsMarker?: OpfsMarker;
  /** Esperas entre reintentos de OPFS cuando el libro vive ahí. */
  retryDelaysMs?: readonly number[];
  /** Para escuchar visibilitychange/pagehide; null en pruebas. */
  lifecycle?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
}

export interface OpfsMarker {
  get(): boolean;
  set(): void;
}

const OPFS_MARKER_KEY = 'cuadra.opfs';
/** Al recargar deprisa, el worker de la página anterior tarda un momento en soltar los archivos de OPFS. */
const OPFS_RETRY_DELAYS_MS = [150, 400, 1000, 2000] as const;

const localMarker: OpfsMarker = {
  get() {
    try {
      return globalThis.localStorage?.getItem(OPFS_MARKER_KEY) === '1';
    } catch {
      return false;
    }
  },
  set() {
    try {
      globalThis.localStorage?.setItem(OPFS_MARKER_KEY, '1');
    } catch {
      // sin localStorage no hay marca: se comporta como la primera vez
    }
  },
};

type TauriModule = {
  openTauriDriver: () => Promise<SqlDriver>;
  saveFileDialog: (suggestedName: string, data: string | Uint8Array) => Promise<string | null>;
};

/** Guarda un archivo con el diálogo nativo: ruta elegida, o null si se canceló. */
export type NativeFileSaver = (suggestedName: string, data: Uint8Array) => Promise<string | null>;

/**
 * En Tauri, el diálogo nativo de «Guardar como» (comando `save_file`): el webview no descarga enlaces `blob:`
 * de forma fiable. En el navegador, null (se usa la descarga normal).
 */
export async function nativeFileSaver(): Promise<NativeFileSaver | null> {
  const load = tauriLoaders['./tauri/tauriDriver.ts'];
  if (!detectTauri() || !load) return null;
  const mod = await load();
  return (name, data) => mod.saveFileDialog(name, data);
}

/** Lo que la cáscara nativa ofrece a la interfaz (botón Atrás, tema, texto compartido); null en el navegador. */
export async function openNativeShell(): Promise<NativeShell | null> {
  return isNative() ? (await import('./tauri/nativeShell')).createNativeShell() : null;
}

/** ¿Corre dentro de Tauri (escritorio o Android)? */
export function isNative(): boolean {
  return detectTauri();
}

// Si src/data/tauri/tauriDriver.ts no existe, el glob queda vacío y el build no se rompe.
// Cuando 3G lo cree con `export async function openTauriDriver(): Promise<SqlDriver>`, entra solo.
const tauriLoaders = import.meta.glob<TauriModule>('./tauri/tauriDriver.ts');

function detectTauri(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
}

async function loadTauriDriver(): Promise<SqlDriver> {
  const load = tauriLoaders['./tauri/tauriDriver.ts'];
  if (!load) {
    throw new DataError('tauri_driver_pending', 'Escritorio detectado, pero el driver de Tauri está pendiente');
  }
  const mod = await load();
  return mod.openTauriDriver();
}

async function requestPersistence(storage: Pick<StorageManager, 'persist'> | null | undefined): Promise<boolean | null> {
  const manager = storage === undefined ? (typeof navigator !== 'undefined' ? navigator.storage : undefined) : storage;
  if (!manager || typeof manager.persist !== 'function') return null;
  try {
    return await manager.persist();
  } catch {
    return null;
  }
}

async function snapshotBefore(
  driver: SqlDriver,
  openStore: () => Promise<ByteStore>,
  label: string,
): Promise<void> {
  try {
    const store = await openStore();
    await saveSnapshot(store, label, await driver.exportBytes());
  } catch {
    // Sin IndexedDB no hay copia automática; migrar sigue siendo transaccional.
  }
}

function withExtras(
  driver: SqlDriver,
  storage: StorageStatus,
  schema: MigrateResult,
  flush: () => Promise<void>,
  onClose: () => void,
): OpenedDatabase {
  const close = driver.close.bind(driver);
  return Object.assign(driver, {
    storage,
    schema,
    flush,
    async close() {
      try {
        await close();
      } finally {
        onClose();
      }
    },
  });
}

export async function openDatabase(options: OpenDatabaseOptions = {}, deps: OpenDatabaseDeps = {}): Promise<OpenedDatabase> {
  const openStore = deps.openByteStore ?? (() => openIdbStore());

  if ((deps.isTauri ?? detectTauri)()) {
    const driver = await loadTauriDriver();
    const schema = await migrateOrClose(driver, openStore);
    const storage: StorageStatus = {
      kind: driver.info.kind,
      persistent: driver.info.persistent,
      persistGranted: null,
      fallbackReason: null,
      restored: false,
      tabLock: false,
    };
    return withExtras(driver, storage, schema, async () => undefined, () => undefined);
  }

  let driver: WasmDriver | null = null;
  let released = false;
  const lock: TabLockHandle = await acquireTabLock({
    ...(deps.locks !== undefined ? { locks: deps.locks } : {}),
    ...(deps.createChannel !== undefined ? { createChannel: deps.createChannel } : {}),
    ...(options.onBlocked ? { onBlocked: options.onBlocked } : {}),
    onReleaseRequested: async () => {
      released = true;
      if (driver) await driver.release();
      options.onReleaseRequested?.();
    },
  });

  try {
    // En paralelo con la apertura: no hace falta esperarla para leer el libro.
    const persistRequest = requestPersistence(deps.storage);
    const connect = (): WorkerClient => {
      const next = new WorkerClient((deps.spawnWorker ?? spawnDbWorker)());
      next.onEvent((event) => {
        if (event.event === 'persist_error') options.onPersistError?.(event.message);
      });
      return next;
    };
    const marker = deps.opfsMarker ?? localMarker;
    const opfsHasBook = marker.get();
    const delays = opfsHasBook ? [...(deps.retryDelaysMs ?? OPFS_RETRY_DELAYS_MS)] : [];
    let client = connect();

    let fallbackReason: string | null = null;
    for (;;) {
      try {
        driver = await openWasmDriver(client, { mode: 'opfs' });
        marker.set();
        break;
      } catch (err) {
        if (err instanceof DomainError) {
          client.terminate();
          throw err; // sqlite_too_old: no tiene sentido reintentar
        }
        fallbackReason = err instanceof Error ? err.message : String(err);
      }
      const delay = delays.shift();
      if (delay === undefined) break;
      // sqlite-wasm recuerda el fallo de instalación: hace falta un worker nuevo.
      client.terminate();
      await new Promise((resolve) => setTimeout(resolve, delay));
      if (released) throw new DataError('database_released');
      client = connect();
    }
    if (driver !== null) fallbackReason = null;
    else if (opfsHasBook) {
      // El libro está en OPFS y no se deja abrir. Caer a otro almacenamiento enseñaría un libro vacío (o uno viejo) y
      // lo que se anotara ahí quedaría en un segundo libro (ADR-9): mejor decirlo y no tocar nada.
      client.terminate();
      throw new DataError('storage_unavailable', 'No se pudo abrir el libro guardado en este navegador', { opfs: fallbackReason });
    } else {
      try {
        driver = await openWasmDriver(client, { mode: 'memory-idb' });
      } catch (fallbackErr) {
        client.terminate();
        if (fallbackErr instanceof DomainError) throw fallbackErr;
        throw new DataError('storage_unavailable', 'No se pudo abrir la base de datos', {
          opfs: fallbackReason,
          memory: fallbackErr instanceof Error ? fallbackErr.message : String(fallbackErr),
        });
      }
    }
    const opened = driver;
    if (released) {
      // Otra pestaña pidió la base mientras abríamos.
      await opened.release();
      throw new DataError('database_released');
    }

    const schema = await migrateOrClose(opened, openStore);
    const persistGranted = await persistRequest;

    const lifecycle =
      deps.lifecycle === undefined ? (typeof window !== 'undefined' ? window : null) : deps.lifecycle;
    const flushOnHide = (): void => {
      if (typeof document === 'undefined' || document.visibilityState === 'hidden') void opened.flush().catch(() => undefined);
    };
    const flushNow = (): void => {
      void opened.flush().catch(() => undefined);
    };
    if (opened.mode === 'memory-idb' && lifecycle) {
      lifecycle.addEventListener('visibilitychange', flushOnHide);
      lifecycle.addEventListener('pagehide', flushNow);
    }

    const storage: StorageStatus = {
      kind: opened.info.kind,
      persistent: opened.info.persistent,
      persistGranted,
      fallbackReason,
      restored: opened.restored,
      tabLock: lock.supported,
    };
    return withExtras(
      opened,
      storage,
      schema,
      () => opened.flush(),
      () => {
        lifecycle?.removeEventListener('visibilitychange', flushOnHide);
        lifecycle?.removeEventListener('pagehide', flushNow);
        lock.release();
      },
    );
  } catch (err) {
    lock.release();
    throw err;
  }
}

async function migrateOrClose(driver: SqlDriver, openStore: () => Promise<ByteStore>): Promise<MigrateResult> {
  try {
    return await migrate(driver, {
      beforeMigrate: ({ from, to }) => snapshotBefore(driver, openStore, `before-migrate-v${from}-to-v${to}`),
    });
  } catch (err) {
    await driver.close().catch(() => undefined);
    throw err;
  }
}
