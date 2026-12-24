// Meter en el libro abierto un ejemplo armado aparte, por el camino de la app: el worker de la base de verdad
// (workerHost.ts, en IndexedDB y en un OPFS de mentira) y la imagen que arma el constructor. Tiene que quedar el mismo
// libro que anotando aquí, y entrar entero o no entrar.
import sqlite3InitModule, { type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from '../../data/migrate';
import { createMemoryByteStore } from '../../data/wasm/idbStore';
import type { WorkerMessage, WorkerRequest } from '../../data/wasm/protocol';
import { openWasmDriver, WorkerClient, type WasmDriver, type WorkerPortLike } from '../../data/wasm/wasmDriver';
import { createWorkerHost } from '../../data/wasm/workerHost';
import { digestBook, dumpBook } from '../../test/demoBook';
import { wasmBuilder } from '../../test/demoBuilder';
import { withOpfs } from '../../test/fakeOpfs';
import { createTestCuadra, TEST_NOW } from '../../test/harness';
import { FixedClock } from '../dates';
import { createCuadra, type Cuadra, type DemoBook, type DemoBuilder, type DemoProfileId } from '../index';
import type { SqlExecutor } from '../ports';

const ANCHOR = '2026-11-27';
const SHORT = { months: 3 } as const;
/** Lo que la persona ya había elegido antes de pedir el ejemplo. */
const MINE: Array<[string, string]> = [['theme', '"dark"'], ['disclaimer.acceptedAt', '"2026-06-01T10:00:00.000Z"']];

let sqlite: Promise<Sqlite3Static> | null = null;
const loadSqlite = () => (sqlite ??= sqlite3InitModule());

type Break = (request: WorkerRequest) => boolean;

/** El worker de la base, aquí mismo. `breaks` dice qué petición falla sin llegar a ejecutarse. */
function port(load: () => Promise<Sqlite3Static>, breaks: () => Break | null): WorkerPortLike {
  const store = createMemoryByteStore();
  let deliver: (event: MessageEvent<WorkerMessage>) => void = () => undefined;
  const send = (data: WorkerMessage) => deliver({ data } as MessageEvent<WorkerMessage>);
  const host = createWorkerHost({ loadSqlite: load, openByteStore: async () => store, post: send });
  return {
    postMessage: (message) => {
      const request = message as WorkerRequest;
      if (breaks()?.(request) === true) {
        queueMicrotask(() => send({ id: request.id, ok: false, error: { name: 'SqlError', message: 'fallo puesto a propósito', resultCode: 13 } }));
      } else void host.handle(request);
    },
    addEventListener: ((type: string, listener: (event: MessageEvent<WorkerMessage>) => void) => {
      if (type === 'message') deliver = listener;
    }) as WorkerPortLike['addEventListener'],
    terminate: () => undefined,
  };
}

const open: WasmDriver[] = [];
afterEach(async () => {
  for (const d of open.splice(0)) await d.close().catch(() => undefined);
});

interface Target {
  driver: WasmDriver;
  cuadra: Cuadra;
  breaks: (b: Break | null) => void;
}

/** La app de la persona, con sus ajustes ya puestos y sin ningún libro. */
async function target(mode: 'memory-idb' | 'opfs', builder: DemoBuilder): Promise<Target> {
  let current: Break | null = null;
  const load = mode === 'opfs' ? withOpfs(loadSqlite, new Map()) : loadSqlite;
  const driver = await openWasmDriver(new WorkerClient(port(load, () => current)), { mode });
  open.push(driver);
  const clock = new FixedClock(TEST_NOW);
  clock.setToday(ANCHOR);
  const { to } = await migrate(driver, { now: () => clock.now() });
  for (const [key, value] of MINE) {
    await driver.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?)", [key, value, TEST_NOW]);
  }
  const cuadra = createCuadra({ driver, clock, locale: 'es-DO', schemaVersion: to, demoBuilder: builder });
  return { driver, cuadra, breaks: (b) => void (current = b) };
}

/** Todo lo que hay en la base, tal cual: esquema y filas. */
async function everything(db: SqlExecutor): Promise<unknown> {
  const schema = await db.all<{ type: string; name: string; sql: string | null }>(
    "SELECT type, name, sql FROM sqlite_schema ORDER BY type, name",
  );
  const rows: Record<string, unknown[]> = {};
  for (const { type, name } of schema) if (type === 'table') rows[name] = await db.all(`SELECT * FROM "${name}" ORDER BY 1, 2`);
  return { schema, rows };
}

const schemaOf = (db: SqlExecutor) => db.all("SELECT type, name FROM sqlite_schema ORDER BY type, name");

async function verified(t: Target): Promise<void> {
  for (const ws of [...(await t.cuadra.workspaces.list({ includeArchived: true })).map((w) => w.id), null]) {
    expect(await t.cuadra.integrity.verify(ws), String(ws)).toMatchObject({ ok: true, problemCount: 0 });
  }
  expect(await t.driver.all('SELECT * FROM sys_unsealed')).toEqual([]);
  expect(await t.driver.all("SELECT * FROM settings WHERE key = 'sys.maintenance'")).toEqual([]);
  expect(await t.driver.all('PRAGMA foreign_key_check')).toEqual([]);
}

const BOOKS = new Map<DemoProfileId, DemoBook>();
const build = wasmBuilder(loadSqlite);
/** Cada libro se arma una sola vez; cada carga recibe su copia de la imagen (adjuntarla se la queda). */
const builder: DemoBuilder = async (request, onProgress) => {
  let book = BOOKS.get(request.profile);
  if (book === undefined) BOOKS.set(request.profile, (book = await build(request, onProgress)));
  return { ...book, image: book.image!.slice() };
};

describe.each(['memory-idb', 'opfs'] as const)('el ejemplo entra en el libro abierto (%s)', (mode) => {
  let direct: ReturnType<typeof digestBook>;
  beforeAll(async () => {
    const h = await createTestCuadra({ today: ANCHOR });
    for (const [key, value] of MINE) {
      await h.driver.run("INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', ?, ?, ?)", [key, value, TEST_NOW]);
    }
    await h.cuadra.demo.seedAll(SHORT);
    direct = digestBook(await dumpBook(h.driver));
    await h.driver.close();
  }, 120_000);
  afterAll(() => BOOKS.clear());

  it('queda el mismo libro que anotado aquí, tabla por tabla, con sus índices y lo que ya había', async () => {
    const t = await target(mode, builder);
    const before = await schemaOf(t.driver);
    await t.cuadra.demo.seedAll(SHORT);
    expect(digestBook(await dumpBook(t.driver))).toEqual(direct);
    expect(await schemaOf(t.driver)).toEqual(before);
    await verified(t);
  }, 120_000);

  it('si cualquier paso de meterlo falla, la base queda exactamente como estaba', async () => {
    let failed = 0;
    for (let at = 1; ; at += 1) {
      const t = await target(mode, builder);
      const before = await everything(t.driver);
      let seen = 0;
      let armed = false;
      t.breaks((r) => {
        // Cuenta las peticiones que escriben (deshacer y soltar la imagen no: es la recogida).
        if (r.op === 'attachImage' || String(r.op).startsWith('replace')) armed = true;
        if (!armed) return false;
        if (r.op === 'detachImage' || (r.op === 'exec' && r.sql === 'ROLLBACK')) return false;
        if (r.op === 'all' || r.op === 'get' || r.op === 'allArrays' || r.op === 'export' || r.op === 'flush') return false;
        return ++seen === at;
      });
      const made = await t.cuadra.demo.seed('personal', SHORT).then(
        () => true,
        () => false,
      );
      t.breaks(null);
      if (made) break; // ya no quedaba paso que romper
      failed += 1;
      expect(await everything(t.driver), `falló el paso ${at}`).toEqual(before);
      // Y sigue viva: el mismo ejemplo entra al volver a pedirlo.
      await t.cuadra.demo.seed('personal', SHORT);
      await verified(t);
    }
    expect(failed).toBeGreaterThan(3);
  }, 120_000);

  it('una imagen con un dato que las reglas no admiten no entra, ni en una base vacía', async () => {
    const t = await target(mode, async (request, onProgress) => {
      const book = await builder(request, onProgress);
      // La misma imagen, con un 31 de febrero puesto a la fuerza.
      return { ...book, image: await tamper(book.image!) };
    });
    const before = await everything(t.driver);
    await expect(t.cuadra.demo.seed('personal', SHORT)).rejects.toMatchObject({ code: 'backup_invalid' });
    expect(await everything(t.driver)).toEqual(before);
  }, 60_000);
});

async function tamper(image: Uint8Array): Promise<Uint8Array> {
  const s = await loadSqlite();
  const db = new s.oo1.DB(':memory:', 'c');
  try {
    const p = s.wasm.allocFromTypedArray(image);
    const flags = s.capi.SQLITE_DESERIALIZE_FREEONCLOSE | s.capi.SQLITE_DESERIALIZE_RESIZEABLE;
    db.checkRc(s.capi.sqlite3_deserialize(db.pointer!, 'main', p, image.byteLength, image.byteLength, flags));
    db.exec(`INSERT INTO settings (scope_id, key, value, updated_at) VALUES ('', 'sys.maintenance', '1', '${TEST_NOW}');
      UPDATE transactions SET date = '2026-02-31' WHERE id = (SELECT id FROM transactions LIMIT 1);
      DELETE FROM settings WHERE key = 'sys.maintenance'`);
    return s.capi.sqlite3_js_db_export(db.pointer!);
  } finally {
    db.close();
  }
}
