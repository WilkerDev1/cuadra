// La sentencia rápida (fastStmt.ts) llama a SQLite sin el envoltorio oo1. Tiene que guardar, leer y fallar IGUAL que
// la API oficial: aquí se hace lo mismo con las dos y se compara, y se fuerzan los casos que la oficial da hechos
// (la memoria de SQLite que crece a media lectura, una reserva que falla).
import sqlite3InitModule, { type Database, type PreparedStatement, type Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import { afterEach, beforeAll, describe, expect, it } from 'vitest';
import type { Row, SqlParams } from '../../core/ports';
import { createWasmRunner, type WasmRunner } from './fastStmt';

let sqlite3: Sqlite3Static;
beforeAll(async () => {
  sqlite3 = await sqlite3InitModule();
});

const closing: Array<() => void> = [];
afterEach(() => {
  for (const close of closing.splice(0).reverse()) close();
});

function openDb(): Database {
  const db = new sqlite3.oo1.DB(':memory:', 'c');
  closing.push(() => db.close());
  return db;
}

function runnerFor(db: Database, lib: Sqlite3Static = sqlite3): WasmRunner {
  const r = createWasmRunner(lib, () => db);
  closing.push(() => r.dispose());
  return r;
}

function prepare<T>(db: Database, sql: string, fn: (stmt: PreparedStatement) => T): T {
  const stmt = db.prepare(sql);
  try {
    return fn(stmt);
  } finally {
    stmt.finalize();
  }
}

/** Lo que hacía el worker antes: enlazar con oo1 (`bind`) y leer con `step` y `get`. */
function officialBind(stmt: PreparedStatement, params: unknown): void {
  if (params === undefined) return;
  if (Array.isArray(params)) {
    if (params.length > 0) stmt.bind(params as never);
    return;
  }
  const record = params as Record<string, unknown>;
  for (let i = 1; i <= stmt.parameterCount; i++) {
    const name = sqlite3.capi.sqlite3_bind_parameter_name(stmt.pointer!, i)!;
    const bare = name.slice(1);
    const value = Object.hasOwn(record, bare) ? record[bare] : record[name];
    if (value === undefined) throw new Error(`Falta el parámetro ${name}`);
    stmt.bind(i, value as never);
  }
}

function officialAll(db: Database, sql: string, params?: unknown): Row[] {
  return prepare(db, sql, (stmt) => {
    officialBind(stmt, params);
    const rows: Row[] = [];
    while (stmt.step()) rows.push(stmt.get({}) as Row);
    return rows;
  });
}

/** Lo que pasa al fallar: el texto y el código, que es lo que cruza el worker. `null` si no falla. */
function failure(fn: () => unknown): { message: string; resultCode: unknown } | null {
  try {
    fn();
    return null;
  } catch (err) {
    return { message: (err as Error).message, resultCode: (err as { resultCode?: unknown }).resultCode };
  }
}

const LONG_ASCII = 'x'.repeat(97);
const HUGE = 'ñ€'.repeat(60_000); // no cabe en el bloque inicial
const VALUES: unknown[] = [
  null,
  undefined,
  '',
  'a',
  'a'.repeat(96),
  LONG_ASCII,
  'Compra de insumos, año 2026: RD$ 1,500.00 — «niño»',
  'emoji 😀 y par suelto \ud800 en medio \udc00.',
  '\u0000dentro\u0000',
  '中文'.repeat(40),
  HUGE,
  0,
  -0,
  1,
  -1,
  2147483647,
  -2147483648,
  2147483648,
  -2147483649,
  Number.MAX_SAFE_INTEGER,
  Number.MIN_SAFE_INTEGER,
  2 ** 70,
  0.1,
  -1.5,
  Number.NaN,
  Number.POSITIVE_INFINITY,
  new Uint8Array(0),
  new Uint8Array([0, 1, 2, 255]),
  new Uint8Array(300_000).fill(7),
  5n,
  -(2n ** 63n),
  true,
  false,
];

describe('lo mismo que la API oficial', () => {
  const columns = 'SELECT seq, typeof(v) AS t, quote(v) AS q, length(v) AS n, hex(v) AS h FROM t ORDER BY seq';

  it.each(['posicionales', 'con nombre'])('cada valor se guarda igual (%s)', (kind) => {
    const db = openDb();
    db.exec('CREATE TABLE a (seq INTEGER PRIMARY KEY, v); CREATE TABLE b (seq INTEGER PRIMARY KEY, v)');
    const r = runnerFor(db);
    VALUES.forEach((v, seq) => {
      // Cada valor va con otros delante y detrás: que ninguno pise al vecino en el bloque compartido.
      const around = ['antes ñ', v, 'después'];
      const sql = (table: string) =>
        kind === 'posicionales'
          ? `INSERT INTO ${table} VALUES (${seq * 3 + 1}, ?), (${seq * 3 + 2}, ?), (${seq * 3 + 3}, ?)`
          : `INSERT INTO ${table} VALUES (${seq * 3 + 1}, :x), (${seq * 3 + 2}, :y), (${seq * 3 + 3}, :z)`;
      const params = (kind === 'posicionales' ? around : { x: around[0], y: around[1], z: around[2] }) as never;
      if (kind === 'con nombre' && v === undefined) return;
      prepare(db, sql('a'), (stmt) => {
        officialBind(stmt, params);
        stmt.step();
      });
      prepare(db, sql('b'), (stmt) => r.run(stmt, params));
    });
    const read = (table: string) => db.selectObjects(columns.replace('FROM t', `FROM ${table}`));
    expect(read('b')).toEqual(read('a'));
  });

  it('cada valor se lee igual: all, allArrays y get', () => {
    const db = openDb();
    db.exec('CREATE TABLE t (seq INTEGER PRIMARY KEY, v)');
    VALUES.forEach((v, seq) => {
      // Fuera de los enteros seguros se rechaza (se prueba aparte).
      if (typeof v === 'number' && Math.abs(v) === 2 ** 70) return;
      if (v === -(2n ** 63n)) return;
      prepare(db, 'INSERT INTO t VALUES (?, ?)', (stmt) => void (stmt.bind([seq, v as never]), stmt.step()));
    });
    const r = runnerFor(db);
    const sql = "SELECT seq, v, v AS otra, 'fija' AS f FROM t ORDER BY seq";
    const expected = officialAll(db, sql);
    expect(prepare(db, sql, (stmt) => r.all(stmt, undefined))).toEqual(expected);
    expect(prepare(db, sql, (stmt) => r.allArrays(stmt, undefined))).toEqual(expected.map((row) => Object.values(row)));
    for (const row of expected) {
      const one = 'SELECT seq, v, v AS otra, \'fija\' AS f FROM t WHERE seq = ?';
      expect(prepare(db, one, (stmt) => r.get(stmt, [row['seq']!]))).toEqual(row);
    }
    expect(prepare(db, 'SELECT 1 WHERE 0', (stmt) => r.get(stmt, undefined))).toBeUndefined();
  });

  const WRONG: Array<[string, string, unknown]> = [
    ['más parámetros que huecos, y los de más son NULL', 'SELECT ?, ?', [1, 2, null, null]],
    ['más parámetros que huecos', 'SELECT ?', [1, 'de más']],
    ['parámetros para una consulta sin huecos', 'SELECT 1', [null]],
    ['un bigint que no cabe en 64 bits', 'SELECT ?', [2n ** 70n]],
    ['un bigint negativo que no cabe', 'SELECT ?', [-(2n ** 63n) - 1n]],
    ['un bigint que no cabe, con nombre', 'SELECT :x', { x: 2n ** 64n }],
    ['UNIQUE', "INSERT INTO t (u, n) VALUES ('a', 1), ('a', 1)", undefined],
    ['NOT NULL', 'INSERT INTO t (u, n) VALUES (?, ?)', ['b', null]],
    ['CHECK', 'INSERT INTO t (u, n) VALUES (?, ?)', ['c', -1]],
    ['un RAISE de disparador', 'INSERT INTO t (u, n) VALUES (?, ?)', ['d', 99]],
    ['el tipo de una tabla STRICT', 'INSERT INTO t (u, n) VALUES (?, ?)', ['e', 'no es número']],
  ];

  it.each(WRONG)('falla igual: %s', (_name, sql, params) => {
    const db = openDb();
    db.exec(`CREATE TABLE t (u TEXT UNIQUE, n INTEGER NOT NULL CHECK (n >= 0)) STRICT;
      CREATE TRIGGER no99 BEFORE INSERT ON t WHEN NEW.n = 99 BEGIN SELECT RAISE(ABORT, 'delete_forbidden'); END`);
    const r = runnerFor(db);
    const official = failure(() => officialAll(db, sql, params));
    expect(official).not.toBeNull();
    expect(failure(() => prepare(db, sql, (stmt) => r.run(stmt, params as SqlParams)))).toEqual(official);
    expect(db.selectValue('SELECT COUNT(*) FROM t')).toBe(0);
  });

  // Aquí sí se aparta de la oficial, que se traga la marca al leer: lo guardado la tiene.
  it.each(['corto', 'largo'])('la marca U+FEFF del principio se lee como está guardada (texto %s)', (size) => {
    const db = openDb();
    const r = runnerFor(db);
    const text = `\uFEFF${size === 'corto' ? 'abc' : LONG_ASCII}`;
    expect(prepare(db, 'SELECT ? AS s', (stmt) => r.get(stmt, [text]))).toEqual({ s: text });
  });

  it('un entero que no cabe en un número de JavaScript no se redondea: falla', () => {
    const db = openDb();
    const r = runnerFor(db);
    expect(() => prepare(db, 'SELECT 9007199254740993 AS n', (stmt) => r.all(stmt, undefined))).toThrow(/integer_out_of_range/);
  });
});

/** El mismo SQLite, pero cada lectura de texto o de BLOB agranda la memoria antes de devolver. */
function growing(): Sqlite3Static {
  const wrap = (fn: (...a: number[]) => number) => (...args: number[]) => {
    const result = fn(...args);
    (sqlite3.wasm as unknown as { memory: WebAssembly.Memory }).memory.grow(1); // si SQLite necesita memoria para el valor
    return result;
  };
  const exports = sqlite3.wasm.exports as unknown as Record<string, (...a: number[]) => number>;
  const wasm = Object.create(sqlite3.wasm, {
    exports: {
      value: {
        ...exports,
        sqlite3_column_text: wrap(exports['sqlite3_column_text']!),
        sqlite3_column_blob: wrap(exports['sqlite3_column_blob']!),
        sqlite3_column_bytes: wrap(exports['sqlite3_column_bytes']!),
      },
    },
  }) as Sqlite3Static['wasm'];
  return Object.assign(Object.create(sqlite3) as Sqlite3Static, { wasm });
}

describe('memoria de SQLite', () => {
  it('si crece a media lectura, se lee igual (no cadenas de ceros ni un error)', () => {
    const db = openDb();
    const r = runnerFor(db, growing());
    const sql = `SELECT '0198b2a4-0000-7000-8000-000000000001' AS id, '2026-06-01' AS date, 'Compra de insumos' AS description,
      '${LONG_ASCII}' AS largo, 'ñandú' AS acento, x'000102ff' AS blob`;
    const expected = officialAll(db, sql);
    expect(prepare(db, sql, (stmt) => r.all(stmt, undefined))).toEqual(expected);
    expect(prepare(db, sql, (stmt) => r.get(stmt, undefined))).toEqual(expected[0]);
    expect(prepare(db, sql, (stmt) => r.allArrays(stmt, undefined))).toEqual([Object.values(expected[0]!)]);
  });

  /** Los bloques reservados alrededor del de la sentencia, para ver que nadie escribe en ellos. */
  function canary(): { intact: () => boolean } {
    const size = 1024 * 1024;
    const ptr = sqlite3.wasm.alloc(size) as number;
    sqlite3.wasm.heap8u().fill(0x5a, ptr, ptr + size);
    closing.push(() => sqlite3.wasm.dealloc(ptr));
    return { intact: () => sqlite3.wasm.heap8u().subarray(ptr, ptr + size).every((b) => b === 0x5a) };
  }

  it.each(['posicional', 'con nombre'])('un ArrayBuffer grande (%s) cabe en lo reservado y no pisa lo de al lado', (kind) => {
    const db = openDb();
    const r = runnerFor(db);
    const next = canary();
    const value = new Uint8Array(400_000).fill(9).buffer;
    const sql = kind === 'posicional' ? 'SELECT length(?) AS n' : 'SELECT length(:v) AS n';
    const params = (kind === 'posicional' ? [value] : { v: value }) as never;
    expect(prepare(db, sql, (stmt) => r.get(stmt, params))).toEqual({ n: 400_000 });
    expect(next.intact()).toBe(true);
  });

  it('si no hay memoria para agrandar el bloque, falla esa vez y lo de antes sigue siendo suyo', () => {
    const db = openDb();
    const live = new Set<number>();
    let fail = false;
    const wasm = Object.create(sqlite3.wasm, {
      alloc: {
        value: (n: number) => {
          if (fail) throw new Error('WasmAllocError');
          const p = sqlite3.wasm.alloc(n) as number;
          live.add(p);
          return p;
        },
      },
      dealloc: {
        value: (p: number) => {
          expect(live.delete(p), 'se suelta una vez, y solo lo que era suyo').toBe(true);
          sqlite3.wasm.dealloc(p);
        },
      },
    }) as Sqlite3Static['wasm'];
    const r = createWasmRunner(Object.assign(Object.create(sqlite3) as Sqlite3Static, { wasm }), () => db);
    fail = true;
    expect(() => prepare(db, 'SELECT ?', (stmt) => r.get(stmt, ['x'.repeat(500_000)]))).toThrow('WasmAllocError');
    fail = false;
    // El bloque de antes sigue siendo de la sentencia: nadie más lo ha recibido.
    const other = sqlite3.wasm.alloc(128 * 1024) as number;
    expect(live.has(other)).toBe(false);
    sqlite3.wasm.dealloc(other);
    expect(prepare(db, 'SELECT ? AS s', (stmt) => r.get(stmt, ['sigue']))).toEqual({ s: 'sigue' });
    r.dispose();
    expect(live.size).toBe(0);
  });
});
