// Cifrado por bloques de un archivo que no cabe de una vez en memoria. No inventa criptografía: es la construcción
// STREAM (la que usan Tink y age) sobre AES-256-GCM de WebCrypto.
//
//   {"format":"cuadra-encrypted","v":2,"kdf":"PBKDF2-SHA256","iterations":…,"salt":…,"nonce":…,"block":1048576}\n
//   bloque 0 (block bytes + 16 de etiqueta) · bloque 1 · … · último bloque (puede ser más corto)
//
// - La clave sale de la contraseña con una sal nueva por archivo: nunca se repite un par (clave, nonce).
// - Nonce de cada bloque: 7 bytes al azar ‖ número de bloque (4, big-endian) ‖ 1 si es el último, 0 si no. Quitar,
//   repetir, cambiar de orden o cortar bloques hace que uno no descifre.
// - La línea de cabecera, tal cual está escrita, son los datos autenticados de todos los bloques.
import { base64ToBytes, bytesToBase64, DEFAULT_PBKDF2_ITERATIONS, isCryptoAvailable, keyOf, validIterations, type BackupKey } from '../crypto';
import { DomainError } from '../errors';
import type { ByteSink, ByteSource } from './bytes';

export const SEALED_BLOCK_BYTES = 1024 * 1024;
const MIN_BLOCK = 1024;
const MAX_BLOCK = 4 * 1024 * 1024;
const TAG = 16;
const SALT_BYTES = 16;
const PREFIX_BYTES = 7;
/** La cabecera mide unos 170 bytes. */
const MAX_HEADER = 1024;

const damaged = () => new DomainError('backup_checksum', { reason: 'sealed' });
const badHeader = () => new DomainError('backup_invalid', { reason: 'envelope_shape' });

function nonceOf(prefix: Uint8Array, index: number, last: boolean): Uint8Array<ArrayBuffer> {
  const nonce = new Uint8Array(12);
  nonce.set(prefix);
  new DataView(nonce.buffer).setUint32(PREFIX_BYTES, index);
  nonce[11] = last ? 1 : 0;
  return nonce;
}

export interface Sealer {
  write(chunk: Uint8Array): Promise<void>;
  finish(): Promise<void>;
}

export async function createSealer(key: BackupKey, sink: ByteSink, opts: { iterations?: number; block?: number } = {}): Promise<Sealer> {
  if (!isCryptoAvailable()) throw new DomainError('crypto_unavailable');
  const block = opts.block ?? SEALED_BLOCK_BYTES;
  const source = keyOf(key);
  const iterations = opts.iterations ?? source.iterations ?? DEFAULT_PBKDF2_ITERATIONS;
  const salt = crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const prefix = crypto.getRandomValues(new Uint8Array(PREFIX_BYTES));
  const line = new TextEncoder().encode(`${JSON.stringify({ format: 'cuadra-encrypted', v: 2, kdf: 'PBKDF2-SHA256', iterations, salt: bytesToBase64(salt), nonce: bytesToBase64(prefix), block })}\n`);
  const aes = await source.aesKey(salt, iterations);
  await sink(line);
  const pending = new Uint8Array(block);
  let filled = 0;
  let index = 0;
  const flush = async (last: boolean) => {
    if (index > 0xffffffff) throw new DomainError('backup_invalid', { reason: 'too_large' });
    const sealed = await crypto.subtle.encrypt({ name: 'AES-GCM', iv: nonceOf(prefix, index, last), additionalData: line }, aes, pending.subarray(0, filled));
    index += 1;
    filled = 0;
    await sink(new Uint8Array(sealed));
  };
  return {
    async write(chunk) {
      for (let at = 0; at < chunk.length; ) {
        // Un bloque lleno espera: hasta que llega algo más no se sabe si era el último.
        if (filled === block) await flush(false);
        const n = Math.min(block - filled, chunk.length - at);
        pending.set(chunk.subarray(at, at + n), filled);
        filled += n;
        at += n;
      }
    },
    finish: () => flush(true),
  };
}

export interface SealedHeader {
  iterations: number;
  salt: Uint8Array<ArrayBuffer>;
  prefix: Uint8Array<ArrayBuffer>;
  block: number;
  /** La línea entera, con su salto: lo que autentica cada bloque. */
  line: Uint8Array<ArrayBuffer>;
}

/** La cabecera de un archivo cifrado por bloques, o null si no lo es. Lanza si dice serlo y no se puede creer. */
export async function readSealedHeader(source: ByteSource): Promise<SealedHeader | null> {
  const start = await source.read(0, Math.min(source.size, MAX_HEADER));
  const end = start.indexOf(10);
  if (end <= 0 || start[0] !== 0x7b) return null;
  let raw: Record<string, unknown>;
  try {
    raw = JSON.parse(new TextDecoder().decode(start.subarray(0, end))) as Record<string, unknown>;
  } catch {
    return null;
  }
  const v = raw['v'];
  if (raw['format'] !== 'cuadra-encrypted' || typeof v !== 'number' || v < 2) return null;
  if (v > 2) throw new DomainError('backup_from_newer_version', { envelope: v });
  const { kdf, iterations, salt, nonce, block } = raw;
  if (kdf !== 'PBKDF2-SHA256' || !validIterations(iterations) || typeof salt !== 'string' || typeof nonce !== 'string') throw badHeader();
  if (typeof block !== 'number' || !Number.isInteger(block) || block < MIN_BLOCK || block > MAX_BLOCK) throw badHeader();
  try {
    const head = { iterations, salt: base64ToBytes(salt), prefix: base64ToBytes(nonce), block, line: start.slice(0, end + 1) };
    if (head.salt.length !== SALT_BYTES || head.prefix.length !== PREFIX_BYTES) throw badHeader();
    return head;
  } catch {
    throw badHeader();
  }
}

/**
 * El contenido descifrado, por tramos. El primer bloque se abre ya: si no abre, la contraseña no es esa (o tocaron la
 * cabecera, que en AES-GCM no se distingue). Si falla otro, el archivo está dañado o cortado.
 */
export async function openSealed(source: ByteSource, head: SealedHeader, key: BackupKey): Promise<ByteSource> {
  if (!isCryptoAvailable()) throw new DomainError('crypto_unavailable');
  const start = head.line.length;
  const step = head.block + TAG;
  const body = source.size - start;
  const count = Math.ceil(body / step);
  const tail = body - (count - 1) * step;
  if (count < 1 || tail < TAG) throw damaged();
  const size = body - count * TAG;
  const aes = await keyOf(key).aesKey(head.salt, head.iterations);

  const decrypt = async (index: number, last: boolean) => {
    const from = start + index * step;
    const sealed = await source.read(from, Math.min(from + step, source.size));
    try {
      return new Uint8Array(await crypto.subtle.decrypt({ name: 'AES-GCM', iv: nonceOf(head.prefix, index, last), additionalData: head.line }, aes, sealed));
    } catch {
      return null;
    }
  };
  let cached = await decrypt(0, count === 1);
  let cachedIndex = 0;
  if (cached === null) throw count === 1 && (await decrypt(0, false)) !== null ? damaged() : new DomainError('wrong_password');

  const blockAt = async (index: number): Promise<Uint8Array> => {
    if (index === cachedIndex && cached !== null) return cached;
    cached = await decrypt(index, index === count - 1);
    cachedIndex = index;
    if (cached === null) throw damaged();
    return cached;
  };
  return {
    size,
    async read(from, to) {
      if (from < 0 || to < from || to > size) throw new RangeError('lectura fuera del archivo');
      const out = new Uint8Array(to - from);
      for (let at = from; at < to; ) {
        const index = Math.floor(at / head.block);
        const inside = at - index * head.block;
        const piece = (await blockAt(index)).subarray(inside, inside + to - at);
        out.set(piece, at - from);
        at += piece.length;
      }
      return out;
    },
  };
}
