// wasmDriver + workerHost con el SQLite WASM real (build de Node de @sqlite.org/sqlite-wasm 3.54.1)
// conectados por un MessageChannel, igual que con un Worker de verdad. Node no tiene OPFS, así que
// el modo 'opfs' falla y se prueba la caída a ':memory:' + ByteStore (IndexedDB en el navegador).
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, describe, expect, it } from 'vitest';
import { createCuadra, type ComposedCuadra } from '../../core';
import { DomainError } from '../../core/errors';
import { openDatabase, openImage, type OpenedDatabase } from '../index';
import { SqlError } from '../errors';
import { migrate, readSchemaVersion } from '../migrate';
import { LATEST_SCHEMA_VERSION } from '../migrations';
import { createMemoryByteStore, MAX_AUTO_SNAPSHOTS, saveSnapshot, SNAPSHOT_PREFIX, type ByteStore } from './idbStore';
import type { WorkerMessage } from './protocol';
import { openWasmDriver, WorkerClient, type WasmDriver, type WorkerPortLike } from './wasmDriver';
import { createWorkerHost } from './workerHost';

let sqlitePromise: Promise<Sqlite3Static> | null = null;
const loadSqlite = () => (sqlitePromise ??= sqlite3InitModule());

interface FakeWorker extends WorkerPortLike {
  readonly terminated: boolean;
}

/**
 * El SQLite de Node con un OPFS de mentira: los archivos viven en `files` y sobreviven al «worker». `fail` hace fallar
 * la instalación, como cuando el worker de la página anterior aún no soltó los archivos.
 */
function withOpfs(files: Map<string, Uint8Array>, fail: () => boolean = () => false): () => Promise<Sqlite3Static> {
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

function fakeWorker(store: ByteStore | null, persistDelayMs = 5, load: () => Promise<Sqlite3Static> = loadSqlite): FakeWorker {
  const { port1, port2 } = new MessageChannel();
  let terminated = false;
  const host = createWorkerHost({
    loadSqlite: load,
    openByteStore: async () => store,
    persistDelayMs,
    post: (message, transfer) => port2.postMessage(message, transfer ?? []),
  });
  port2.addEventListener('message', (event) => void host.handle((event as MessageEvent).data));
  port2.start();
  port1.start();
  return {
    get terminated() {
      return terminated;
    },
    postMessage: (message, transfer) => port1.postMessage(message, transfer ?? []),
    addEventListener: ((type: string, listener: (event: MessageEvent<WorkerMessage>) => void) => {
      if (type === 'message') port1.addEventListener('message', listener as (e: Event) => void);
    }) as WorkerPortLike['addEventListener'],
    terminate: () => {
      terminated = true;
      port1.close();
      port2.close();
    },
  };
}

const open: Array<{ close(): Promise<void>; isOpen?: boolean }> = [];
afterEach(async () => {
  for (const d of open.splice(0)) if (d.isOpen !== false) await d.close().catch(() => undefined);
});

async function memoryDriver(store: ByteStore | null = createMemoryByteStore()): Promise<WasmDriver> {
  const driver = await openWasmDriver(new WorkerClient(fakeWorker(store)), { mode: 'memory-idb' });
  open.push(driver);
  return driver;
}

const waitFor = async (predicate: () => Promise<boolean>, timeoutMs = 2000) => {
  const start = Date.now();
  while (!(await predicate())) {
    if (Date.now() - start > timeoutMs) throw new Error('timeout');
    await new Promise((r) => setTimeout(r, 5));
  }
};

describe('wasmDriver ↔ workerHost (sqlite-wasm real)', () => {
  it('sqlite-wasm es 3.54.1, igual que node:sqlite de Node 26', async () => {
    const driver = await memoryDriver();
    expect(driver.info.sqliteVersion).toBe((await loadSqlite()).version.libVersion);
    expect(driver.info.sqliteVersion).toBe('3.54.1');
    expect(await driver.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
  });

  it('modo opfs falla sin OPFS con un error tipado (no cuelga)', async () => {
    const client = new WorkerClient(fakeWorker(null));
    const err = await openWasmDriver(client, { mode: 'opfs' }).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(Error);
    client.terminate();
  });

  it('migra y los triggers cruzan el worker como DomainError', async () => {
    const driver = await memoryDriver();
    expect(await migrate(driver)).toMatchObject({ from: 0, to: LATEST_SCHEMA_VERSION });
    const T = '2026-06-15T12:00:00.000Z';
    await driver.transaction(async (tx) => {
      await tx.run('INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, ?, ?)', ['ws', 'W', T, T]);
      await tx.run(
        'INSERT INTO accounts (id, workspace_id, name, created_at, updated_at) VALUES (:id, :ws, :name, :t, :t)',
        { id: 'acc', ws: 'ws', name: 'Caja', t: T },
      );
      const { seq } = (await tx.get<{ seq: number }>(
        'UPDATE accounts SET next_seq = next_seq + 1 WHERE id = ? RETURNING next_seq - 1 AS seq',
        ['acc'],
      ))!;
      await tx.run(
        `INSERT INTO transactions (id, workspace_id, account_id, seq, kind, direction, amount_minor, date,
           description, recorded_at, updated_at) VALUES ('t1', 'ws', 'acc', ?, 'income', 'in', 1500, '2026-06-15', 'Venta', ?, ?)`,
        [seq, T, T],
      );
    });
    const err = await driver.run("DELETE FROM transactions WHERE id = 't1'").catch((e: unknown) => e);
    expect(err).toBeInstanceOf(DomainError);
    expect((err as DomainError).code).toBe('delete_forbidden');
    const unique = await driver
      .run("INSERT INTO workspaces (id, name, created_at, updated_at) VALUES ('ws', 'X', 'a', 'a')")
      .catch((e: unknown) => e);
    expect(unique).toBeInstanceOf(SqlError);
    expect((unique as SqlError).resultCode).toBe(1555); // SQLITE_CONSTRAINT_PRIMARYKEY
  });

  it('transacciones, runMany atómico, BLOB y exportBytes por el worker', async () => {
    const driver = await memoryDriver();
    await driver.exec('CREATE TABLE t (label TEXT NOT NULL UNIQUE, data BLOB) STRICT');
    await expect(
      driver.transaction(async (tx) => {
        await tx.run("INSERT INTO t (label) VALUES ('rolled')");
        throw new Error('no');
      }),
    ).rejects.toThrow('no');
    expect(await driver.runMany('INSERT INTO t (label) VALUES (?)', [['a'], ['b']])).toEqual({ changes: 2 });
    await expect(driver.runMany('INSERT INTO t (label) VALUES (?)', [['c'], ['a']])).rejects.toBeInstanceOf(SqlError);
    // runSeries: sentencias distintas en orden y en un viaje; atómico.
    await expect(
      driver.runSeries!([
        { sql: 'INSERT INTO t (label) VALUES (?)', params: ['s1'] },
        { sql: 'INSERT INTO t (label) VALUES (?)', params: ['a'] },
      ]),
    ).rejects.toBeInstanceOf(SqlError);
    expect(
      await driver.transaction((tx) =>
        tx.runSeries!([
          { sql: 'INSERT INTO t (label) VALUES (?)', params: ['s2'] },
          { sql: "UPDATE t SET label = 's3' WHERE label = ?", params: ['s2'] },
          { sql: 'INSERT INTO t (label) VALUES (?)', params: ['s2'] },
        ]),
      ),
    ).toEqual({ changes: [1, 1, 1] });
    await driver.run("DELETE FROM t WHERE label IN ('s2', 's3')");
    await driver.run('INSERT INTO t (label, data) VALUES ($l, $d)', { l: 'bin', d: new Uint8Array([9, 8]) });
    expect(await driver.all('SELECT label FROM t ORDER BY label')).toEqual([{ label: 'a' }, { label: 'b' }, { label: 'bin' }]);
    expect((await driver.get("SELECT data FROM t WHERE label = 'bin'"))!['data']).toEqual(new Uint8Array([9, 8]));
    const bytes = await driver.exportBytes();
    expect(new TextDecoder().decode(bytes.slice(0, 15))).toBe('SQLite format 3');
  });

  it('memory-idb vuelca tras cada COMMIT y otra sesión lo recupera', async () => {
    const store = createMemoryByteStore();
    const first = await memoryDriver(store);
    expect(first.restored).toBe(false);
    expect(first.info).toMatchObject({ kind: 'wasm-memory-idb', persistent: true });
    await migrate(first);
    await first.transaction((tx) =>
      tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'k', '\"v\"', 't')"),
    );
    await waitFor(async () => (await store.get('db:main')) !== undefined);
    await first.close();

    const second = await memoryDriver(store);
    expect(second.restored).toBe(true);
    expect(await readSchemaVersion(second)).toBe(LATEST_SCHEMA_VERSION);
    expect(await second.get("SELECT value FROM settings WHERE key = 'k'")).toEqual({ value: '"v"' });
    expect(await second.get('PRAGMA foreign_keys')).toEqual({ foreign_keys: 1 });
  });

  it('no vuelca a mitad de una transacción; flush vuelca lo confirmado', async () => {
    const store = createMemoryByteStore();
    const client = new WorkerClient(fakeWorker(store, 60_000)); // la espera nunca vence: solo flush
    const driver = await openWasmDriver(client, { mode: 'memory-idb' });
    open.push(driver);
    await driver.exec('CREATE TABLE t (a INTEGER) STRICT');
    await driver.flush();
    const afterDdl = await store.get('db:main');
    expect(afterDdl).toBeDefined();
    await driver.run('INSERT INTO t VALUES (1)');
    await driver.flush();
    const restored = await memoryDriver(store);
    expect(await restored.all('SELECT a FROM t')).toEqual([{ a: 1 }]);
  });

  it('memory-idb: una lectura en transacción (readTx) no vuelca la base; una escritura sí', async () => {
    const inner = createMemoryByteStore();
    let puts = 0;
    const store: ByteStore = {
      get: (k) => inner.get(k),
      put: async (k, v) => {
        puts++;
        await inner.put(k, v);
      },
      delete: (k) => inner.delete(k),
      keys: () => inner.keys(),
      size: (k) => inner.size(k),
    };
    const driver = await memoryDriver(store);
    await migrate(driver);
    await driver.flush();
    const base = puts;
    expect(base).toBeGreaterThan(0);
    for (let i = 0; i < 3; i++) {
      await driver.transaction(async (tx) => {
        await tx.get('SELECT COUNT(*) AS n FROM settings');
        await tx.all('SELECT key FROM settings');
      });
      await driver.run('SELECT 1');
    }
    // Un ensayo escribe de verdad y se deshace: tampoco.
    const trial = driver.transaction(async (tx) => {
      await tx.run('SAVEPOINT paso');
      await tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'ensayo', '1', 't')");
      await tx.runMany("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, '1', 't')", [['a'], ['b']]);
      await tx.run('ROLLBACK TO paso');
      throw new Error('ensayo');
    });
    await expect(trial).rejects.toThrow('ensayo');
    await new Promise((r) => setTimeout(r, 40)); // persistDelayMs = 5
    await driver.flush();
    expect(puts).toBe(base);
    // Una escritura real sí programa el volcado.
    await driver.transaction((tx) => tx.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'k', '1', 't')"));
    await waitFor(async () => puts > base);
  });

  it('compose ensaya y guarda por el worker: SAVEPOINT dentro de la transacción', async () => {
    const driver = await memoryDriver(null);
    await migrate(driver);
    const cuadra = createCuadra({ driver });
    const ws = (await cuadra.workspaces.create({ name: 'Colmado' })).value.id;
    const till = (await cuadra.accounts.create({ workspaceId: ws, name: 'Caja', type: 'cash' })).value.id;
    const fn = async (c: ComposedCuadra) => {
      await c.contacts.create({ workspaceId: ws, name: 'Persona de ejemplo' });
      await c.contacts.create({ workspaceId: ws, name: 'Persona de ejemplo' }).catch(() => undefined);
      await c.transactions.createMany({ workspaceId: ws, drafts: [1, 2, 3].map((n) => ({ accountId: till, kind: 'income' as const, amountMinor: n * 100, date: '2026-06-01', description: `Venta ${n}` })), batch: { source: 'capture', accountId: till, label: '' }, audit: { action: 'batch_create', message: 'audit.batch.capture' } });
    };
    const image = async () => JSON.stringify([await driver.all('SELECT * FROM transactions'), await driver.all('SELECT * FROM audit_log'), await driver.all('SELECT * FROM field_options'), await driver.all('SELECT * FROM audit_chain')]);
    const before = await image();
    const shown = await cuadra.compose(null, fn, { workspaceId: ws, mode: 'rehearse' });
    if (shown.status !== 'rehearsed') throw new Error(shown.status);
    expect(shown.balances).toMatchObject([{ name: 'Caja', beforeMinor: 0, afterMinor: 600 }]);
    expect(await image()).toBe(before);
    expect((await cuadra.compose(null, fn, { workspaceId: ws, mode: 'commit', expect: shown.print })).status).toBe('committed');
    expect((await cuadra.queries.balances(ws)).totalMinor).toBe(600);
    expect((await cuadra.integrity.verify(ws)).ok).toBe(true);
  });

  it('sin IndexedDB: :memory: puro con persistent=false', async () => {
    const driver = await memoryDriver(null);
    expect(driver.info).toMatchObject({ kind: 'wasm-memory-idb', persistent: false });
  });

  it('release() cierra la base y las llamadas siguientes dan database_released', async () => {
    const worker = fakeWorker(createMemoryByteStore());
    const driver = await openWasmDriver(new WorkerClient(worker), { mode: 'memory-idb' });
    await driver.release();
    expect(worker.terminated).toBe(true);
    await expect(driver.all('SELECT 1')).rejects.toMatchObject({ name: 'DataError', code: 'database_released' });
  });
});

describe('openDatabase', () => {
  const deps = (store: ByteStore) => ({
    isTauri: () => false,
    spawnWorker: () => fakeWorker(store),
    openByteStore: async () => store,
    locks: null,
    storage: { persist: async () => true },
    lifecycle: null,
  });

  it('sin OPFS cae a :memory:+IDB, migra y explica por qué', async () => {
    const store = createMemoryByteStore();
    const db: OpenedDatabase = await openDatabase({}, deps(store));
    open.push(db);
    expect(db.info.kind).toBe('wasm-memory-idb');
    expect(db.storage).toMatchObject({
      kind: 'wasm-memory-idb',
      persistent: true,
      persistGranted: true,
      restored: false,
      tabLock: false,
    });
    expect(db.storage.fallbackReason).toEqual(expect.any(String));
    expect(db.schema).toMatchObject({ from: 0, to: LATEST_SCHEMA_VERSION });
    expect(await readSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    await db.close();

    const again = await openDatabase({}, deps(store));
    open.push(again);
    expect(again.storage.restored).toBe(true);
    expect(again.schema).toEqual({ from: LATEST_SCHEMA_VERSION, to: LATEST_SCHEMA_VERSION, applied: [] });
  });

  it('"Usar aquí" entre dos pestañas: la primera vuelca, cede y queda en database_released', async () => {
    const store = createMemoryByteStore();
    const lockName = `cuadra-open-${process.pid}`;
    // Nombres propios para no chocar con otras pruebas (los Web Locks de Node son de todo el proceso).
    const withLocks = (s: ByteStore) => {
      return {
        ...deps(s),
        createChannel: (n: string) => new BroadcastChannel(`${lockName}-${n}`) as never,
        locks: {
          request: ((name: string, ...args: unknown[]) =>
            (navigator.locks.request as (...a: unknown[]) => Promise<unknown>)(`${lockName}-${name}`, ...args)) as LockManager['request'],
          query: () => navigator.locks.query(),
        } as LockManager,
      };
    };
    let firstReleased = false;
    const first = await openDatabase({ onReleaseRequested: () => (firstReleased = true) }, withLocks(store));
    await first.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'who', '\"first\"', 't')");

    const second = await openDatabase({ onBlocked: (takeOver) => takeOver() }, withLocks(store));
    open.push(second);
    expect(firstReleased).toBe(true);
    await expect(first.all('SELECT 1')).rejects.toMatchObject({ code: 'database_released' });
    expect(second.storage.tabLock).toBe(true);
    expect(await second.get("SELECT value FROM settings WHERE key = 'who'")).toEqual({ value: '"first"' });
  });

  it('escritorio detectado → va al driver de Tauri y nunca cae a WASM (aquí falla: no hay runtime de Tauri)', async () => {
    let wasmTried = false;
    const store = createMemoryByteStore();
    const base = deps(store);
    const spawnWorker = () => {
      wasmTried = true;
      return fakeWorker(store);
    };
    const attempt = openDatabase({}, { ...base, isTauri: () => true, spawnWorker });
    const error = await attempt.then(() => null, (e: unknown) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error).not.toMatchObject({ code: 'tauri_driver_pending' });
    expect(wasmTried).toBe(false);
  });

  const marker = (on = false) => {
    let seen = on;
    return { get: () => seen, set: () => void (seen = true) };
  };
  const NOTE = "INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'who', '\"yo\"', 't')";
  const READ_NOTE = "SELECT value FROM settings WHERE key = 'who'";

  it('OPFS ocupado un momento (recarga rápida): reintenta con otro worker y abre el mismo libro', async () => {
    const store = createMemoryByteStore();
    const files = new Map<string, Uint8Array>();
    const opfsMarker = marker();
    let failures = 0;
    const spawned: FakeWorker[] = [];
    const options = {
      ...deps(store),
      opfsMarker,
      retryDelaysMs: [1, 1, 1],
      spawnWorker: () => {
        const w = fakeWorker(store, 5, withOpfs(files, () => failures-- > 0));
        spawned.push(w);
        return w;
      },
    };
    const first = await openDatabase({}, options);
    expect(first.info.kind).toBe('wasm-opfs');
    expect(opfsMarker.get()).toBe(true);
    await first.run(NOTE);
    await first.close();

    failures = 2;
    spawned.length = 0;
    const again = await openDatabase({}, options);
    open.push(again);
    expect(again.info.kind).toBe('wasm-opfs');
    expect(await again.get(READ_NOTE)).toEqual({ value: '"yo"' });
    expect(spawned.map((w) => w.terminated)).toEqual([true, true, false]);
  });

  it('si el libro está en OPFS y no se puede abrir, da error: nunca enseña un libro vacío', async () => {
    const store = createMemoryByteStore();
    const options = {
      ...deps(store),
      opfsMarker: marker(true),
      retryDelaysMs: [1, 1],
      spawnWorker: () => fakeWorker(store, 5, withOpfs(new Map(), () => true)),
    };
    await expect(openDatabase({}, options)).rejects.toMatchObject({ name: 'DataError', code: 'storage_unavailable' });
    expect(await store.keys()).toEqual([]);
  });

  it('cuando el navegador estrena OPFS, el libro que estaba en IndexedDB pasa a OPFS', async () => {
    const store = createMemoryByteStore();
    const before = await openDatabase({}, deps(store));
    expect(before.info.kind).toBe('wasm-memory-idb');
    await before.run(NOTE);
    await before.close();

    const files = new Map<string, Uint8Array>();
    const options = { ...deps(store), opfsMarker: marker(), spawnWorker: () => fakeWorker(store, 5, withOpfs(files)) };
    const after = await openDatabase({}, options);
    expect(after.info.kind).toBe('wasm-opfs');
    expect(await after.get(READ_NOTE)).toEqual({ value: '"yo"' });
    await after.run("UPDATE settings SET value = '\"ahora en OPFS\"' WHERE key = 'who'");
    await after.close();
    // La copia vieja queda como copia automática, no como un segundo libro que pueda volver a abrirse.
    const keys = await store.keys();
    expect(keys.filter((k) => k.startsWith(SNAPSHOT_PREFIX))).toHaveLength(1);
    expect(keys).toHaveLength(1);

    const again = await openDatabase({}, options);
    open.push(again);
    expect(await again.get(READ_NOTE)).toEqual({ value: '"ahora en OPFS"' });
  });

  it('una BD de una versión más nueva no se toca: db_from_newer_version', async () => {
    const store = createMemoryByteStore();
    const db = await openDatabase({}, deps(store));
    await db.exec(`PRAGMA user_version = ${LATEST_SCHEMA_VERSION + 1}`);
    await db.close();
    await expect(openDatabase({}, deps(store))).rejects.toMatchObject({ code: 'db_from_newer_version' });
  });
});

describe('dos libros, o ninguno donde había uno', () => {
  const flag = (on = false) => {
    let seen = on;
    return { get: () => seen, set: () => void (seen = true) };
  };
  const make = (store: ByteStore | null, files: Map<string, Uint8Array> | null, over: Parameters<typeof openDatabase>[1] = {}) => ({
    isTauri: () => false,
    spawnWorker: () => fakeWorker(store, 5, files === null ? loadSqlite : withOpfs(files)),
    openByteStore: async () => store ?? Promise.reject(new Error('sin IndexedDB')),
    locks: null,
    storage: null,
    lifecycle: null,
    opfsMarker: flag(),
    bookMarker: flag(),
    opfsHasFiles: async () => false,
    retryDelaysMs: [1],
    ...over,
  });
  const space = (db: OpenedDatabase, id: string) =>
    db.run("INSERT INTO workspaces (id, name, created_at, updated_at) VALUES (?, ?, 't', 't')", [id, id]);
  const act = (db: OpenedDatabase, id: string) =>
    db.run("INSERT INTO audit_log (id, at, action, entity_type, message) VALUES (?, 't', 'config', 'installation', 'audit.x')", [id]);
  const spaces = async (db: OpenedDatabase) => (await db.all('SELECT id FROM workspaces ORDER BY id')).map((r) => r['id']);
  const labels = async (store: ByteStore) => (await store.keys()).map((k) => k.replace(/^snapshot:.*Z:/, '')).sort();

  /** Un libro en IndexedDB y otro en OPFS, cada uno con lo suyo. */
  async function both(inOpfs: (db: OpenedDatabase) => Promise<unknown>, inIdb: (db: OpenedDatabase) => Promise<unknown>) {
    const files = new Map<string, Uint8Array>();
    const a = await openDatabase({}, make(createMemoryByteStore(), files));
    await inOpfs(a);
    await a.close();
    const store = createMemoryByteStore();
    const b = await openDatabase({}, make(store, null));
    await inIdb(b);
    await b.close();
    const db = await openDatabase({}, make(store, files));
    open.push(db);
    return { db, store };
  }

  it('OPFS se abrió vacío y el libro estaba en IndexedDB: gana el que tiene algo', async () => {
    const { db, store } = await both(async () => undefined, async (d) => { await space(d, 'bueno'); await act(d, '1'); });
    expect(db.info.kind).toBe('wasm-opfs');
    expect(await spaces(db)).toEqual(['bueno']);
    expect(db.storage.otherBook).toBe(false);
    expect(await store.keys()).not.toContain('db:main');
  });

  it('en IndexedDB quedó una versión vieja del mismo libro: sigue el de OPFS, sin avisar', async () => {
    const { db, store } = await both(
      async (d) => { await space(d, 'a'); await act(d, '1'); await act(d, '2'); },
      async (d) => { await space(d, 'a'); await act(d, '1'); },
    );
    expect((await db.all('SELECT id FROM audit_log')).length).toBe(2);
    expect(db.storage.otherBook).toBe(false);
    expect(await labels(store)).toEqual(['antes-de-pasar-a-opfs']);
  });

  it('IndexedDB siguió donde OPFS se quedó: se abre el que siguió y el otro queda como copia', async () => {
    const { db, store } = await both(
      async (d) => { await space(d, 'a'); await act(d, '1'); },
      async (d) => { await space(d, 'a'); await act(d, '1'); await act(d, '2'); },
    );
    expect((await db.all('SELECT id FROM audit_log')).length).toBe(2);
    expect(await labels(store)).toEqual(['antes-de-pasar-a-opfs']);
  });

  it('dos libros distintos: se abre el de más historia, el otro se guarda entero y se avisa', async () => {
    const { db, store } = await both(
      async (d) => { await space(d, 'corto'); await act(d, '1'); },
      async (d) => { await space(d, 'largo'); await act(d, '5'); await act(d, '6'); },
    );
    expect(await spaces(db)).toEqual(['largo']);
    expect(db.storage.otherBook).toBe(true);
    expect(await labels(store)).toEqual(['otro-libro']);
    const kept = (await store.keys())[0]!;
    const { driver } = await openImage((await store.get(kept))!, () => fakeWorker(null));
    open.push(driver);
    expect(await driver.all('SELECT id FROM workspaces')).toEqual([{ id: 'corto' }]);
  });

  it('sin sitio para guardar el que se aparta, no se toca ninguno de los dos', async () => {
    const files = new Map<string, Uint8Array>();
    const a = await openDatabase({}, make(createMemoryByteStore(), files));
    await space(a, 'corto');
    await a.close();
    const inner = createMemoryByteStore();
    const b = await openDatabase({}, make(inner, null));
    await space(b, 'largo');
    await act(b, '1');
    await b.close();
    const full: ByteStore = { ...inner, put: async () => Promise.reject(new Error('lleno')) };
    const db = await openDatabase({}, make(full, files));
    open.push(db);
    expect(await spaces(db)).toEqual(['corto']);
    expect(db.storage.otherBook).toBe(true);
    expect(await inner.get('db:main')).toBeDefined();
  });

  it('IndexedDB tiene el libro pero no se deja leer: error, nunca un libro en blanco', async () => {
    const inner = createMemoryByteStore();
    const first = await openDatabase({}, make(inner, null));
    await space(first, 'a');
    await first.close();
    const broken: ByteStore = { ...inner, get: async () => Promise.reject(new Error('UnknownError')) };
    for (const files of [null, new Map<string, Uint8Array>()]) {
      await expect(openDatabase({}, make(broken, files))).rejects.toMatchObject({ code: 'storage_unavailable' });
    }
    // Ni siquiera se deja abrir, y consta que había un libro.
    for (const files of [null, new Map<string, Uint8Array>()]) {
      await expect(openDatabase({}, make(null, files, { bookMarker: flag(true) }))).rejects.toMatchObject({ code: 'storage_unavailable' });
    }
  });

  it('OPFS tiene archivos con datos aunque falte la marca: si no abre, error', async () => {
    const options = make(createMemoryByteStore(), null, { opfsHasFiles: async () => true });
    await expect(openDatabase({}, options)).rejects.toMatchObject({ code: 'storage_unavailable' });
  });

  it('consta que había un libro y ya no está: abre uno nuevo, pero lo dice', async () => {
    const bookMarker = flag();
    const store = createMemoryByteStore();
    const first = await openDatabase({}, make(store, null, { bookMarker }));
    expect(first.storage.lost).toBe(false);
    expect(bookMarker.get()).toBe(false); // vacío no es un libro
    await space(first, 'a');
    await first.close();
    await (await openDatabase({}, make(store, null, { bookMarker }))).close();
    expect(bookMarker.get()).toBe(true);
    const gone = await openDatabase({}, make(createMemoryByteStore(), new Map(), { bookMarker }));
    open.push(gone);
    expect(gone.storage.lost).toBe(true);
  });

  it('al esconder la pestaña guarda lo pendiente sin esperar', async () => {
    const store = createMemoryByteStore();
    const listeners = new Map<string, () => void>();
    const lifecycle = { addEventListener: (t: string, f: () => void) => void listeners.set(t, f), removeEventListener: () => undefined } as never;
    const db = await openDatabase({}, make(store, null, { lifecycle, spawnWorker: () => fakeWorker(store, 60_000) }));
    open.push(db);
    await space(db, 'a');
    expect(await store.get('db:main')).toBeUndefined();
    listeners.get('pagehide')!();
    await waitFor(async () => (await store.get('db:main')) !== undefined);
  });

  it('un volcado que falla se reintenta solo, y mientras tanto no se cede el libro a otra pestaña', async () => {
    const inner = createMemoryByteStore();
    let fail = false;
    const store: ByteStore = { ...inner, put: (k, v) => (fail ? Promise.reject(new Error('lleno')) : inner.put(k, v)) };
    const errors: string[] = [];
    const db = await openDatabase({ onPersistError: (m) => errors.push(m) }, make(store, null));
    open.push(db);
    fail = true;
    await space(db, 'a');
    await expect(db.flush()).rejects.toMatchObject({ code: 'not_saved' });
    await expect((db as unknown as WasmDriver).release()).rejects.toMatchObject({ code: 'not_saved' });
    expect(await spaces(db)).toEqual(['a']); // sigue abierta y con lo suyo
    expect(errors).toContain('lleno');
    fail = false;
    const saved = async () => {
      const { driver } = await openImage((await inner.get('db:main'))!, () => fakeWorker(null));
      const n = (await driver.all('SELECT id FROM workspaces')).length;
      await driver.close();
      return n === 1;
    };
    await waitFor(saved, 4000);
  });
});

describe('copias automáticas', () => {
  it(`saveSnapshot conserva las ${MAX_AUTO_SNAPSHOTS} más recientes`, async () => {
    const store = createMemoryByteStore();
    for (let i = 0; i < MAX_AUTO_SNAPSHOTS + 2; i++) {
      await saveSnapshot(store, `before-migrate-v${i}`, new Uint8Array([i]), new Date(Date.UTC(2026, 5, 15, 12, 0, i)));
    }
    const keys = (await store.keys()).filter((k) => k.startsWith(SNAPSHOT_PREFIX)).sort();
    expect(keys).toHaveLength(MAX_AUTO_SNAPSHOTS);
    expect(keys[0]).toContain('-v2');
    expect(await store.get(keys.at(-1)!)).toEqual(new Uint8Array([MAX_AUTO_SNAPSHOTS + 1]));
  });
});
