// Ejecución directa sobre los exports WASM de SQLite (sin el envoltorio oo1/xWrap en cada parámetro y columna).
// Reutiliza un bloque de memoria WASM para cadenas y BLOBs con SQLITE_STATIC: evita miles de malloc/free y
// llamadas de vuelta JS←WASM (SQLITE_WASM_DEALLOC) al insertar o leer bloques grandes.
import type { Database, PreparedStatement, Sqlite3Static } from '@sqlite.org/sqlite-wasm';
import type { Row, SqlParams, SqlValue } from '../../core/ports';
import { SqlError } from '../errors';

const SQLITE_ROW = 100;
const SQLITE_DONE = 101;
const SQLITE_INTEGER = 1;
const SQLITE_FLOAT = 2;
const SQLITE_TEXT = 3;
const SQLITE_BLOB = 4;
const SQLITE_NULL = 5;
const SQLITE_STATIC = 0;

const INITIAL_SCRATCH_BYTES = 64 * 1024;
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const encoder = new TextEncoder();
const decoder = new TextDecoder();

interface RawWasmExports {
  sqlite3_bind_null(pStmt: number, idx: number): number;
  sqlite3_bind_int(pStmt: number, idx: number, v: number): number;
  sqlite3_bind_int64(pStmt: number, idx: number, v: bigint): number;
  sqlite3_bind_double(pStmt: number, idx: number, v: number): number;
  sqlite3_bind_text(pStmt: number, idx: number, ptr: number, len: number, dtor: number): number;
  sqlite3_bind_blob(pStmt: number, idx: number, ptr: number, len: number, dtor: number): number;
  sqlite3_step(pStmt: number): number;
  sqlite3_reset(pStmt: number): number;
  sqlite3_clear_bindings(pStmt: number): number;
  sqlite3_column_count(pStmt: number): number;
  sqlite3_column_type(pStmt: number, col: number): number;
  sqlite3_column_int64(pStmt: number, col: number): bigint;
  sqlite3_column_double(pStmt: number, col: number): number;
  sqlite3_column_text(pStmt: number, col: number): number;
  sqlite3_column_blob(pStmt: number, col: number): number;
  sqlite3_column_bytes(pStmt: number, col: number): number;
  sqlite3_changes(pDb: number): number;
  sqlite3_stmt_readonly(pStmt: number): number;
  sqlite3_bind_parameter_count(pStmt: number): number;
}

interface NamedParam {
  index: number;
  bare: string;
  raw: string;
}

export interface WasmRunner {
  all(stmt: PreparedStatement, params: SqlParams | undefined): Row[];
  allArrays(stmt: PreparedStatement, params: SqlParams | undefined): { columns: string[]; rows: SqlValue[][] };
  get(stmt: PreparedStatement, params: SqlParams | undefined): Row | undefined;
  run(stmt: PreparedStatement, params: SqlParams | undefined): number;
  runManyRows(stmt: PreparedStatement, rows: readonly SqlParams[]): number;
  mayWrite(stmt: PreparedStatement): boolean;
  reset(stmt: PreparedStatement): void;
  dispose(): void;
}

/** Decodifica texto UTF-8 desde la memoria WASM; camino rápido sin TextDecoder para cadenas ASCII cortas (UUID, fechas, claves). */
function readUtf8(heap: Uint8Array, ptr: number, len: number): string {
  if (len === 0) return '';
  if (len <= 96) {
    let out = '';
    for (let i = 0; i < len; i++) {
      const b = heap[ptr + i]!;
      if (b > 0x7f) return decoder.decode(heap.subarray(ptr, ptr + len));
      out += String.fromCharCode(b);
    }
    return out;
  }
  return decoder.decode(heap.subarray(ptr, ptr + len));
}

export function createWasmRunner(sqlite3: Sqlite3Static, getDb: () => Database): WasmRunner {
  const ex = sqlite3.wasm.exports as unknown as RawWasmExports;
  const { capi, wasm } = sqlite3;

  let scratchPtr = wasm.alloc(INITIAL_SCRATCH_BYTES) as number;
  let scratchCap = INITIAL_SCRATCH_BYTES;

  const columnNamesCache = new WeakMap<PreparedStatement, string[]>();
  const namedParamsCache = new WeakMap<PreparedStatement, NamedParam[]>();

  function ensureScratch(needed: number): void {
    if (needed <= scratchCap) return;
    let next = scratchCap;
    while (next < needed) next *= 2;
    wasm.dealloc(scratchPtr);
    scratchPtr = wasm.alloc(next) as number;
    scratchCap = next;
  }

  function throwRc(rc: number): never {
    const db = getDb();
    const msg = capi.sqlite3_errmsg(db.pointer!);
    throw new SqlError(msg, rc);
  }

  function getColumnNames(stmt: PreparedStatement): string[] {
    let names = columnNamesCache.get(stmt);
    if (names === undefined) {
      names = stmt.getColumnNames();
      columnNamesCache.set(stmt, names);
    }
    return names;
  }

  function getNamedParams(stmt: PreparedStatement): NamedParam[] {
    let list = namedParamsCache.get(stmt);
    if (list !== undefined) return list;
    const pStmt = stmt.pointer! as number;
    const count = ex.sqlite3_bind_parameter_count(pStmt);
    list = [];
    for (let i = 1; i <= count; i++) {
      const raw = capi.sqlite3_bind_parameter_name(stmt.pointer!, i);
      if (!raw) throw new SqlError(`Parámetro ${i} sin nombre en una consulta con parámetros con nombre`);
      list.push({ index: i, bare: raw.slice(1), raw });
    }
    namedParamsCache.set(stmt, list);
    return list;
  }

  function bindValue(pStmt: number, idx: number, value: unknown, heap: Uint8Array, pos: number): number {
    if (value === null || value === undefined) {
      const rc = ex.sqlite3_bind_null(pStmt, idx);
      if (rc !== 0) throwRc(rc);
      return pos;
    }
    const t = typeof value;
    if (t === 'string') {
      const s = value as string;
      const len = s.length;
      if (len === 0) {
        const rc = ex.sqlite3_bind_text(pStmt, idx, scratchPtr, 0, SQLITE_STATIC);
        if (rc !== 0) throwRc(rc);
        return pos;
      }
      let written = len;
      let ascii = true;
      for (let i = 0; i < len; i++) {
        const c = s.charCodeAt(i);
        if (c > 0x7f) {
          ascii = false;
          break;
        }
        heap[pos + i] = c;
      }
      if (!ascii) {
        written = encoder.encodeInto(s, heap.subarray(pos)).written;
      }
      const rc = ex.sqlite3_bind_text(pStmt, idx, pos, written, SQLITE_STATIC);
      if (rc !== 0) throwRc(rc);
      return pos + written;
    }
    if (t === 'number') {
      const n = value as number;
      let rc: number;
      if (Number.isInteger(n)) {
        rc = n >= -2147483648 && n <= 2147483647
          ? ex.sqlite3_bind_int(pStmt, idx, n)
          : ex.sqlite3_bind_int64(pStmt, idx, BigInt(n));
      } else {
        rc = ex.sqlite3_bind_double(pStmt, idx, n);
      }
      if (rc !== 0) throwRc(rc);
      return pos;
    }
    if (value instanceof Uint8Array) {
      const len = value.byteLength;
      if (len === 0) {
        const rc = ex.sqlite3_bind_blob(pStmt, idx, scratchPtr, 0, SQLITE_STATIC);
        if (rc !== 0) throwRc(rc);
        return pos;
      }
      heap.set(value, pos);
      const rc = ex.sqlite3_bind_blob(pStmt, idx, pos, len, SQLITE_STATIC);
      if (rc !== 0) throwRc(rc);
      return pos + len;
    }
    if (value instanceof ArrayBuffer) {
      return bindValue(pStmt, idx, new Uint8Array(value), heap, pos);
    }
    if (t === 'bigint') {
      const rc = ex.sqlite3_bind_int64(pStmt, idx, value as bigint);
      if (rc !== 0) throwRc(rc);
      return pos;
    }
    if (t === 'boolean') {
      const rc = ex.sqlite3_bind_int(pStmt, idx, value ? 1 : 0);
      if (rc !== 0) throwRc(rc);
      return pos;
    }
    throw new SqlError(`Tipo de parámetro no admitido: ${t}`);
  }

  function measureBytes(v: unknown): number {
    if (typeof v === 'string') return v.length * 3;
    if (v instanceof Uint8Array) return v.byteLength;
    if (v instanceof ArrayBuffer) return v.byteLength;
    return 0;
  }

  function bindParams(stmt: PreparedStatement, params: SqlParams | undefined): void {
    if (params === undefined) return;
    const pStmt = stmt.pointer! as number;
    if (Array.isArray(params)) {
      const len = params.length;
      if (len === 0) return;
      let maxBytes = 0;
      for (let i = 0; i < len; i++) maxBytes += measureBytes(params[i]);
      if (maxBytes > scratchCap) ensureScratch(maxBytes);
      const heap = wasm.heap8u();
      let pos = scratchPtr;
      for (let i = 0; i < len; i++) {
        pos = bindValue(pStmt, i + 1, params[i], heap, pos);
      }
      return;
    }
    const record = params as Readonly<Record<string, SqlValue>>;
    const named = getNamedParams(stmt);
    let maxBytes = 0;
    for (let i = 0; i < named.length; i++) {
      const p = named[i]!;
      const value = Object.hasOwn(record, p.bare) ? record[p.bare] : record[p.raw];
      if (value === undefined) throw new SqlError(`Falta el parámetro ${p.raw}`);
      maxBytes += measureBytes(value);
    }
    if (maxBytes > scratchCap) ensureScratch(maxBytes);
    const heap = wasm.heap8u();
    let pos = scratchPtr;
    for (let i = 0; i < named.length; i++) {
      const p = named[i]!;
      const value = Object.hasOwn(record, p.bare) ? record[p.bare] : record[p.raw];
      pos = bindValue(pStmt, p.index, value, heap, pos);
    }
  }

  function readColumn(pStmt: number, col: number, heap: Uint8Array): SqlValue {
    switch (ex.sqlite3_column_type(pStmt, col)) {
      case SQLITE_NULL:
        return null;
      case SQLITE_INTEGER: {
        const v = ex.sqlite3_column_int64(pStmt, col);
        if (v > MAX_SAFE_BIGINT || v < MIN_SAFE_BIGINT) {
          throw new SqlError(`integer_out_of_range: ${v.toString()}`);
        }
        return Number(v);
      }
      case SQLITE_FLOAT:
        return ex.sqlite3_column_double(pStmt, col);
      case SQLITE_TEXT: {
        const len = ex.sqlite3_column_bytes(pStmt, col);
        if (len === 0) return '';
        const ptr = ex.sqlite3_column_text(pStmt, col);
        return readUtf8(heap, ptr, len);
      }
      case SQLITE_BLOB: {
        const len = ex.sqlite3_column_bytes(pStmt, col);
        if (len === 0) return new Uint8Array(0);
        const ptr = ex.sqlite3_column_blob(pStmt, col);
        return heap.slice(ptr, ptr + len);
      }
      default:
        return null;
    }
  }

  function stepRow(pStmt: number): boolean {
    const rc = ex.sqlite3_step(pStmt);
    if (rc === SQLITE_ROW) return true;
    if (rc === SQLITE_DONE) return false;
    throwRc(rc);
  }

  return {
    all(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      const names = getColumnNames(stmt);
      const n = names.length;
      const rows: Row[] = [];
      while (stepRow(pStmt)) {
        const heap = wasm.heap8u();
        const row: Row = {};
        for (let i = 0; i < n; i++) row[names[i]!] = readColumn(pStmt, i, heap);
        rows.push(row);
      }
      return rows;
    },

    allArrays(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      const columns = getColumnNames(stmt);
      const n = columns.length;
      const rows: SqlValue[][] = [];
      while (stepRow(pStmt)) {
        const heap = wasm.heap8u();
        const row = new Array<SqlValue>(n);
        for (let i = 0; i < n; i++) row[i] = readColumn(pStmt, i, heap);
        rows.push(row);
      }
      return { columns, rows };
    },

    get(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      if (!stepRow(pStmt)) return undefined;
      const names = getColumnNames(stmt);
      const n = names.length;
      const heap = wasm.heap8u();
      const row: Row = {};
      for (let i = 0; i < n; i++) row[names[i]!] = readColumn(pStmt, i, heap);
      return row;
    },

    run(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      while (stepRow(pStmt)) {
        // consume RETURNING si lo hay
      }
      return ex.sqlite3_changes(getDb().pointer! as number);
    },

    runManyRows(stmt, rows) {
      const pStmt = stmt.pointer! as number;
      const pDb = getDb().pointer! as number;
      let total = 0;
      for (let r = 0; r < rows.length; r++) {
        if (r > 0) ex.sqlite3_reset(pStmt);
        bindParams(stmt, rows[r]);
        while (stepRow(pStmt)) {
          // consume RETURNING si lo hay
        }
        total += ex.sqlite3_changes(pDb);
      }
      return total;
    },

    mayWrite(stmt) {
      return ex.sqlite3_stmt_readonly(stmt.pointer! as number) === 0;
    },

    reset(stmt) {
      const pStmt = stmt.pointer! as number;
      ex.sqlite3_reset(pStmt);
      ex.sqlite3_clear_bindings(pStmt);
    },

    dispose() {
      if (scratchPtr !== 0) {
        wasm.dealloc(scratchPtr);
        scratchPtr = 0;
        scratchCap = 0;
      }
    },
  };
}
