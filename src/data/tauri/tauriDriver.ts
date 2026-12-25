// Adaptador nativo (escritorio y Android): SqlBackend sobre los comandos db_* de src-tauri (ARCHITECTURE.md 7.3).
// El mutex y las transacciones BEGIN IMMEDIATE/COMMIT/ROLLBACK son los de createSerialDriver, igual
// que en el worker WASM: Rust solo ejecuta SQL sobre su única conexión. Sin lógica de negocio aquí.
import type { Row, SqlDriver, SqlParams, SqlValue } from '../../core/ports';
import { SqlError } from '../errors';
import { createSerialDriver, type SqlBackend } from '../serialDriver';

/** Forma de `invoke` de @tauri-apps/api/core que usamos (inyectable en pruebas). */
export type TauriInvoke = <T>(
  cmd: string,
  args?: Record<string, unknown> | Uint8Array,
  options?: { headers: Record<string, string> },
) => Promise<T>;

export interface TauriDriverDeps {
  invoke?: TauriInvoke;
}

interface DbInfoPayload {
  sqlite_version: string;
  path: string;
  /** false donde el puente no lleva cuerpos binarios (Android). */
  binary_ipc?: boolean;
}

/** Tamaño de cada trozo de imagen cuando tiene que ir en base64: ninguno ata la pantalla mientras se manda. */
const IMAGE_CHUNK = 512 * 1024;

/** Error de Rust: { message, code }. Cualquier otra cosa (string, Error) se conserva como mensaje. */
function toSqlError(err: unknown): Error {
  if (err instanceof Error) return err;
  if (typeof err === 'object' && err !== null) {
    const { message, code } = err as { message?: unknown; code?: unknown };
    return new SqlError(typeof message === 'string' ? message : JSON.stringify(err), typeof code === 'number' ? code : null);
  }
  return new SqlError(String(err));
}

/**
 * Un BLOB cruza el puente JSON como `{ $blob: base64 }`, en los dos sentidos. Como lista de números, una foto de 8 MB
 * ocupaba cientos de MB en Rust mientras se leía. Ningún otro valor de SQLite es un objeto: no hay confusión posible.
 */
const BLOB_KEY = '$blob';

/** En pedazos cortos: expandir de golpe argumentos por decenas de miles es unas seis veces más lento en el WebView de Android. */
function toBase64(bytes: Uint8Array): string {
  let binary = '';
  for (let i = 0; i < bytes.length; i += 512) binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 512) as unknown as number[]);
  return btoa(binary);
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}

function encodeValue(value: SqlValue): unknown {
  return value instanceof Uint8Array ? { [BLOB_KEY]: toBase64(value) } : value;
}

function encodeParams(params: SqlParams | undefined): unknown {
  if (params === undefined) return null;
  if (Array.isArray(params)) return (params as readonly SqlValue[]).map(encodeValue);
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(params as Record<string, SqlValue>)) out[key] = encodeValue(value);
  return out;
}

function decodeRow(raw: Record<string, unknown>): Row {
  const row: Row = {};
  for (const key of Object.keys(raw)) {
    const value = raw[key];
    row[key] = typeof value === 'object' && value !== null ? fromBase64((value as { [BLOB_KEY]: string })[BLOB_KEY]) : (value as SqlValue);
  }
  return row;
}

async function defaultInvoke(): Promise<TauriInvoke> {
  const mod = await import('@tauri-apps/api/core');
  return mod.invoke as TauriInvoke;
}

export async function openTauriDriver(deps: TauriDriverDeps = {}): Promise<SqlDriver> {
  const rawInvoke = deps.invoke ?? (await defaultInvoke());
  const invoke: TauriInvoke = async <T>(cmd: string, args?: Record<string, unknown> | Uint8Array) => {
    try {
      return await rawInvoke<T>(cmd, args);
    } catch (err) {
      throw toSqlError(err);
    }
  };

  const info = await invoke<DbInfoPayload>('db_open');

  const backend: SqlBackend = {
    info: { kind: 'tauri', persistent: true, sqliteVersion: info.sqlite_version },
    all: async (sql, params) => (await invoke<Record<string, unknown>[]>('db_all', { sql, params: encodeParams(params) })).map(decodeRow),
    get: async (sql, params) => {
      const rows = await invoke<Record<string, unknown>[]>('db_all', { sql, params: encodeParams(params) });
      return rows[0] === undefined ? undefined : decodeRow(rows[0]);
    },
    run: (sql, params) => invoke<{ changes: number }>('db_run', { sql, params: encodeParams(params) }),
    runMany: (sql, rows) => invoke<{ changes: number }>('db_run_many', { sql, rows: rows.map(encodeParams) }),
    runSeries: (steps) =>
      invoke<{ changes: number[] }>('db_run_series', { steps: steps.map((s) => ({ sql: s.sql, params: encodeParams(s.params) })) }),
    exec: (sql) => invoke<void>('db_exec', { sql }),
    exportBytes: async () => {
      const data = await invoke<ArrayBuffer | number[]>('db_export');
      return data instanceof ArrayBuffer ? new Uint8Array(data) : Uint8Array.from(data);
    },
    // La imagen de un libro armado aparte. Rust la deja en un temporal y la adjunta: copiarla no cruza el puente fila
    // a fila. Sus bytes van crudos; en Android, donde Tauri los convertiría en una lista JSON de casi cuatro letras
    // por byte, en base64 y a trozos.
    attachImage: async (alias, image) => {
      try {
        await invoke<void>('db_image_begin');
        if (info.binary_ipc === false) {
          for (let at = 0; at < image.length; at += IMAGE_CHUNK) {
            await invoke<void>('db_image_chunk', { data: toBase64(image.subarray(at, at + IMAGE_CHUNK)) });
          }
        } else {
          await invoke<void>('db_image_chunk', image);
        }
        await invoke<void>('db_image_attach', { alias, len: image.length });
      } catch (err) {
        await invoke<void>('db_image_detach').catch(() => undefined);
        throw err;
      }
    },
    detachImage: () => invoke<void>('db_image_detach'),
    close: () => invoke<void>('db_close'),
  };
  return createSerialDriver(backend);
}

/** Lo que va en cada mensaje al guardar. En Android llega a Rust como lista JSON y pesa unas cuatro veces más. */
const SAVE_CHUNK = 1024 * 1024;

/**
 * «Guardar como» nativo. Devuelve lo elegido o null si se canceló. El archivo va por partes, leyendo cada una del Blob
 * cuando le toca: un respaldo con fotos no pasa entero por memoria. Si algo falla no queda un archivo a medias.
 */
export async function saveFileDialog(suggestedName: string, data: Blob, deps: TauriDriverDeps = {}): Promise<string | null> {
  const invoke = deps.invoke ?? (await defaultInvoke());
  try {
    const picked = await invoke<string | null>('save_begin', { name: suggestedName });
    if (picked === null) return null;
    try {
      for (let at = 0; at < data.size; at += SAVE_CHUNK) {
        await invoke<void>('save_chunk', new Uint8Array(await data.slice(at, at + SAVE_CHUNK).arrayBuffer()));
      }
      await invoke<void>('save_end');
    } catch (err) {
      await invoke<void>('save_cancel').catch(() => undefined);
      throw err;
    }
    return picked;
  } catch (err) {
    throw toSqlError(err);
  }
}
