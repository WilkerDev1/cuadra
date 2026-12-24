// Ejecución directa sobre los exports WASM de SQLite (sin el envoltorio oo1/xWrap en cada parámetro y columna).
// Reutiliza un bloque de memoria WASM para cadenas y BLOBs con SQLITE_STATIC: evita miles de malloc/free y
// llamadas de vuelta JS←WASM (SQLITE_WASM_DEALLOC) al insertar o leer bloques grandes.
//
// Guarda, lee y falla como la API oficial (fastStmt.test.ts lo compara). Dos cuidados que la oficial da hechos:
// - La memoria de SQLite puede crecer en cualquier llamada, y entonces las vistas anteriores (`heap8u()`) quedan
//   muertas: la vista se pide DESPUÉS de cada llamada que devuelve un puntero, nunca se guarda entre columnas.
// - El bloque compartido es de la sentencia en curso: lo enlazado vale hasta el siguiente `bindParams`.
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
const SQLITE_ERROR = 1;

const INITIAL_SCRATCH_BYTES = 128 * 1024;
const MIN_SAFE_BIGINT = BigInt(Number.MIN_SAFE_INTEGER);
const MAX_SAFE_BIGINT = BigInt(Number.MAX_SAFE_INTEGER);

const encoder = new TextEncoder();
/**
 * Se lee lo que está guardado, también la marca U+FEFF del principio (`ignoreBOM`: no tragársela). Quien lee por JSON
 * (verificar, las huellas de cada guardado) la conserva, y el SQLite nativo también: con dos lecturas distintas, el
 * sello de un campo de texto pegado con esa marca no cuadraba y un respaldo la perdía.
 */
const decoder = new TextDecoder('utf-8', { ignoreBOM: true });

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
}

interface NamedParam {
  index: number;
  bare: string;
  raw: string;
}

export interface WasmRunner {
  all(stmt: PreparedStatement, params: SqlParams | undefined): Row[];
  allArrays(stmt: PreparedStatement, params: SqlParams | undefined): SqlValue[][];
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

  // Funciones WASM extraídas una vez para evitar búsquedas de propiedad en el bucle caliente.
  const bindInt = ex.sqlite3_bind_int;
  const bindInt64 = ex.sqlite3_bind_int64;
  const bindDouble = ex.sqlite3_bind_double;
  const bindText = ex.sqlite3_bind_text;
  const bindBlob = ex.sqlite3_bind_blob;
  const stepFn = ex.sqlite3_step;
  const resetFn = ex.sqlite3_reset;
  const clearBindingsFn = ex.sqlite3_clear_bindings;
  const colCountFn = ex.sqlite3_column_count;
  const colTypeFn = ex.sqlite3_column_type;
  const colInt64Fn = ex.sqlite3_column_int64;
  const colDoubleFn = ex.sqlite3_column_double;
  const colTextFn = ex.sqlite3_column_text;
  const colBlobFn = ex.sqlite3_column_blob;
  const colBytesFn = ex.sqlite3_column_bytes;
  const changesFn = ex.sqlite3_changes;
  const readonlyFn = ex.sqlite3_stmt_readonly;

  let scratchPtr = wasm.alloc(INITIAL_SCRATCH_BYTES) as number;
  let scratchCap = INITIAL_SCRATCH_BYTES;

  const columnNamesCache = new WeakMap<PreparedStatement, string[]>();
  const namedParamsCache = new WeakMap<PreparedStatement, NamedParam[]>();

  function ensureScratch(needed: number): void {
    if (needed <= scratchCap) return;
    let next = scratchCap;
    while (next < needed) next *= 2;
    // Primero el nuevo: si no hay memoria, el de antes sigue siendo nuestro (soltado antes, se escribiría en lo ajeno).
    const ptr = wasm.alloc(next) as number;
    wasm.dealloc(scratchPtr);
    scratchPtr = ptr;
    scratchCap = next;
  }

  /** El mismo texto que da la API oficial (`checkRc`): es el que llega a la pantalla y a los detalles del error. */
  function throwRc(rc: number): never {
    const msg = capi.sqlite3_errmsg(getDb().pointer!);
    throw new SqlError(`${capi.sqlite3_js_rc_str(rc) as string}: sqlite3 result code ${rc}: ${msg}`, rc);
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
    list = [];
    for (let i = 1; i <= stmt.parameterCount; i++) {
      const raw = capi.sqlite3_bind_parameter_name(stmt.pointer!, i);
      if (!raw) throw new SqlError(`Parámetro ${i} sin nombre en una consulta con parámetros con nombre`);
      list.push({ index: i, bare: raw.slice(1), raw });
    }
    namedParamsCache.set(stmt, list);
    return list;
  }

  function bindBigInt(pStmt: number, idx: number, v: bigint): void {
    // SQLite recortaría los bits de más sin decir nada.
    if (BigInt.asIntN(64, v) !== v) throw new SqlError(`BigInt value is too big to store without precision loss: ${v}`, SQLITE_ERROR);
    const rc = bindInt64(pStmt, idx, v);
    if (rc !== 0) throwRc(rc);
  }

  /** Enlaza un valor con nombre; `pos` es por dónde va el bloque compartido. Devuelve por dónde sigue. */
  function bindNonNull(pStmt: number, idx: number, value: unknown, pos: number): number {
    const t = typeof value;
    if (t === 'string') {
      const s = value as string;
      const len = s.length;
      if (len === 0) {
        const rc = bindText(pStmt, idx, scratchPtr, 0, SQLITE_STATIC);
        if (rc !== 0) throwRc(rc);
        return pos;
      }
      const heap = wasm.heap8u();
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
      const rc = bindText(pStmt, idx, pos, written, SQLITE_STATIC);
      if (rc !== 0) throwRc(rc);
      return pos + written;
    }
    if (t === 'number') {
      const n = value as number;
      const rc = Number.isInteger(n)
        ? (n >= -2147483648 && n <= 2147483647 ? bindInt(pStmt, idx, n) : bindInt64(pStmt, idx, BigInt(n)))
        : bindDouble(pStmt, idx, n);
      if (rc !== 0) throwRc(rc);
      return pos;
    }
    if (value instanceof Uint8Array) {
      const len = value.byteLength;
      if (len === 0) {
        const rc = bindBlob(pStmt, idx, scratchPtr, 0, SQLITE_STATIC);
        if (rc !== 0) throwRc(rc);
        return pos;
      }
      wasm.heap8u().set(value, pos);
      const rc = bindBlob(pStmt, idx, pos, len, SQLITE_STATIC);
      if (rc !== 0) throwRc(rc);
      return pos + len;
    }
    if (value instanceof ArrayBuffer) {
      return bindNonNull(pStmt, idx, new Uint8Array(value), pos);
    }
    if (t === 'bigint') {
      bindBigInt(pStmt, idx, value as bigint);
      return pos;
    }
    if (t === 'boolean') {
      const rc = bindInt(pStmt, idx, value ? 1 : 0);
      if (rc !== 0) throwRc(rc);
      return pos;
    }
    throw new SqlError(`Tipo de parámetro no admitido: ${t}`);
  }

  /**
   * Enlaza `params` asumiendo que los parámetros de `stmt` parten en NULL (recién preparada o tras clear_bindings).
   * Así los NULL no hacen ninguna llamada WASM (en transaction_field_values 4 de cada 7 columnas son NULL).
   */
  function bindParams(stmt: PreparedStatement, params: SqlParams | undefined): void {
    if (params === undefined) return;
    const pStmt = stmt.pointer! as number;
    if (Array.isArray(params)) {
      const len = params.length;
      if (len === 0) return;
      // Los parámetros de más fallan aunque sean NULL (que aquí no llaman a SQLite).
      if (stmt.parameterCount === 0) throw new SqlError('This statement has no bindable parameters.', SQLITE_ERROR);
      if (len > stmt.parameterCount) throw new SqlError(`Bind index ${stmt.parameterCount + 1} is out of range.`, SQLITE_ERROR);
      let maxBytes = 0;
      for (let i = 0; i < len; i++) {
        const v = params[i];
        if (v === null || v === undefined || typeof v === 'number') continue;
        if (typeof v === 'string') maxBytes += v.length * 3;
        else if (v instanceof Uint8Array || v instanceof ArrayBuffer) maxBytes += v.byteLength;
      }
      if (maxBytes > scratchCap) ensureScratch(maxBytes);
      let pos = scratchPtr;
      for (let i = 0; i < len; i++) {
        const v = params[i];
        if (v === null || v === undefined) continue;
        const t = typeof v;
        if (t === 'string') {
          const s = v as string;
          const slen = s.length;
          if (slen === 0) {
            const rc = bindText(pStmt, i + 1, scratchPtr, 0, SQLITE_STATIC);
            if (rc !== 0) throwRc(rc);
            continue;
          }
          const heap = wasm.heap8u();
          let out = pos;
          let surrogate = false;
          for (let j = 0; j < slen; j++) {
            const c = s.charCodeAt(j);
            if (c < 0x80) {
              heap[out++] = c;
            } else if (c < 0x800) {
              heap[out++] = 0xc0 | (c >> 6);
              heap[out++] = 0x80 | (c & 0x3f);
            } else if (c < 0xd800 || c > 0xdfff) {
              heap[out++] = 0xe0 | (c >> 12);
              heap[out++] = 0x80 | ((c >> 6) & 0x3f);
              heap[out++] = 0x80 | (c & 0x3f);
            } else {
              surrogate = true;
              break;
            }
          }
          const written = surrogate ? encoder.encodeInto(s, heap.subarray(pos)).written : out - pos;
          const rc = bindText(pStmt, i + 1, pos, written, SQLITE_STATIC);
          if (rc !== 0) throwRc(rc);
          pos += written;
          continue;
        }
        if (t === 'number') {
          const n = v as number;
          const rc =
            (n | 0) === n
              ? bindInt(pStmt, i + 1, n)
              : Number.isInteger(n)
                ? bindInt64(pStmt, i + 1, BigInt(n))
                : bindDouble(pStmt, i + 1, n);
          if (rc !== 0) throwRc(rc);
          continue;
        }
        pos = bindNonNull(pStmt, i + 1, v, pos);
      }
      return;
    }
    const record = params as Readonly<Record<string, SqlValue>>;
    const named = getNamedParams(stmt);
    const n = named.length;
    let maxBytes = 0;
    for (let i = 0; i < n; i++) {
      const p = named[i]!;
      const value = Object.hasOwn(record, p.bare) ? record[p.bare] : record[p.raw];
      if (value === undefined) throw new SqlError(`Falta el parámetro ${p.raw}`);
      const v: unknown = value;
      if (typeof v === 'string') maxBytes += v.length * 3;
      else if (v instanceof Uint8Array || v instanceof ArrayBuffer) maxBytes += v.byteLength;
    }
    if (maxBytes > scratchCap) ensureScratch(maxBytes);
    let pos = scratchPtr;
    for (let i = 0; i < n; i++) {
      const p = named[i]!;
      const value = Object.hasOwn(record, p.bare) ? record[p.bare] : record[p.raw];
      if (value === null || value === undefined) continue;
      pos = bindNonNull(pStmt, p.index, value, pos);
    }
  }

  function readColumn(pStmt: number, col: number): SqlValue {
    switch (colTypeFn(pStmt, col)) {
      case SQLITE_NULL:
        return null;
      case SQLITE_INTEGER: {
        const v = colInt64Fn(pStmt, col);
        if (v > MAX_SAFE_BIGINT || v < MIN_SAFE_BIGINT) {
          throw new SqlError(`integer_out_of_range: ${v.toString()}`);
        }
        return Number(v);
      }
      case SQLITE_FLOAT:
        return colDoubleFn(pStmt, col);
      case SQLITE_TEXT: {
        // Puntero, luego largo (el orden que pide SQLite) y solo entonces la vista: cualquiera de las dos llamadas
        // puede haber agrandado la memoria.
        const ptr = colTextFn(pStmt, col);
        const len = colBytesFn(pStmt, col);
        return len === 0 ? '' : readUtf8(wasm.heap8u(), ptr, len);
      }
      case SQLITE_BLOB: {
        const ptr = colBlobFn(pStmt, col);
        const len = colBytesFn(pStmt, col);
        return len === 0 ? new Uint8Array(0) : wasm.heap8u().slice(ptr, ptr + len);
      }
      default:
        return null;
    }
  }

  function stepRow(pStmt: number): boolean {
    const rc = stepFn(pStmt);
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
        const row: Row = {};
        for (let i = 0; i < n; i++) row[names[i]!] = readColumn(pStmt, i);
        rows.push(row);
      }
      return rows;
    },

    allArrays(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      const n = colCountFn(pStmt);
      const rows: SqlValue[][] = [];
      while (stepRow(pStmt)) {
        const row = new Array<SqlValue>(n);
        for (let i = 0; i < n; i++) row[i] = readColumn(pStmt, i);
        rows.push(row);
      }
      return rows;
    },

    get(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      if (!stepRow(pStmt)) return undefined;
      const names = getColumnNames(stmt);
      const n = names.length;
      const row: Row = {};
      for (let i = 0; i < n; i++) row[names[i]!] = readColumn(pStmt, i);
      return row;
    },

    run(stmt, params) {
      bindParams(stmt, params);
      const pStmt = stmt.pointer! as number;
      while (stepRow(pStmt)) {
        // consume RETURNING si lo hay
      }
      return changesFn(getDb().pointer! as number);
    },

    runManyRows(stmt, rows) {
      const pStmt = stmt.pointer! as number;
      const pDb = getDb().pointer! as number;
      let total = 0;
      for (let r = 0; r < rows.length; r++) {
        if (r > 0) {
          resetFn(pStmt);
          clearBindingsFn(pStmt);
        }
        bindParams(stmt, rows[r]);
        while (stepRow(pStmt)) {
          // consume RETURNING si lo hay
        }
        total += changesFn(pDb);
      }
      return total;
    },

    mayWrite(stmt) {
      return readonlyFn(stmt.pointer! as number) === 0;
    },

    reset(stmt) {
      const pStmt = stmt.pointer! as number;
      resetFn(pStmt);
      clearBindingsFn(pStmt);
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
