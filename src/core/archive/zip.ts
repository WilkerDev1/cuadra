// ZIP sin comprimir (APPNOTE 6.3: método 0, Zip64 si hace falta). Es el envase del respaldo: cualquiera puede abrirlo
// con lo que ya tiene en su equipo y sacar sus fotos aunque Cuadra no exista. Se escribe de corrido, sin volver atrás,
// y se lee por el índice del final.
//
// Lo que se lee viene de fuera: solo se admite lo que esta misma versión sabe escribir (sin compresión no hay bombas),
// los nombres los decide quien abre, y nada se reserva por lo que el archivo dice de sí mismo.
import { DomainError } from '../errors';
import type { ByteSink, ByteSource } from './bytes';

const LOCAL = 0x04034b50;
const CENTRAL = 0x02014b50;
const END = 0x06054b50;
const END64 = 0x06064b50;
const LOCATOR64 = 0x07064b50;
const LOCAL_BYTES = 30;
const CENTRAL_BYTES = 46;
const END_BYTES = 22;
const END64_BYTES = 56;
const LOCATOR64_BYTES = 20;
const MAX16 = 0xffff;
const MAX32 = 0xffffffff;
/** El nombre lleva letras de fuera de ASCII. Es la única marca que se admite al leer. */
const UTF8_FLAG = 0x0800;
/** Un nombre más largo que esto no lo escribe nadie: acota el índice por el número de entradas. */
const MAX_NAME = 200;
const MAX_EXTRA = 200;

const invalid = (reason: string, extra: Record<string, unknown> = {}) => new DomainError('backup_invalid', { reason, ...extra });

// ── CRC-32 ───────────────────────────────────────────────────────────────────────────

/** Cuatro tablas: de cuatro en cuatro bytes va unas tres veces más rápido, y un respaldo con fotos son cientos de megas. */
const TABLES = (() => {
  const t = Array.from({ length: 4 }, () => new Uint32Array(256));
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[0]![n] = c;
  }
  for (let n = 0; n < 256; n++) for (let k = 1; k < 4; k++) t[k]![n] = (t[k - 1]![n]! >>> 8) ^ t[0]![t[k - 1]![n]! & 255]!;
  return t as [Uint32Array, Uint32Array, Uint32Array, Uint32Array];
})();

export function crc32(parts: readonly Uint8Array[]): number {
  const [t0, t1, t2, t3] = TABLES;
  let c = -1;
  for (const b of parts) {
    let i = 0;
    for (const end = b.length - 3; i < end; i += 4) {
      c ^= b[i]! | (b[i + 1]! << 8) | (b[i + 2]! << 16) | (b[i + 3]! << 24);
      c = t3[c & 255]! ^ t2[(c >>> 8) & 255]! ^ t1[(c >>> 16) & 255]! ^ t0[c >>> 24]!;
    }
    for (; i < b.length; i++) c = t0[(c ^ b[i]!) & 255]! ^ (c >>> 8);
  }
  return ~c >>> 0;
}

// ── Escritura ────────────────────────────────────────────────────────────────────────

/** Cabecera de tamaño fijo: pares (bytes, valor) en orden, little-endian. */
function header(fields: ReadonlyArray<readonly [2 | 4 | 8, number]>): Uint8Array<ArrayBuffer> {
  const out = new Uint8Array(fields.reduce((n, [size]) => n + size, 0));
  const view = new DataView(out.buffer);
  let at = 0;
  for (const [size, value] of fields) {
    if (size === 2) view.setUint16(at, value, true);
    else if (size === 4) view.setUint32(at, value, true);
    else view.setBigUint64(at, BigInt(value), true);
    at += size;
  }
  return out;
}

export interface ZipWriter {
  /** Añade un archivo. El contenido puede venir en varios trozos, para no juntarlos en memoria. */
  add(name: string, parts: readonly Uint8Array[]): Promise<void>;
  /** Escribe el índice. Sin esto el archivo no se abre. */
  finish(): Promise<void>;
}

export function createZipWriter(sink: ByteSink, at: Date): ZipWriter {
  const encoder = new TextEncoder();
  const time = (at.getUTCHours() << 11) | (at.getUTCMinutes() << 5) | (at.getUTCSeconds() >> 1);
  const date = (Math.max(0, at.getUTCFullYear() - 1980) << 9) | ((at.getUTCMonth() + 1) << 5) | at.getUTCDate();
  const names = new Set<string>();
  const index: Uint8Array[] = [];
  let offset = 0;
  let indexBytes = 0;
  const emit = async (chunk: Uint8Array) => {
    await sink(chunk);
    offset += chunk.length;
  };

  return {
    async add(name, parts) {
      const nameBytes = encoder.encode(name);
      const size = parts.reduce((n, p) => n + p.length, 0);
      if (names.has(name) || nameBytes.length > MAX_NAME || size >= MAX32) throw invalid('zip_write', { name });
      names.add(name);
      const flags = nameBytes.length === name.length ? 0 : UTF8_FLAG;
      const start = offset;
      const far = start >= MAX32;
      // De la versión que hace falta para abrirlo al tamaño del nombre: igual en las dos cabeceras.
      const common = [[2, far ? 45 : 20], [2, flags], [2, 0], [2, time], [2, date], [4, crc32(parts)], [4, size], [4, size], [2, nameBytes.length]] as const;
      await emit(header([[4, LOCAL], ...common, [2, 0]]));
      await emit(nameBytes);
      for (const part of parts) if (part.length > 0) await emit(part);
      const extra = far ? header([[2, 1], [2, 8], [8, start]]) : new Uint8Array(0);
      const entry = header([[4, CENTRAL], [2, 45], ...common, [2, extra.length], [2, 0], [2, 0], [2, 0], [4, 0], [4, far ? MAX32 : start]]);
      index.push(entry, nameBytes, extra);
      indexBytes += entry.length + nameBytes.length + extra.length;
    },

    async finish() {
      const start = offset;
      const count = names.size;
      const all = new Uint8Array(indexBytes);
      let at64 = 0;
      for (const piece of index) {
        all.set(piece, at64);
        at64 += piece.length;
      }
      if (all.length > 0) await emit(all);
      if (count >= MAX16 || indexBytes >= MAX32 || start >= MAX32) {
        const end64 = offset;
        await emit(header([[4, END64], [8, END64_BYTES - 12], [2, 45], [2, 45], [4, 0], [4, 0], [8, count], [8, count], [8, indexBytes], [8, start]]));
        await emit(header([[4, LOCATOR64], [4, 0], [8, end64], [4, 1]]));
      }
      const few = Math.min(count, MAX16);
      await emit(header([[4, END], [2, 0], [2, 0], [2, few], [2, few], [4, Math.min(indexBytes, MAX32)], [4, Math.min(start, MAX32)], [2, 0]]));
    },
  };
}

// ── Lectura ──────────────────────────────────────────────────────────────────────────

export interface ZipEntry {
  name: string;
  size: number;
}

export interface ZipLimits {
  /** Qué nombres se esperan. Cualquier otro (rutas, carpetas, extras) rechaza el archivo entero. */
  accept(name: string): boolean;
  maxEntries: number;
}

export interface ZipReader {
  readonly entries: ReadonlyMap<string, ZipEntry>;
  /** El contenido de una entrada, comprobado con su CRC. */
  read(name: string): Promise<Uint8Array<ArrayBuffer>>;
}

interface Slot extends ZipEntry {
  crc: number;
  offset: number;
  /** Donde empieza lo siguiente: lo de esta entrada no puede pasar de ahí. */
  limit: number;
}

const viewOf = (b: Uint8Array) => new DataView(b.buffer, b.byteOffset, b.byteLength);
const big = (view: DataView, at: number): number => {
  const n = view.getBigUint64(at, true);
  if (n > BigInt(Number.MAX_SAFE_INTEGER)) throw invalid('zip_bounds');
  return Number(n);
};

/** Dónde está el índice. Sin comentario ni nada detrás: así lo escribe Cuadra y así no hay dos finales posibles. */
async function findIndex(source: ByteSource): Promise<{ count: number; start: number; end: number }> {
  if (source.size < END_BYTES) throw invalid('zip_end');
  const endAt = source.size - END_BYTES;
  const end = viewOf(await source.read(endAt, source.size));
  if (end.getUint32(0, true) !== END || end.getUint32(4, true) !== 0 || end.getUint16(20, true) !== 0) throw invalid('zip_end');
  let count = end.getUint16(10, true);
  let bytes = end.getUint32(12, true);
  let start = end.getUint32(16, true);
  let indexEnd = endAt;
  if (end.getUint16(8, true) !== count) throw invalid('zip_end');
  if (count === MAX16 || bytes === MAX32 || start === MAX32) {
    const locatorAt = endAt - LOCATOR64_BYTES;
    indexEnd = locatorAt - END64_BYTES;
    if (indexEnd < 0) throw invalid('zip_end');
    const tail = viewOf(await source.read(indexEnd, endAt));
    if (tail.getUint32(0, true) !== END64 || tail.getUint32(END64_BYTES, true) !== LOCATOR64 || big(tail, END64_BYTES + 8) !== indexEnd) throw invalid('zip_end');
    count = big(tail, 32);
    bytes = big(tail, 40);
    start = big(tail, 48);
    if (big(tail, 24) !== count) throw invalid('zip_end');
  }
  if (start + bytes !== indexEnd) throw invalid('zip_end');
  return { count, start, end: indexEnd };
}

export async function openZip(source: ByteSource, limits: ZipLimits): Promise<ZipReader> {
  const { count, start, end } = await findIndex(source);
  if (count > limits.maxEntries) throw invalid('zip_entries', { count });
  // El índice se lee de una vez: antes, que su tamaño sea creíble para las entradas que dice tener.
  if (end - start > count * (CENTRAL_BYTES + MAX_NAME + MAX_EXTRA)) throw invalid('zip_directory');
  const bytes = await source.read(start, end);
  const view = viewOf(bytes);
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const entries = new Map<string, Slot>();
  let at = 0;
  for (let i = 0; i < count; i++) {
    if (at + CENTRAL_BYTES > bytes.length || view.getUint32(at, true) !== CENTRAL) throw invalid('zip_directory');
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const packed = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameBytes = view.getUint16(at + 28, true);
    const extraBytes = view.getUint16(at + 30, true);
    const commentBytes = view.getUint16(at + 32, true);
    let offset = view.getUint32(at + 42, true);
    const nameAt = at + CENTRAL_BYTES;
    const next = nameAt + nameBytes + extraBytes + commentBytes;
    if (next > bytes.length || nameBytes > MAX_NAME) throw invalid('zip_directory');
    let name: string;
    try {
      name = decoder.decode(bytes.subarray(nameAt, nameAt + nameBytes));
    } catch {
      throw invalid('zip_name');
    }
    if (!limits.accept(name)) throw invalid('zip_name', { name });
    if (entries.has(name)) throw invalid('zip_duplicate', { name });
    if ((flags & ~UTF8_FLAG) !== 0 || method !== 0 || packed !== size || size === MAX32) throw invalid('zip_method', { name });
    if (offset === MAX32) {
      const extra = nameAt + nameBytes;
      if (extraBytes !== 12 || view.getUint16(extra, true) !== 1 || view.getUint16(extra + 2, true) !== 8) throw invalid('zip_directory');
      offset = big(view, extra + 4);
    }
    entries.set(name, { name, size, crc, offset, limit: start });
    at = next;
  }
  if (at !== bytes.length) throw invalid('zip_directory');
  // Cada archivo ocupa su sitio y solo el suyo: dos entradas sobre los mismos bytes hacen crecer lo que sale sin crecer lo que entra.
  const order = [...entries.values()].sort((a, b) => a.offset - b.offset);
  order.forEach((slot, i) => {
    slot.limit = order[i + 1]?.offset ?? start;
    if (slot.offset + LOCAL_BYTES + slot.size > slot.limit) throw invalid('zip_bounds', { name: slot.name });
  });

  return {
    entries,
    async read(name) {
      const slot = entries.get(name);
      if (slot === undefined) throw invalid('zip_missing', { name });
      const wanted = new TextEncoder().encode(name);
      const headBytes = LOCAL_BYTES + wanted.length;
      if (slot.offset + headBytes + slot.size > slot.limit) throw invalid('zip_bounds', { name });
      // Cabecera y contenido en una sola lectura: con los tamaños ya acotados por el índice.
      const all = await source.read(slot.offset, slot.offset + headBytes + slot.size);
      const local = viewOf(all);
      const same =
        local.getUint32(0, true) === LOCAL && (local.getUint16(6, true) & ~UTF8_FLAG) === 0 && local.getUint16(8, true) === 0 &&
        local.getUint32(14, true) === slot.crc && local.getUint32(18, true) === slot.size && local.getUint32(22, true) === slot.size &&
        local.getUint16(26, true) === wanted.length && local.getUint16(28, true) === 0 && wanted.every((b, i) => all[LOCAL_BYTES + i] === b);
      if (!same) throw invalid('zip_local', { name });
      const content = all.subarray(headBytes);
      if (crc32([content]) !== slot.crc) throw new DomainError('backup_checksum', { name });
      return content;
    },
  };
}
