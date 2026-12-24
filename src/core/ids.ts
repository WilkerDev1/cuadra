// Ids UUIDv7 (RFC 9562): 48 bits de milisegundos + versión + 74 bits que, dentro del mismo milisegundo,
// se incrementan para que los ids salgan estrictamente ordenados (el historial ordena por id).
import type { Clock, IdGen } from './ports';

const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));
const TWO_POW_30 = 0x40000000;
const TWO_POW_32 = 0x100000000;

export interface UuidV7GenOptions {
  /** Milisegundos Unix (por defecto Date.now). */
  now?: () => number;
  /** Rellena el buffer con bytes aleatorios (por defecto crypto.getRandomValues). */
  random?: (bytes: Uint8Array<ArrayBuffer>) => void;
}

const RAND_POOL_SIZE = 4096;
const randPool = new Uint8Array(RAND_POOL_SIZE);
let randPoolPos = RAND_POOL_SIZE;

function cryptoRandom(bytes: Uint8Array<ArrayBuffer>): void {
  const n = bytes.length;
  if (n > RAND_POOL_SIZE) {
    globalThis.crypto.getRandomValues(bytes);
    return;
  }
  if (randPoolPos + n > RAND_POOL_SIZE) {
    globalThis.crypto.getRandomValues(randPool);
    randPoolPos = 0;
  }
  bytes.set(randPool.subarray(randPoolPos, randPoolPos + n));
  randPoolPos += n;
}

function formatParts(ms: number, randA: number, randBHi: number, randBLo: number): string {
  const msHi = Math.floor(ms / TWO_POW_32);
  const msLo = ms >>> 0;
  return (
    HEX[(msHi >>> 8) & 0xff]! +
    HEX[msHi & 0xff]! +
    HEX[(msLo >>> 24) & 0xff]! +
    HEX[(msLo >>> 16) & 0xff]! +
    '-' +
    HEX[(msLo >>> 8) & 0xff]! +
    HEX[msLo & 0xff]! +
    '-' +
    HEX[0x70 | ((randA >>> 8) & 0x0f)]! +
    HEX[randA & 0xff]! +
    '-' +
    HEX[0x80 | ((randBHi >>> 24) & 0x3f)]! +
    HEX[(randBHi >>> 16) & 0xff]! +
    '-' +
    HEX[(randBHi >>> 8) & 0xff]! +
    HEX[randBHi & 0xff]! +
    HEX[(randBLo >>> 24) & 0xff]! +
    HEX[(randBLo >>> 16) & 0xff]! +
    HEX[(randBLo >>> 8) & 0xff]! +
    HEX[randBLo & 0xff]!
  );
}

/** Generador UUIDv7 monótono (también si el reloj retrocede: reutiliza el último milisegundo). */
export function createUuidV7Gen(opts: UuidV7GenOptions = {}): IdGen {
  const now = opts.now ?? Date.now;
  const random = opts.random ?? cryptoRandom;
  const buffer = new Uint8Array(10); // 80 bits ≥ 74
  let lastMs = -1;
  // 74 bits divididos en 12 (randA) + 30 (randBHi) + 32 (randBLo), sin BigInt.
  let randA = 0;
  let randBHi = 0;
  let randBLo = 0;

  const sampleFresh = (): void => {
    random(buffer);
    // Bit alto de los 74 (bit 11 de randA) queda a 0 para dejar margen de incremento dentro del mismo ms.
    randA = ((buffer[0]! & 1) << 10) | (buffer[1]! << 2) | (buffer[2]! >>> 6);
    randBHi = (((buffer[2]! & 0x3f) << 24) | (buffer[3]! << 16) | (buffer[4]! << 8) | buffer[5]!) >>> 0;
    randBLo = ((buffer[6]! << 24) | (buffer[7]! << 16) | (buffer[8]! << 8) | buffer[9]!) >>> 0;
  };

  return {
    next(): string {
      let ms = Math.max(0, Math.floor(now()));
      if (ms > lastMs) {
        sampleFresh();
        lastMs = ms;
      } else {
        ms = lastMs;
        random(buffer);
        // Incremento aleatorio pequeño (1..2^16) para no revelar el orden exacto de generación.
        const inc = 1 + ((buffer[0]! << 8) | buffer[1]!);
        const lo = randBLo + inc;
        if (lo >= TWO_POW_32) {
          randBLo = lo - TWO_POW_32;
          randBHi += 1;
          if (randBHi >= TWO_POW_30) {
            randBHi = 0;
            randA += 1;
            if (randA > 0xfff) {
              lastMs += 1;
              ms = lastMs;
              sampleFresh();
            }
          }
        } else {
          randBLo = lo;
        }
      }
      return formatParts(ms, randA, randBHi, randBLo);
    },
  };
}

/** IdGen por defecto de la app: uuidv7 con crypto.getRandomValues. */
export const defaultIdGen: IdGen = createUuidV7Gen();

export function uuidv7(): string {
  return defaultIdGen.next();
}

const V7_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-7[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/;

export function isUuidV7(value: unknown): value is string {
  return typeof value === 'string' && V7_RE.test(value);
}

/** Milisegundos Unix codificados en un uuidv7. */
export function uuidV7Time(id: string): number {
  return Number.parseInt(id.replace(/-/g, '').slice(0, 12), 16);
}

/** PRNG pequeño y determinista (mulberry32) para SeqIdGen. */
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (t ^ (t >>> 14)) >>> 0;
  };
}

/**
 * Ids deterministas para pruebas y datos de ejemplo: uuidv7 válidos y ordenados, con el tiempo del reloj
 * dado (o uno fijo) y los bits aleatorios de una semilla. Misma semilla + mismo reloj → mismos ids.
 */
export class SeqIdGen implements IdGen {
  private readonly gen: IdGen;
  private generated = 0;

  constructor(opts: { seed?: number; clock?: Pick<Clock, 'now'>; startMs?: number } = {}) {
    const rng = mulberry32(opts.seed ?? 1);
    const fixed = opts.startMs ?? Date.UTC(2026, 5, 15, 12, 0, 0);
    const clock = opts.clock;
    this.gen = createUuidV7Gen({
      now: clock ? () => clock.now().getTime() : () => fixed,
      random: (bytes) => {
        for (let i = 0; i < bytes.length; i++) bytes[i] = rng() & 0xff;
      },
    });
  }

  /** Cuántos ids ha entregado. */
  get count(): number {
    return this.generated;
  }

  next(): string {
    this.generated += 1;
    return this.gen.next();
  }
}
