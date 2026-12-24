// Una base de SQLite aparte, en memoria y al día, donde armar un libro sin tocar el abierto.
// Habla directamente con los exports WASM (fastStmt.ts), sin WorkerClient ni cola de mensajes, y prepara cada
// sentencia una sola vez. La imagen vacía ya migrada se guarda en memoria para no repetir las migraciones al
// abrir el segundo, tercer y cuarto libro.
import sqlite3InitModule, { type Database, type PreparedStatement, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { Row, SqlDriver, SqlExecutor, SqlParams, SqlStep, SqlValue } from '../../core/ports';
import { assertSqliteVersion, DataError, normalizeSqlError } from '../errors';
import { migrate } from '../migrate';
import { LATEST_SCHEMA_VERSION } from '../migrations';
import { createWasmRunner } from './fastStmt';

let cachedEmptyImage: { version: number; bytes: Uint8Array } | null = null;

function openMemoryDb(sqlite3: Sqlite3Static, bytes: Uint8Array | null): Database {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  if (bytes !== null && bytes.byteLength > 0) {
    try {
      const p = sqlite3.wasm.allocFromTypedArray(bytes);
      const flags = sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
      db.checkRc(sqlite3.capi.sqlite3_deserialize(db.pointer!, 'main', p, bytes.byteLength, bytes.byteLength, flags));
    } catch (err) {
      db.close();
      throw err;
    }
  }
  db.exec('PRAGMA foreign_keys = ON');
  db.exec('PRAGMA journal_mode = MEMORY');
  db.exec('PRAGMA synchronous = OFF');
  db.exec('PRAGMA temp_store = MEMORY');
  db.exec('PRAGMA cache_size = -16000');
  return db;
}

const TX_CONTROL =
  /^\s*(?:BEGIN(?:\s+(?:DEFERRED|IMMEDIATE|EXCLUSIVE))?(?:\s+TRANSACTION)?|COMMIT(?:\s+TRANSACTION)?|END(?:\s+TRANSACTION)?|ROLLBACK(?:\s+TRANSACTION)?)\s*;?\s*$/i;

function createScratchDriver(sqlite3: Sqlite3Static, db: Database): SqlDriver {
  let closed = false;
  const cached = new Map<string, PreparedStatement>();
  const requireDb = (): Database => {
    if (closed) throw new DataError('database_closed');
    return db;
  };
  const runner = createWasmRunner(sqlite3, requireDb);

  function forgetStatements(): void {
    for (const stmt of cached.values()) stmt.finalize();
    cached.clear();
  }

  function withStatement<T>(sql: string, fn: (stmt: PreparedStatement) => T): T {
    const current = requireDb();
    let stmt = cached.get(sql);
    if (stmt === undefined) cached.set(sql, (stmt = current.prepare(sql)));
    let done = false;
    try {
      const result = fn(stmt);
      runner.reset(stmt);
      done = true;
      return result;
    } catch (err) {
      throw normalizeSqlError(err);
    } finally {
      if (!done) {
        cached.delete(sql);
        stmt.finalize();
      }
    }
  }

  function runAll<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T[]> {
    try {
      return Promise.resolve(withStatement(sql, (stmt) => runner.all(stmt, params)) as T[]);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function runAllArrays(sql: string, params?: SqlParams): Promise<SqlValue[][]> {
    try {
      return Promise.resolve(withStatement(sql, (stmt) => runner.allArrays(stmt, params)));
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function runGet<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T | undefined> {
    try {
      return Promise.resolve(withStatement(sql, (stmt) => runner.get(stmt, params)) as T | undefined);
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function runOne(sql: string, params?: SqlParams): Promise<{ changes: number }> {
    try {
      return Promise.resolve({ changes: withStatement(sql, (stmt) => runner.run(stmt, params)) });
    } catch (err) {
      return Promise.reject(err);
    }
  }

  function runMany(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }> {
    try {
      const current = requireDb();
      current.exec('SAVEPOINT cuadra_run_many');
      try {
        const changes = withStatement(sql, (stmt) => runner.runManyRows(stmt, rows));
        current.exec('RELEASE cuadra_run_many');
        return Promise.resolve({ changes });
      } catch (err) {
        current.exec('ROLLBACK TO cuadra_run_many');
        current.exec('RELEASE cuadra_run_many');
        throw normalizeSqlError(err);
      }
    } catch (err) {
      return Promise.reject(normalizeSqlError(err));
    }
  }

  function runSeries(steps: readonly SqlStep[]): Promise<{ changes: number[] }> {
    try {
      const current = requireDb();
      current.exec('SAVEPOINT cuadra_run_series');
      try {
        const changes: number[] = [];
        for (let i = 0; i < steps.length; i++) {
          const step = steps[i]!;
          changes.push(withStatement(step.sql, (stmt) => runner.run(stmt, step.params)));
        }
        current.exec('RELEASE cuadra_run_series');
        return Promise.resolve({ changes });
      } catch (err) {
        current.exec('ROLLBACK TO cuadra_run_series');
        current.exec('RELEASE cuadra_run_series');
        throw normalizeSqlError(err);
      }
    } catch (err) {
      return Promise.reject(normalizeSqlError(err));
    }
  }

  const driver: SqlDriver = {
    info: {
      kind: 'wasm-memory-idb',
      persistent: false,
      sqliteVersion: sqlite3.version.libVersion,
    },
    all: runAll,
    allArrays: runAllArrays,
    get: runGet,
    run: runOne,
    runMany,
    runSeries,
    exec(sql: string): Promise<void> {
      try {
        const current = requireDb();
        if (!TX_CONTROL.test(sql)) forgetStatements();
        current.exec(sql);
        return Promise.resolve();
      } catch (err) {
        return Promise.reject(normalizeSqlError(err));
      }
    },
    async transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      const current = requireDb();
      current.exec('BEGIN IMMEDIATE');
      let active = true;
      const guard = (): void => {
        if (!active) throw new DataError('transaction_finished');
      };
      const tx: SqlExecutor = {
        all: <R extends Row = Row>(sql: string, params?: SqlParams) => {
          guard();
          return runAll<R>(sql, params);
        },
        allArrays: (sql: string, params?: SqlParams) => {
          guard();
          return runAllArrays(sql, params);
        },
        get: <R extends Row = Row>(sql: string, params?: SqlParams) => {
          guard();
          return runGet<R>(sql, params);
        },
        run: (sql, params) => {
          guard();
          return runOne(sql, params);
        },
        runMany: (sql, rows) => {
          guard();
          return runMany(sql, rows);
        },
        runSeries: (steps) => {
          guard();
          return runSeries(steps);
        },
      };
      try {
        const result = await fn(tx);
        active = false;
        current.exec('COMMIT');
        return result;
      } catch (err) {
        active = false;
        try {
          current.exec('ROLLBACK');
        } catch {
          // SQLite pudo haber deshecho ya la transacción.
        }
        throw err;
      }
    },
    exportBytes(): Promise<Uint8Array> {
      try {
        return Promise.resolve(sqlite3.capi.sqlite3_js_db_export(requireDb().pointer!));
      } catch (err) {
        return Promise.reject(normalizeSqlError(err));
      }
    },
    async withAttachedImage<T>(alias: string, image: Uint8Array, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      if (!/^[a-z][a-z0-9_]*$/.test(alias)) throw new Error(`Alias de base inválido: ${alias}`);
      const current = requireDb();
      current.exec('PRAGMA foreign_keys = OFF');
      try {
        current.exec(`ATTACH DATABASE ':memory:' AS ${alias}`);
        try {
          const p = sqlite3.wasm.allocFromTypedArray(image);
          const flags = sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE;
          current.checkRc(sqlite3.capi.sqlite3_deserialize(current.pointer!, alias, p, image.byteLength, image.byteLength, flags));
          return await driver.transaction(fn);
        } finally {
          for (const [sql, stmt] of cached) {
            if (sql.includes(alias)) {
              stmt.finalize();
              cached.delete(sql);
            }
          }
          try {
            current.exec(`DETACH DATABASE ${alias}`);
          } catch {
            // nada que desadjuntar
          }
        }
      } catch (err) {
        throw normalizeSqlError(err);
      } finally {
        try {
          current.exec('PRAGMA foreign_keys = ON');
        } catch {
          // base cerrada
        }
      }
    },
    async replaceEmptyWithImage(image: Uint8Array, after: (tx: SqlExecutor) => Promise<void>): Promise<boolean> {
      const current = requireDb();
      const hasData =
        Number(current.selectValue('SELECT EXISTS(SELECT 1 FROM workspaces) OR EXISTS(SELECT 1 FROM audit_log)')) !== 0;
      if (hasData) return false;
      const settings = current.selectObjects(
        "SELECT key, value, updated_at FROM settings WHERE scope_id = ''",
      ) as Array<{ key: string; value: string; updated_at: string }>;
      forgetStatements();
      try {
        const p = sqlite3.wasm.allocFromTypedArray(image);
        const flags = sqlite3.capi.SQLITE_DESERIALIZE_FREEONCLOSE | sqlite3.capi.SQLITE_DESERIALIZE_RESIZEABLE;
        current.checkRc(sqlite3.capi.sqlite3_deserialize(current.pointer!, 'main', p, image.byteLength, image.byteLength, flags));
        current.exec('PRAGMA foreign_keys = ON');
        current.exec('PRAGMA journal_mode = MEMORY');
        current.exec('PRAGMA synchronous = OFF');
        current.exec('PRAGMA temp_store = MEMORY');
        current.exec('PRAGMA cache_size = -16000');
        await driver.transaction(async (tx) => {
          for (const s of settings) {
            await tx.run(
              `INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?)
               ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
              [s.key, s.value, s.updated_at],
            );
          }
          await after(tx);
        });
        return true;
      } catch (err) {
        throw normalizeSqlError(err);
      }
    },
    close(): Promise<void> {
      if (!closed) {
        closed = true;
        forgetStatements();
        runner.dispose();
        db.close();
      }
      return Promise.resolve();
    },
  };

  return driver;
}

export async function openScratch(
  loadSqlite: () => Promise<Sqlite3Static> = () => sqlite3InitModule(),
): Promise<{ driver: SqlDriver; schemaVersion: number }> {
  const sqlite3 = await loadSqlite();
  assertSqliteVersion(sqlite3.version.libVersion);
  if (cachedEmptyImage !== null && cachedEmptyImage.version === LATEST_SCHEMA_VERSION) {
    const db = openMemoryDb(sqlite3, cachedEmptyImage.bytes);
    return { driver: createScratchDriver(sqlite3, db), schemaVersion: cachedEmptyImage.version };
  }
  const db = openMemoryDb(sqlite3, null);
  const driver = createScratchDriver(sqlite3, db);
  try {
    const { to } = await migrate(driver);
    if (to === LATEST_SCHEMA_VERSION) {
      cachedEmptyImage = { version: to, bytes: sqlite3.capi.sqlite3_js_db_export(db.pointer!) };
    }
    return { driver, schemaVersion: to };
  } catch (err) {
    await driver.close().catch(() => undefined);
    throw err;
  }
}
