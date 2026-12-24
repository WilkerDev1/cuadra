// Lógica del worker de SQLite, separada de `self` para poder probarla en Node con el build de
// @sqlite.org/sqlite-wasm para Node y un ByteStore en memoria. db.worker.ts solo la cablea.
//
// Modos:
// - 'opfs': VFS opfs-sahpool (sin COOP/COEP; una sola conexión). journal_mode=TRUNCATE.
// - 'memory-idb': ':memory:' hidratado desde el ByteStore (IndexedDB) y volcado con espera de
//   500 ms tras cada escritura confirmada, y al recibir 'flush' (visibilitychange/pagehide).
//   Si no hay ByteStore (IndexedDB bloqueado), ':memory:' puro con persistent=false.
import type { Database, PreparedStatement, SAHPoolUtil, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { DomainError } from '../../core/errors';
import { assertSqliteVersion, DataError, SqlError } from '../errors';
import { createWasmRunner, type WasmRunner } from './fastStmt';
import { saveSnapshot, type ByteStore } from './idbStore';
import {
  SAHPOOL_DIRECTORY,
  type OpenResult,
  type SerializedError,
  type WorkerMessage,
  type WorkerRequest,
  type WorkerRequestBody,
} from './protocol';

export interface WorkerHostOptions {
  loadSqlite: () => Promise<Sqlite3Static>;
  /** null: sin IndexedDB. Una promesa: se abre perezosamente solo si hace falta (modo memory-idb). */
  openByteStore: () => Promise<ByteStore | null>;
  post: (message: WorkerMessage, transfer?: Transferable[]) => void;
  persistDelayMs?: number;
  /** Clave de la base en el ByteStore. */
  memoryKey?: string;
  /** Solo pruebas. */
  minSqliteVersion?: string;
  /**
   * Prepara cada sentencia una sola vez. Es para la base aparte donde se arma un libro (scratch.ts), que repite las
   * mismas miles de veces: preparar era la mitad de su trabajo. La del libro abierto va sin ello.
   */
  cacheStatements?: boolean;
}

export const SAHPOOL_NAME = 'cuadra-sahpool';

type Mode = 'opfs' | 'memory-idb' | 'memory';

export interface WorkerHost {
  handle(request: WorkerRequest): Promise<void>;
}

export function serializeError(err: unknown): SerializedError {
  if (err instanceof DomainError) {
    return { name: 'DomainError', message: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) };
  }
  if (err instanceof DataError) {
    return { name: 'DataError', message: err.message, code: err.code, ...(err.details ? { details: err.details } : {}) };
  }
  if (err instanceof SqlError) return { name: 'SqlError', message: err.message, resultCode: err.resultCode };
  if (err instanceof Error) {
    const resultCode = (err as { resultCode?: unknown }).resultCode;
    if (typeof resultCode === 'number') return { name: 'SqlError', message: err.message, resultCode };
    return { name: err.name, message: err.message };
  }
  return { name: 'Error', message: String(err) };
}

/** Una sola sentencia de control de transacción: no cambia datos por sí misma (lo escrito dentro ya contó). */
const TX_CONTROL =
  /^\s*(?:BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\s+TRANSACTION)?|COMMIT(?:\s+TRANSACTION)?|END(?:\s+TRANSACTION)?|ROLLBACK(?:\s+TRANSACTION)?)\s*;?\s*$/i;

export function createWorkerHost(options: WorkerHostOptions): WorkerHost {
  const persistDelayMs = options.persistDelayMs ?? 500;
  const memoryKey = options.memoryKey ?? 'db:main';
  let sqlite3: Sqlite3Static | null = null;
  let runner: WasmRunner | null = null;
  let pool: SAHPoolUtil | null = null;
  let db: Database | null = null;
  let mode: Mode | null = null;
  let opfsFilename = '/cuadra.sqlite3';
  let store: ByteStore | null = null;

  // Persistencia del modo memory-idb. writeCounter sube solo con lo que puede cambiar la base: una lectura
  // dentro de una transacción (readTx: BEGIN IMMEDIATE + SELECT + COMMIT) no debe programar un volcado entero.
  let writeCounter = 0;
  let persistedCounter = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let persisting: Promise<void> | null = null;
  /** Volcados seguidos que fallaron: cada vez se espera más antes del siguiente. */
  let failures = 0;

  const requireDb = (): Database => {
    if (!db) throw new DataError('database_closed');
    return db;
  };

  const autocommit = (): boolean => sqlite3!.capi.sqlite3_get_autocommit(requireDb().pointer!) !== 0;

  async function persistNow(): Promise<void> {
    if (mode !== 'memory-idb' || !store || !db) return;
    while (persisting) await persisting;
    if (writeCounter === persistedCounter || !autocommit()) return;
    const target = writeCounter;
    const bytes = sqlite3!.capi.sqlite3_js_db_export(db.pointer!);
    persisting = store
      .put(memoryKey, bytes)
      .then(() => {
        persistedCounter = target;
        failures = 0;
        options.post({ event: 'persisted', bytes: bytes.byteLength });
      })
      .catch((err: unknown) => {
        failures++;
        options.post({ event: 'persist_error', message: err instanceof Error ? err.message : String(err) });
        schedulePersist();
      })
      .finally(() => {
        persisting = null;
      });
    await persisting;
  }

  function schedulePersist(): void {
    if (mode !== 'memory-idb' || writeCounter === persistedCounter || !autocommit()) return;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      void persistNow();
    }, Math.max(persistDelayMs, Math.min(30_000, failures === 0 ? 0 : 500 * 2 ** failures)));
  }

  function cancelTimer(): void {
    if (timer) clearTimeout(timer);
    timer = null;
  }

  /** Guarda lo pendiente. `not_saved` si no pudo: sigue en memoria y se reintenta. */
  async function flush(): Promise<void> {
    cancelTimer();
    await persistNow();
    if (mode === 'memory-idb' && writeCounter !== persistedCounter && autocommit()) {
      schedulePersist();
      throw new DataError('not_saved');
    }
  }

  const cached = new Map<string, PreparedStatement>();

  function forgetStatements(): void {
    for (const stmt of cached.values()) stmt.finalize();
    cached.clear();
  }

  function withStatement<T>(sql: string, fn: (stmt: PreparedStatement, r: WasmRunner) => T): T {
    const r = runner!;
    if (options.cacheStatements !== true) {
      const stmt = requireDb().prepare(sql);
      try {
        return fn(stmt, r);
      } finally {
        stmt.finalize();
      }
    }
    let stmt = cached.get(sql);
    if (stmt === undefined) cached.set(sql, (stmt = requireDb().prepare(sql)));
    let done = false;
    try {
      const result = fn(stmt, r);
      r.reset(stmt);
      done = true;
      return result;
    } finally {
      // Tras un error, reiniciarla lo volvería a lanzar: se tira y la próxima vez se prepara de nuevo.
      if (!done) {
        cached.delete(sql);
        stmt.finalize();
      }
    }
  }

  function openImageDb(bytes: Uint8Array | undefined): Database {
    const image = new sqlite3!.oo1.DB(':memory:', 'c');
    if (bytes === undefined || bytes.byteLength === 0) return image;
    try {
      const p = sqlite3!.wasm.allocFromTypedArray(bytes);
      const flags = sqlite3!.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3!.capi.SQLITE_DESERIALIZE_RESIZEABLE;
      image.checkRc(sqlite3!.capi.sqlite3_deserialize(image.pointer!, 'main', p, bytes.byteLength, bytes.byteLength, flags));
      return image;
    } catch (err) {
      image.close();
      throw err;
    }
  }

  interface StoredBook {
    store: ByteStore;
    bytes: Uint8Array;
  }

  /**
   * El libro que haya en IndexedDB, o null. Si no se deja leer, error: seguir sin mirarlo enseñaría un libro en blanco
   * con el de verdad al lado. Si ni se puede preguntar, solo es un error cuando consta que había un libro.
   */
  async function storedBook(expected: boolean): Promise<StoredBook | null> {
    let from: ByteStore | null;
    try {
      from = await options.openByteStore();
    } catch (err) {
      if (expected) throw new DataError('storage_unavailable', err instanceof Error ? err.message : String(err));
      return null;
    }
    if (from === null) {
      if (expected) throw new DataError('storage_unavailable', 'IndexedDB no responde');
      return null;
    }
    let bytes: Uint8Array | undefined;
    try {
      bytes = await from.get(memoryKey);
    } catch (err) {
      throw new DataError('storage_unavailable', err instanceof Error ? err.message : String(err), { stored: true });
    }
    return bytes === undefined || bytes.byteLength === 0 ? null : { store: from, bytes };
  }

  /** Lo que un libro dice de sí mismo sin saber su versión: estas dos tablas están desde la primera. */
  function historyOf(book: Database): { empty: boolean; actions: number; last: string | null; has: (id: string | null) => boolean } {
    try {
      const actions = Number(book.selectValue('SELECT COUNT(*) FROM audit_log'));
      const last = book.selectValue('SELECT MAX(id) FROM audit_log') as string | null;
      const empty = actions === 0 && Number(book.selectValue('SELECT COUNT(*) FROM workspaces')) === 0;
      return { empty, actions, last, has: (id) => id !== null && book.selectValue('SELECT 1 FROM audit_log WHERE id = ?', [id]) !== undefined };
    } catch {
      return { empty: book.selectValue('SELECT COUNT(*) FROM sqlite_schema') === 0, actions: 0, last: null, has: () => false };
    }
  }

  const SAME_BOOK = 'antes-de-pasar-a-opfs';
  const OTHER_BOOK = 'otro-libro';

  /** Quita de IndexedDB un libro que no es el que se abre. Antes queda guardado: nunca se abre como un segundo libro. */
  async function setAside(book: StoredBook, label: string): Promise<boolean> {
    try {
      await saveSnapshot(book.store, label, book.bytes);
      await book.store.delete(memoryKey);
      return true;
    } catch {
      return false; // se queda donde estaba
    }
  }

  async function importBook(target: SAHPoolUtil, filename: string, bytes: Uint8Array): Promise<void> {
    await target.importDb(filename, bytes);
    db = new target.OpfsSAHPoolDb(filename);
    try {
      db.selectValue('PRAGMA schema_version');
    } catch (err) {
      // La copia no se lee: fuera de OPFS, para no tomarla por el libro la próxima vez. El original no se tocó.
      db.close();
      db = null;
      target.unlink(filename);
      throw err;
    }
  }

  /**
   * Abre el libro de OPFS mirando antes si en IndexedDB hay otro (el navegador no daba OPFS y ahora sí, o al revés). Si
   * solo hay ese, se pasa. Si están los dos: el vacío no cuenta, el que contiene al otro gana y, si son distintos, el de
   * más historia. El que no se abre queda siempre guardado.
   */
  async function openOpfs(target: SAHPoolUtil, filename: string, expected: boolean): Promise<{ restored: boolean; otherBook: boolean }> {
    const exists = target.getFileNames().includes(filename);
    const stored = await storedBook(expected && !exists);
    if (!exists && stored !== null) {
      await importBook(target, filename, stored.bytes);
      await setAside(stored, SAME_BOOK);
      return { restored: true, otherBook: false };
    }
    const current = new target.OpfsSAHPoolDb(filename);
    db = current;
    if (stored === null) return { restored: false, otherBook: false };

    const here = historyOf(current);
    let there: ReturnType<typeof historyOf>;
    let verdict: 'here' | 'there';
    let same: boolean;
    let other: Database | null = null;
    try {
      other = openImageDb(stored.bytes);
      there = historyOf(other);
      const older = there.empty || here.has(there.last);
      const newer = !older && (here.empty || there.has(here.last));
      same = older || newer;
      verdict = older ? 'here' : newer || there.actions > here.actions ? 'there' : 'here';
    } catch {
      await setAside(stored, OTHER_BOOK); // no se lee: se guarda tal cual, por si alguien puede
      return { restored: false, otherBook: true };
    } finally {
      other?.close();
    }
    if (verdict === 'here') {
      if (there.empty) {
        await stored.store.delete(memoryKey).catch(() => undefined);
        return { restored: false, otherBook: false };
      }
      await setAside(stored, same ? SAME_BOOK : OTHER_BOOK);
      return { restored: false, otherBook: !same };
    }
    if (!here.empty) {
      try {
        await saveSnapshot(stored.store, same ? SAME_BOOK : OTHER_BOOK, sqlite3!.capi.sqlite3_js_db_export(current.pointer!));
      } catch {
        return { restored: false, otherBook: true }; // sin dónde guardar el que se quita, no se cambia
      }
    }
    current.close();
    db = null;
    target.unlink(filename); // si se corta aquí, el próximo arranque lo pasa desde IndexedDB
    await importBook(target, filename, stored.bytes);
    await stored.store.delete(memoryKey).catch(() => undefined);
    return { restored: true, otherBook: !same };
  }

  async function open(body: Extract<WorkerRequestBody, { op: 'open' }>): Promise<OpenResult> {
    if (db) throw new Error('La base ya está abierta en este worker');
    sqlite3 ??= await options.loadSqlite();
    runner ??= createWasmRunner(sqlite3, requireDb);
    const version = sqlite3.version.libVersion;
    assertSqliteVersion(version, options.minSqliteVersion);

    let restored = false;
    let otherBook = false;
    if (body.mode === 'opfs') {
      opfsFilename = body.filename;
      pool ??= await sqlite3.installOpfsSAHPoolVfs({
        name: SAHPOOL_NAME,
        directory: SAHPOOL_DIRECTORY,
        initialCapacity: 6,
        preserveOnInitFailure: true,
      });
      if (pool.isPaused()) await pool.unpauseVfs();
      ({ restored, otherBook } = await openOpfs(pool, body.filename, body.expectBook === true));
      mode = 'opfs';
    } else {
      const stored = body.mode === 'image' ? null : await storedBook(body.expectBook === true);
      store = body.mode === 'image' ? null : (stored?.store ?? (await options.openByteStore().catch(() => null)));
      db = openImageDb(body.mode === 'image' ? body.image : stored?.bytes);
      mode = store ? 'memory-idb' : 'memory';
      restored = stored !== null;
    }

    const current = requireDb();
    current.exec('PRAGMA foreign_keys = ON');
    current.exec(mode === 'opfs' ? 'PRAGMA journal_mode = TRUNCATE' : 'PRAGMA journal_mode = MEMORY');
    current.exec('PRAGMA busy_timeout = 3000');
    // 16 MB en lugar de 2: restaurar y respaldar tardan la mitad (docs/RENDIMIENTO.md). Es un tope, no una reserva.
    current.exec('PRAGMA cache_size = -16000');
    writeCounter = 0;
    persistedCounter = 0;

    return {
      info: {
        kind: mode === 'opfs' ? 'wasm-opfs' : 'wasm-memory-idb',
        persistent: mode !== 'memory',
        sqliteVersion: version,
      },
      restored,
      otherBook,
    };
  }

  async function shutdown(): Promise<void> {
    cancelTimer();
    if (db) {
      await persistNow();
      forgetStatements();
      db.close();
      db = null;
    }
    if (runner) {
      runner.dispose();
      runner = null;
    }
  }

  async function execute(body: WorkerRequestBody): Promise<{ result: unknown; transfer?: Transferable[] }> {
    switch (body.op) {
      case 'open':
        return { result: await open(body) };
      case 'all':
        return {
          result: withStatement(body.sql, (stmt, r) => r.all(stmt, body.params)),
        };
      case 'allArrays':
        return {
          result: withStatement(body.sql, (stmt, r) => r.allArrays(stmt, body.params)),
        };
      case 'get':
        return {
          result: withStatement(body.sql, (stmt, r) => r.get(stmt, body.params)),
        };
      case 'run':
        return {
          result: {
            changes: withStatement(body.sql, (stmt, r) => {
              if (r.mayWrite(stmt)) writeCounter++;
              return r.run(stmt, body.params);
            }),
          },
        };
      case 'runMany': {
        writeCounter++;
        const current = requireDb();
        current.exec('SAVEPOINT cuadra_run_many');
        try {
          const changes = withStatement(body.sql, (stmt, r) => r.runManyRows(stmt, body.rows));
          current.exec('RELEASE cuadra_run_many');
          return { result: { changes } };
        } catch (err) {
          current.exec('ROLLBACK TO cuadra_run_many');
          current.exec('RELEASE cuadra_run_many');
          throw err;
        }
      }
      case 'runSeries': {
        writeCounter++;
        const current = requireDb();
        const r = runner!;
        const prepared = new Map<string, PreparedStatement>();
        current.exec('SAVEPOINT cuadra_run_series');
        try {
          const changes: number[] = [];
          for (const step of body.steps) {
            if (options.cacheStatements === true) {
              changes.push(withStatement(step.sql, (s, run) => run.run(s, step.params)));
              continue;
            }
            let stmt = prepared.get(step.sql);
            if (stmt === undefined) prepared.set(step.sql, (stmt = current.prepare(step.sql)));
            else r.reset(stmt);
            changes.push(r.run(stmt, step.params));
          }
          current.exec('RELEASE cuadra_run_series');
          return { result: { changes } };
        } catch (err) {
          current.exec('ROLLBACK TO cuadra_run_series');
          current.exec('RELEASE cuadra_run_series');
          throw err;
        } finally {
          for (const stmt of prepared.values()) stmt.finalize();
        }
      }
      case 'exec':
        if (!TX_CONTROL.test(body.sql)) {
          writeCounter++;
          forgetStatements(); // puede cambiar el esquema, y las preparadas recuerdan las columnas de antes
        }
        requireDb().exec(body.sql);
        return { result: undefined };
      case 'export': {
        const bytes = sqlite3!.capi.sqlite3_js_db_export(requireDb().pointer!);
        return { result: bytes, transfer: [bytes.buffer] };
      }
      case 'attachImage': {
        if (!/^[a-z][a-z0-9_]*$/.test(body.alias)) throw new SqlError(`Alias de base inválido: ${body.alias}`);
        const current = requireDb();
        current.exec(`ATTACH DATABASE ':memory:' AS ${body.alias}`);
        try {
          const p = sqlite3!.wasm.allocFromTypedArray(body.image);
          const flags = sqlite3!.capi.SQLITE_DESERIALIZE_FREEONCLOSE;
          current.checkRc(sqlite3!.capi.sqlite3_deserialize(current.pointer!, body.alias, p, body.image.byteLength, body.image.byteLength, flags));
        } catch (err) {
          try {
            current.exec(`DETACH DATABASE ${body.alias}`);
          } catch {
            // nada que desadjuntar
          }
          throw err;
        }
        return { result: undefined };
      }
      case 'detachImage': {
        if (!/^[a-z][a-z0-9_]*$/.test(body.alias)) throw new SqlError(`Alias de base inválido: ${body.alias}`);
        for (const [sql, stmt] of cached) {
          if (sql.includes(body.alias)) {
            stmt.finalize();
            cached.delete(sql);
          }
        }
        requireDb().exec(`DETACH DATABASE ${body.alias}`);
        return { result: undefined };
      }
      case 'replaceEmpty': {
        const current = requireDb();
        const hasData =
          Number(current.selectValue('SELECT EXISTS(SELECT 1 FROM workspaces) OR EXISTS(SELECT 1 FROM audit_log)')) !== 0;
        if (hasData) return { result: { replaced: false, settings: [] } };
        const settings = current.selectObjects(
          "SELECT key, value, updated_at FROM settings WHERE scope_id = ''",
        ) as Array<{ key: string; value: string; updated_at: string }>;
        forgetStatements();
        if (mode === 'opfs') {
          current.close();
          db = null;
          pool!.unlink(opfsFilename);
          await importBook(pool!, opfsFilename, body.image);
          const next = requireDb();
          next.exec('PRAGMA foreign_keys = ON');
          next.exec('PRAGMA journal_mode = TRUNCATE');
          next.exec('PRAGMA busy_timeout = 3000');
          next.exec('PRAGMA cache_size = -16000');
        } else {
          const p = sqlite3!.wasm.allocFromTypedArray(body.image);
          const flags = sqlite3!.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3!.capi.SQLITE_DESERIALIZE_RESIZEABLE;
          current.checkRc(sqlite3!.capi.sqlite3_deserialize(current.pointer!, 'main', p, body.image.byteLength, body.image.byteLength, flags));
          current.exec('PRAGMA foreign_keys = ON');
          current.exec('PRAGMA journal_mode = MEMORY');
          current.exec('PRAGMA busy_timeout = 3000');
          current.exec('PRAGMA cache_size = -16000');
        }
        writeCounter++;
        return { result: { replaced: true, settings } };
      }
      case 'flush':
        await flush();
        return { result: undefined };
      case 'pause':
        if (db) await flush();
        // Sin dónde guardar, cederlo es perderlo.
        if (db && mode === 'memory' && !historyOf(db).empty) throw new DataError('not_saved');
        await shutdown();
        if (pool && !pool.isPaused()) pool.pauseVfs();
        return { result: undefined };
      case 'close':
        await shutdown();
        return { result: undefined };
    }
  }

  // Las peticiones se atienden de una en una, en orden de llegada (open/flush/pause son asíncronas).
  let queue: Promise<void> = Promise.resolve();

  async function handleOne(request: WorkerRequest): Promise<void> {
    const { id, ...body } = request;
    try {
      const { result, transfer } = await execute(body as WorkerRequestBody);
      options.post({ id, ok: true, result }, transfer);
    } catch (err) {
      options.post({ id, ok: false, error: serializeError(err) });
    } finally {
      if (db && (body.op === 'run' || body.op === 'runMany' || body.op === 'runSeries' || body.op === 'exec' || body.op === 'replaceEmpty')) schedulePersist();
    }
  }

  return {
    handle(request) {
      const next = queue.then(() => handleOne(request));
      queue = next.catch(() => undefined);
      return next;
    },
  };
}
