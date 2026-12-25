// Punto de entrada de la capa de datos para el shell (src/app/boot.ts). Elige adaptador, protege la
// base con el candado entre pestañas, migra y devuelve el SqlDriver con el modo de persistencia.
//
// Orden (ARCHITECTURE.md 7.3 y ADR-9):
//   1. '__TAURI_INTERNALS__' in window → driver de Tauri (src/data/tauri, Oleada 3G).
//   2. Candado 'cuadra-2-db' (navigator.locks); si otra pestaña lo tiene → onBlocked(takeOver).
//   3. Worker con opfs-sahpool. 4. Si OPFS falla → ':memory:' + IndexedDB en el mismo worker.
//   5. Copia automática en IndexedDB antes de migrar una BD existente. 6. migrate().
import type { AgentLink, SqlDriver, SqlDriverInfo } from '../core/ports';
import { DomainError } from '../core/errors';
import { DataError } from './errors';
import { migrate, type MigrateResult } from './migrate';
import type { NativeShell } from './tauri/nativeShell';
import { openIdbStore, saveSnapshot, type ByteStore } from './wasm/idbStore';
import { acquireTabLock, type TabLockHandle, type TabLockOptions } from './wasm/tabLock';
import { SAHPOOL_DIRECTORY } from './wasm/protocol';
import { openWasmDriver, spawnDbWorker, WorkerClient, type WasmDriver, type WorkerPortLike } from './wasm/wasmDriver';

export type { Row, SqlDriver, SqlDriverInfo, SqlExecutor, SqlParams, SqlValue } from '../core/ports';
export { createDeviceCopies } from './copies';
export { DataError, SqlError, type DataErrorCode } from './errors';
export { LATEST_SCHEMA_VERSION } from './migrations';
export type { NativeShell } from './tauri/nativeShell';

export interface OpenDatabaseOptions {
  /**
   * Otra pestaña tiene la base abierta. La UI muestra "Cuadra está abierta en otra pestaña · Usar aquí"
   * y llama a takeOver() con el botón. openDatabase() sigue esperando hasta obtener el candado. `denied`: la otra tiene
   * cambios que no pudo guardar y no lo cedió.
   */
  onBlocked?: (takeOver: () => void, denied: boolean) => void;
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
  /** Apareció otro libro distinto en este navegador. No es el que está abierto y quedó guardado como copia. */
  otherBook: boolean;
  /** Consta que aquí había un libro y ya no está: el que se abre es nuevo. */
  lost: boolean;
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
  opfsMarker?: StorageMarker;
  /** ¿Hubo aquí un libro con algún espacio? Por defecto, otra marca en localStorage. */
  bookMarker?: StorageMarker;
  /** ¿Hay en OPFS archivos con datos? Sirve cuando la marca se perdió. */
  opfsHasFiles?: () => Promise<boolean>;
  /** Esperas entre reintentos de OPFS cuando el libro vive ahí. */
  retryDelaysMs?: readonly number[];
  /** Para escuchar visibilitychange/pagehide; null en pruebas. */
  lifecycle?: Pick<Window, 'addEventListener' | 'removeEventListener'> | null;
}

export interface StorageMarker {
  get(): boolean;
  set(): void;
}

/** Al recargar deprisa, el worker de la página anterior tarda un momento en soltar los archivos de OPFS. */
const OPFS_RETRY_DELAYS_MS = [150, 400, 1000, 2000] as const;

const localMarker = (key: string): StorageMarker => ({
  get() {
    try {
      return globalThis.localStorage?.getItem(key) === '1';
    } catch {
      return false;
    }
  },
  set() {
    try {
      globalThis.localStorage?.setItem(key, '1');
    } catch {
      // sin localStorage no hay marca: se comporta como la primera vez
    }
  },
});

/** opfs-sahpool guarda sus archivos en `<carpeta>/.opaque`, cada uno con 4096 bytes de cabecera antes de los datos. */
async function opfsHasFiles(): Promise<boolean> {
  try {
    const root = await navigator.storage.getDirectory();
    const pool = await (await root.getDirectoryHandle(SAHPOOL_DIRECTORY)).getDirectoryHandle('.opaque');
    for await (const file of (pool as unknown as { values(): AsyncIterable<FileSystemFileHandle> }).values()) {
      if ((await file.getFile()).size > 4096) return true;
    }
  } catch {
    // sin OPFS, o sin la carpeta: aquí no hay libro
  }
  return false;
}

/** ¿Ya hay algún espacio? Es lo que distingue un libro de una base recién creada. */
async function hasSpaces(driver: SqlDriver): Promise<boolean> {
  return (await driver.get('SELECT 1 AS n FROM workspaces LIMIT 1')) !== undefined;
}

/** Anota que aquí hay un libro, o dice si lo había y ya no está. */
async function checkLost(driver: SqlDriver, schema: MigrateResult, marker: StorageMarker): Promise<boolean> {
  if (await hasSpaces(driver)) marker.set();
  return schema.from === 0 && marker.get() && !(await hasSpaces(driver));
}

type TauriModule = {
  openTauriDriver: () => Promise<SqlDriver>;
  saveFileDialog: (suggestedName: string, data: Blob) => Promise<string | null>;
};

/** Guarda un archivo con el diálogo nativo: ruta elegida, o null si se canceló. */
export type NativeFileSaver = (suggestedName: string, data: Blob) => Promise<string | null>;

/**
 * En Tauri, el diálogo nativo de «Guardar como» (comandos `save_*`): el webview no descarga enlaces `blob:`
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

/** El puente con otras IA: solo en escritorio. En Android ningún programa de fuera puede llegar a él. */
export async function openAgentLink(): Promise<AgentLink | null> {
  const shell = await openNativeShell();
  return shell?.platform === 'desktop' ? (await import('./tauri/agentLink')).createAgentLink() : null;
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
  const bookMarker = deps.bookMarker ?? localMarker('cuadra-2.libro');

  if ((deps.isTauri ?? detectTauri)()) {
    const driver = await loadTauriDriver();
    const schema = await migrateOrClose(driver, openStore);
    const storage: StorageStatus = {
      kind: driver.info.kind,
      persistent: driver.info.persistent,
      persistGranted: null,
      fallbackReason: null,
      restored: false,
      otherBook: false,
      lost: await checkLost(driver, schema, bookMarker),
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
      try {
        if (driver) await driver.release();
      } catch (err) {
        if (err instanceof DataError && err.code === 'not_saved') return false;
      }
      released = true;
      options.onReleaseRequested?.();
      return true;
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
    const marker = deps.opfsMarker ?? localMarker('cuadra-2.opfs');
    const opfsHasBook = marker.get() || (await (deps.opfsHasFiles ?? opfsHasFiles)());
    const expectBook = bookMarker.get();
    const delays = opfsHasBook ? [...(deps.retryDelaysMs ?? OPFS_RETRY_DELAYS_MS)] : [];
    let client = connect();

    let fallbackReason: string | null = null;
    for (;;) {
      try {
        driver = await openWasmDriver(client, { mode: 'opfs', expectBook });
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
        driver = await openWasmDriver(client, { mode: 'memory-idb', expectBook });
      } catch (fallbackErr) {
        client.terminate();
        if (fallbackErr instanceof DomainError || (fallbackErr instanceof DataError && fallbackErr.code === 'storage_unavailable')) throw fallbackErr;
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
    // La del worker: `withExtras` pone encima otra con el mismo nombre.
    const flush = opened.flush.bind(opened);
    const flushNow = (): void => {
      void flush().catch(() => undefined);
    };
    const onHide = (): void => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'hidden') return;
      flushNow();
      void hasSpaces(opened).then((yes) => (yes ? bookMarker.set() : undefined), () => undefined);
    };
    lifecycle?.addEventListener('visibilitychange', onHide);
    if (opened.mode === 'memory-idb') lifecycle?.addEventListener('pagehide', flushNow);

    const storage: StorageStatus = {
      kind: opened.info.kind,
      persistent: opened.info.persistent,
      persistGranted,
      fallbackReason,
      restored: opened.restored,
      otherBook: opened.otherBook,
      lost: await checkLost(opened, schema, bookMarker),
      tabLock: lock.supported,
    };
    return withExtras(
      opened,
      storage,
      schema,
      flush,
      () => {
        lifecycle?.removeEventListener('visibilitychange', onHide);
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

/**
 * Una base aparte en memoria, ya migrada, donde armar un libro (wasm/scratch.ts). El SQL corre en el hilo que la
 * llama: es para un worker propio. Se carga al pedirla, así la app no lleva un segundo SQLite en su bloque.
 */
export async function openScratchDatabase(
  loadSqlite?: Parameters<typeof import('./wasm/scratch').openScratch>[0],
): Promise<{ driver: SqlDriver; schemaVersion: number }> {
  return (await import('./wasm/scratch')).openScratch(loadSqlite);
}

/**
 * Abre una imagen de SQLite suelta en su propio worker, en memoria y puesta al día: es como se lee una copia guardada
 * por una versión anterior. No toca el libro abierto ni guarda nada.
 */
export async function openImage(image: Uint8Array, spawnWorker: () => WorkerPortLike = spawnDbWorker): Promise<{ driver: SqlDriver; schemaVersion: number }> {
  const client = new WorkerClient(spawnWorker());
  let driver: SqlDriver;
  try {
    driver = await openWasmDriver(client, { mode: 'image', image });
  } catch (err) {
    client.terminate();
    throw err;
  }
  try {
    return { driver, schemaVersion: (await migrate(driver)).to };
  } catch (err) {
    await driver.close().catch(() => undefined);
    throw err;
  }
}
