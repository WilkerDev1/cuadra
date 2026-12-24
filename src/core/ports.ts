// Puerto de datos del núcleo (ARCHITECTURE.md 3.1). Vive aquí por inversión de dependencias:
// los servicios dependen del puerto y los adaptadores de src/data lo implementan.
import type { PeriodRules } from './dates';
import type { Id, IsoDate, Timestamp } from './types';

export type SqlValue = string | number | null | Uint8Array;
export type SqlParams = readonly SqlValue[] | Readonly<Record<string, SqlValue>>;
export type Row = Record<string, SqlValue>;

/** Lo mínimo para ejecutar SQL. Dentro de una transacción se recibe uno de estos. */
export interface SqlExecutor {
  all<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T[]>;
  /** Opcional: devuelve las filas como arrays posicionales sin construir objetos por fila (para readTables). */
  allArrays?(sql: string, params?: SqlParams): Promise<SqlValue[][]>;
  get<T extends Row = Row>(sql: string, params?: SqlParams): Promise<T | undefined>;
  run(sql: string, params?: SqlParams): Promise<{ changes: number }>;
  /** Mismo SQL con muchas filas de parámetros, en una sola ida al worker. */
  runMany(sql: string, rows: readonly SqlParams[]): Promise<{ changes: number }>;
  /**
   * Sentencias DISTINTAS en orden, en una sola ida al worker, atómicas (o todas o ninguna). Devuelve las filas
   * cambiadas por cada una. Opcional: los adaptadores que no lo tienen se sustituyen con `runSeries()` de abajo.
   */
  runSeries?(steps: readonly SqlStep[]): Promise<{ changes: number[] }>;
}

export interface SqlStep {
  sql: string;
  params?: SqlParams;
}

/**
 * Filas por ida al restaurar. Cada ida es un SAVEPOINT y dentro de él el tiempo crece con el cuadrado de las
 * filas: reinsertar 8 600 movimientos con sus 30 000 valores tardaba 84 s de una vez y 2,6 s en tandas.
 */
export const ROWS_PER_TRIP = 1_000;

/**
 * `runMany` en tandas. SOLO dentro de una transacción que se deshace entera si algo falla: la atomicidad la da
 * ella, no cada tanda.
 */
export async function runManyInTrips(
  tx: SqlExecutor,
  sql: string,
  rows: readonly SqlParams[],
  perTrip = ROWS_PER_TRIP,
): Promise<{ changes: number }> {
  let changes = 0;
  for (let i = 0; i < rows.length; i += perTrip) {
    changes += (await tx.runMany(sql, rows.slice(i, i + perTrip))).changes;
  }
  return { changes };
}

/**
 * Ejecuta `steps` con `exec.runSeries` si el adaptador lo tiene (una ida) o, si no, una a una. Dentro de una
 * transacción el resultado es el mismo: si una falla, la transacción entera se deshace.
 */
export async function runSeries(exec: SqlExecutor, steps: readonly SqlStep[]): Promise<{ changes: number[] }> {
  if (steps.length === 0) return { changes: [] };
  if (exec.runSeries) return exec.runSeries(steps);
  const changes: number[] = [];
  for (const s of steps) changes.push((await exec.run(s.sql, s.params)).changes);
  return { changes };
}

export interface SqlDriverInfo {
  kind: 'wasm-opfs' | 'wasm-memory-idb' | 'node' | 'tauri';
  persistent: boolean; // OPFS/archivo nativo: true; :memory:+IDB: true con riesgo; :memory: puro: false
  sqliteVersion: string;
}

export interface SqlDriver extends SqlExecutor {
  readonly info: SqlDriverInfo;
  /** Varias sentencias sin parámetros (migraciones). */
  exec(sql: string): Promise<void>;
  /**
   * BEGIN IMMEDIATE … COMMIT, o ROLLBACK si fn lanza. Todas las llamadas de fn van por `tx`.
   * Las llamadas al driver desde fuera esperan (mutex). Anidar: `tx` no tiene transaction();
   * los servicios componen pasando `tx` (ver uow.ts).
   */
  transaction<T>(fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  /** Archivo SQLite completo (copias automáticas antes de migrar/restaurar). */
  exportBytes(): Promise<Uint8Array>;
  /**
   * Opcional (WASM): adjunta una imagen SQLite en memoria bajo `alias`, ejecuta `fn` en una transacción atómica
   * sobre la base principal y desadjunta al terminar. Permite copiar tablas enteras dentro de SQLite sin pasar filas por JS.
   */
  withAttachedImage?<T>(alias: string, image: Uint8Array, fn: (tx: SqlExecutor) => Promise<T>): Promise<T>;
  close(): Promise<void>;
}

export interface Clock {
  now(): Date; // marcas del sistema
  today(): IsoDate; // fecha local del usuario (no UTC)
  /** Cómo cuenta los meses y las semanas el espacio para el que se pregunta (`spaceClock`). Sin decirlo, el calendario. */
  readonly rules?: PeriodRules;
}

export interface IdGen {
  next(): string; // uuidv7
}

// ── Copias automáticas ───────────────────────────────────────────────────────────────

export type CopyReason =
  /** Antes de restaurar un respaldo o de volver a una copia. */
  | 'restore'
  /** Antes de abrir encima el libro nuevo de un cliente. */
  | 'review'
  /** El archivo tal como estaba antes de actualizar su esquema. */
  | 'migration'
  /** Un libro que apareció en otro sitio del navegador y no es el que está abierto. */
  | 'other_book';

export interface SafetyCopy {
  id: Id;
  createdAt: Timestamp;
  reason: CopyReason;
  bytes: number;
  /** null: no se contó al guardarla. */
  workspaces: number | null;
  transactions: number | null;
}

/** Dónde guarda la cáscara las copias. Fuera de la base: una copia dentro del libro se pierde con él. */
export interface CopyStore {
  save(copy: SafetyCopy, file: Blob): Promise<void>;
  /** De la más reciente a la más antigua. */
  list(): Promise<SafetyCopy[]>;
  /** El respaldo guardado. `not_found` si ya no está. */
  open(id: Id): Promise<Blob>;
  remove(id: Id): Promise<void>;
}

// ── El puente con otras IA (solo escritorio) ─────────────────────────────────────────

/** Un programa en el que se puede poner Cuadra. */
export interface AgentProgram {
  /** `claude`, `chatgpt`, `antigravity`, `claude_code`, `t3code`. */
  id: string;
  installed: boolean;
  /** Dónde se escribe. null: no tiene un archivo que se pueda tocar, y las líneas se copian. */
  file: string | null;
  /** Qué hay ahí: nada, la entrada que puso Cuadra, otra con el mismo nombre, o un archivo que no se entiende. */
  state: 'free' | 'ours' | 'taken' | 'unreadable';
  /** Las líneas exactas, con la clave tal como se dio. */
  lines: string;
}
export interface AgentTerminal {
  /** `taken`: ya hay otro comando con ese nombre. */
  state: 'ready' | 'missing' | 'taken';
  /** Con qué se llama. */
  command: string;
  /** Lo que se escribe al conectarla. */
  files: readonly string[];
  /** Notas «cuadra» de la persona que ya están en su sitio: no se tocan. */
  kept: readonly string[];
}
/** Por qué no se escribió; el archivo quedó como estaba. */
export type AgentRefusal = 'unreadable' | 'taken' | 'read_only' | 'changed' | 'by_hand';
/** `backup`: el archivo de antes. null si no había. */
export type AgentWritten = { file: string; backup: string | null } | { refused: AgentRefusal };

/** Lo que pone la cáscara: el enlace por el que preguntan y los archivos de los programas. */
export interface AgentLink {
  /** Atiende desde ahora. `answer` recibe la línea tal cual y devuelve la de vuelta. */
  listen(answer: (line: string) => Promise<string>): Promise<void>;
  look(key: string): Promise<{ programs: AgentProgram[]; terminal: AgentTerminal }>;
  connect(program: string, key: string): Promise<AgentWritten>;
  /** Quita la entrada que puso Cuadra; si no hay ninguna suya, no toca nada. */
  disconnect(program: string): Promise<AgentWritten>;
  connectTerminal(key: string): Promise<AgentTerminal>;
  disconnectTerminal(): Promise<void>;
}
