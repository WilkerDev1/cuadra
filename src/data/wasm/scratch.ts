// Una base de SQLite aparte, en memoria y al día, donde armar un libro sin tocar el abierto. Es el mismo anfitrión
// que el worker de la base (workerHost.ts) y el mismo driver, llamados aquí mismo: sin mensajes de ida y vuelta, y
// preparando cada sentencia una vez. Se usa dentro de un worker propio, porque el hilo que la llama es el que hace el SQL.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { SqlDriver } from '../../core/ports';
import { migrate } from '../migrate';
import { LATEST_SCHEMA_VERSION } from '../migrations';
import type { WorkerMessage } from './protocol';
import { openWasmDriver, WorkerClient, type WorkerPortLike } from './wasmDriver';
import { createWorkerHost } from './workerHost';

/** La base vacía ya migrada, para no repetir las migraciones al abrir el segundo, tercer y cuarto libro. */
let cachedEmptyImage: { version: number; bytes: Uint8Array } | null = null;

function inProcessPort(loadSqlite: () => Promise<Sqlite3Static>): WorkerPortLike {
  let deliver: (event: MessageEvent<WorkerMessage>) => void = () => undefined;
  const host = createWorkerHost({
    loadSqlite,
    openByteStore: async () => null,
    cacheStatements: true,
    post: (message) => deliver({ data: message } as MessageEvent<WorkerMessage>),
  });
  return {
    postMessage: (request) => void host.handle(request),
    addEventListener: (type: string, listener: (event: never) => void) => {
      if (type === 'message') deliver = listener as (event: MessageEvent<WorkerMessage>) => void;
    },
    terminate: () => undefined,
  };
}

export async function openScratch(
  loadSqlite: () => Promise<Sqlite3Static> = () => sqlite3InitModule(),
): Promise<{ driver: SqlDriver; schemaVersion: number }> {
  const cached = cachedEmptyImage?.version === LATEST_SCHEMA_VERSION ? cachedEmptyImage : null;
  // Modo «imagen»: ':memory:' y sin nada donde guardarse.
  const driver = await openWasmDriver(new WorkerClient(inProcessPort(loadSqlite)), {
    mode: 'image',
    image: cached?.bytes ?? new Uint8Array(),
  });
  if (cached !== null) return { driver, schemaVersion: cached.version };
  try {
    const { to } = await migrate(driver);
    if (to === LATEST_SCHEMA_VERSION) cachedEmptyImage = { version: to, bytes: await driver.exportBytes() };
    return { driver, schemaVersion: to };
  } catch (err) {
    await driver.close().catch(() => undefined);
    throw err;
  }
}
