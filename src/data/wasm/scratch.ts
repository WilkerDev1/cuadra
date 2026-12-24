// Una base de SQLite aparte, en memoria y al día, donde armar un libro sin tocar el abierto. Es el mismo anfitrión
// que el worker de la base (workerHost.ts), llamado aquí mismo: sin mensajes de ida y vuelta, y preparando cada
// sentencia una vez. Se usa dentro de un worker propio, porque el hilo que la llama es el que hace el SQL.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { SqlDriver } from '../../core/ports';
import { migrate } from '../migrate';
import type { WorkerMessage } from './protocol';
import { openWasmDriver, WorkerClient, type WorkerPortLike } from './wasmDriver';
import { createWorkerHost } from './workerHost';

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
  };
}

export async function openScratch(loadSqlite: () => Promise<Sqlite3Static> = () => sqlite3InitModule()): Promise<{ driver: SqlDriver; schemaVersion: number }> {
  // Modo «imagen» sin imagen: ':memory:', vacía y sin nada donde guardarse.
  const driver = await openWasmDriver(new WorkerClient(inProcessPort(loadSqlite)), { mode: 'image', image: new Uint8Array() });
  return { driver, schemaVersion: (await migrate(driver)).to };
}
