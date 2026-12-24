// SqlDriver común a todos los adaptadores: mutex, transacciones BEGIN IMMEDIATE/COMMIT/ROLLBACK,
// normalización de errores y cierre. Cada adaptador solo aporta un SqlBackend que ejecuta SQL
// sobre su única conexión (node:sqlite, worker WASM, invoke de Tauri).
import type { Row, SqlDriver, SqlDriverInfo, SqlExecutor, SqlParams, SqlStep, SqlValue } from '../core/ports';
import { DataError, type DataErrorCode, normalizeSqlError } from './errors';
import { Mutex } from './mutex';

/** Ejecución cruda sobre una conexión. No sabe de mutex ni de transacciones. */
export interface SqlBackend {
  readonly info: SqlDriverInfo;
  all(sql: string, params?: SqlParams): Promise<Row[]>;
  allArrays?(sql: string, params?: SqlParams): Promise<SqlValue[][]>;
  get(sql: string, params?: SqlParams): Promise<Row | undefined>;
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>;
  /** Atómico: o se aplican todas las filas o ninguna (el backend usa un SAVEPOINT). */
  runMany(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }>;
  /** Opcional. Atómico como runMany: sentencias distintas en orden, en una sola ida. */
  runSeries?(steps: readonly SqlStep[]): Promise<{ changes: number[] }>;
  exec(sql: string): Promise<void>;
  exportBytes(): Promise<Uint8Array>;
  attachImage?(alias: string, image: Uint8Array): Promise<void>;
  detachImage?(alias: string): Promise<void>;
  replaceEmpty?(image: Uint8Array): Promise<{ replaced: boolean; settings: Array<{ key: string; value: string; updated_at: string }> }>;
  close(): Promise<void>;
}

export interface SerialDriver extends SqlDriver {
  /**
   * Espera a que termine lo que esté en curso, ejecuta `finalize` y deja el driver inutilizable:
   * las llamadas posteriores fallan con DataError(code). Si al ceder queda algo sin guardar, sigue abierto. close() es retire('database_closed').
   */
  retire(code: DataErrorCode, finalize: () => Promise<void>): Promise<void>;
  /** true mientras el driver acepte llamadas. */
  readonly isOpen: boolean;
}

export interface SerialDriverHooks {
  /** Se llama tras cada COMMIT y tras cada escritura suelta (run/runMany/exec fuera de transacción). */
  afterWrite?: () => void;
}

export function createSerialDriver(backend: SqlBackend, hooks: SerialDriverHooks = {}): SerialDriver {
  const mutex = new Mutex();
  let retired: DataErrorCode | null = null;

  const guard = (): void => {
    if (retired) throw new DataError(retired);
  };

  const call = async <T>(op: () => Promise<T>): Promise<T> => {
    try {
      return await op();
    } catch (err) {
      throw normalizeSqlError(err);
    }
  };

  const serial = <T>(op: () => Promise<T>, write: boolean): Promise<T> =>
    mutex.run(async () => {
      guard();
      const result = await call(op);
      if (write) hooks.afterWrite?.();
      return result;
    });

  async function runInTransaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
    guard();
    await call(() => backend.exec('BEGIN IMMEDIATE'));
    let active = true;
    const inTx = async <R>(op: () => Promise<R>): Promise<R> => {
      if (!active) throw new DataError('transaction_finished');
      return call(op);
    };
    const tx: SqlExecutor = {
      all: <R extends Row = Row>(sql: string, params?: SqlParams) =>
        inTx(() => backend.all(sql, params) as Promise<R[]>),
      ...(backend.allArrays
        ? { allArrays: (sql: string, params?: SqlParams) => inTx(() => backend.allArrays!(sql, params)) }
        : {}),
      get: <R extends Row = Row>(sql: string, params?: SqlParams) =>
        inTx(() => backend.get(sql, params) as Promise<R | undefined>),
      run: (sql, params) => inTx(() => backend.run(sql, params)),
      runMany: (sql, rows) => inTx(() => backend.runMany(sql, rows)),
      ...(backend.runSeries
        ? { runSeries: (steps: readonly SqlStep[]) => inTx(() => backend.runSeries!(steps)) }
        : {}),
    };
    try {
      const result = await fn(tx);
      active = false;
      await call(() => backend.exec('COMMIT'));
      hooks.afterWrite?.();
      return result;
    } catch (err) {
      active = false;
      try {
        await backend.exec('ROLLBACK');
      } catch {
        // SQLite pudo haber deshecho ya la transacción (p. ej. tras SQLITE_FULL): nada que hacer.
      }
      // Lo que viene de `tx` o del COMMIT ya pasó por `call` (normalizado). Lo demás es del llamador
      // (UowError, TypeError, reglas propias): sale tal cual para no perder su clase.
      throw err;
    }
  }

  const driver: SerialDriver = {
    info: backend.info,
    get isOpen() {
      return retired === null;
    },
    all: <T extends Row = Row>(sql: string, params?: SqlParams) =>
      serial(() => backend.all(sql, params) as Promise<T[]>, false),
    ...(backend.allArrays
      ? { allArrays: (sql: string, params?: SqlParams) => serial(() => backend.allArrays!(sql, params), false) }
      : {}),
    get: <T extends Row = Row>(sql: string, params?: SqlParams) =>
      serial(() => backend.get(sql, params) as Promise<T | undefined>, false),
    run: (sql, params) => serial(() => backend.run(sql, params), true),
    runMany: (sql, rows) => serial(() => backend.runMany(sql, rows), true),
    ...(backend.runSeries
      ? { runSeries: (steps: readonly SqlStep[]) => serial(() => backend.runSeries!(steps), true) }
      : {}),
    exec: (sql) => serial(() => backend.exec(sql), true),
    exportBytes: () => serial(() => backend.exportBytes(), false),

    transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
      return mutex.run(() => runInTransaction(fn));
    },

    ...(backend.attachImage && backend.detachImage
      ? {
          withAttachedImage<T>(alias: string, image: Uint8Array, fn: (tx: SqlExecutor) => Promise<T>): Promise<T> {
            return mutex.run(async () => {
              guard();
              await call(() => backend.attachImage!(alias, image));
              try {
                // foreign_keys sigue ON y defer_foreign_keys = ON comprueba al COMMIT solo las filas nuevas (O(nuevas),
                // no toda la base) permitiendo autorreferencias dentro del mismo lote.
                return await runInTransaction(async (tx) => {
                  await call(() => backend.exec('PRAGMA defer_foreign_keys = ON'));
                  return fn(tx);
                });
              } finally {
                await backend.detachImage!(alias).catch(() => undefined);
              }
            });
          },
        }
      : {}),

    ...(backend.replaceEmpty
      ? {
          replaceEmptyWithImage(image: Uint8Array, after: (tx: SqlExecutor) => Promise<void>): Promise<boolean> {
            return mutex.run(async () => {
              guard();
              const res = await call(() => backend.replaceEmpty!(image));
              if (!res.replaced) return false;
              await runInTransaction(async (tx) => {
                for (const s of res.settings) {
                  await tx.run(
                    `INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?)
                     ON CONFLICT (scope_id, key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
                    [s.key, s.value, s.updated_at],
                  );
                }
                await after(tx);
              });
              return true;
            });
          },
        }
      : {}),

    retire(code, finalize) {
      return mutex.run(async () => {
        if (retired) return;
        retired = code;
        try {
          await finalize();
        } catch (err) {
          if (err instanceof DataError && err.code === 'not_saved' && code === 'database_released') retired = null;
          throw err;
        }
      });
    },

    close() {
      return driver.retire('database_closed', () => backend.close());
    },
  };
  return driver;
}
