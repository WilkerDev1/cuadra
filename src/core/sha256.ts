// SHA-256 en JS puro para el checksum de las migraciones y la cadena del historial.
// No usa crypto.subtle porque solo existe en contextos seguros: abrir la app por http://<ip-lan>
// (probar en el teléfono) no debe impedir migrar ni guardar. Además es síncrono: sellar cientos de
// movimientos dentro de una transacción no cuesta una vuelta al bucle de eventos por cada uno.

const K = new Int32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

const encoder = new TextEncoder();
/** Palabras y búfer de trabajo reutilizables. Es seguro compartirlos: la función es síncrona. */
const W = new Int32Array(64);
const SCRATCH_SIZE = 8192;
const SCRATCH = new Uint8Array(SCRATCH_SIZE);
const HEX = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, '0'));

export function sha256Hex(input: string | Uint8Array): string {
  let bytes: Uint8Array;
  let dataLen: number;
  let paddedLength: number;

  if (typeof input === 'string') {
    const strLen = input.length;
    if (strLen * 3 + 9 <= SCRATCH_SIZE) {
      let out = 0;
      let surrogate = false;
      for (let i = 0; i < strLen; i++) {
        const c = input.charCodeAt(i);
        if (c < 0x80) {
          SCRATCH[out++] = c;
        } else if (c < 0x800) {
          SCRATCH[out++] = 0xc0 | (c >> 6);
          SCRATCH[out++] = 0x80 | (c & 0x3f);
        } else if (c < 0xd800 || c > 0xdfff) {
          SCRATCH[out++] = 0xe0 | (c >> 12);
          SCRATCH[out++] = 0x80 | ((c >> 6) & 0x3f);
          SCRATCH[out++] = 0x80 | (c & 0x3f);
        } else {
          surrogate = true;
          break;
        }
      }
      dataLen = surrogate ? encoder.encodeInto(input, SCRATCH).written : out;
      paddedLength = ((dataLen + 9 + 63) >> 6) << 6;
      bytes = SCRATCH;
      bytes.fill(0, dataLen + 1, paddedLength - 8);
    } else {
      const data = encoder.encode(input);
      dataLen = data.length;
      paddedLength = ((dataLen + 9 + 63) >> 6) << 6;
      bytes = new Uint8Array(paddedLength);
      bytes.set(data);
    }
  } else {
    dataLen = input.length;
    paddedLength = ((dataLen + 9 + 63) >> 6) << 6;
    if (paddedLength <= SCRATCH_SIZE) {
      bytes = SCRATCH;
      bytes.set(input);
      bytes.fill(0, dataLen + 1, paddedLength - 8);
    } else {
      bytes = new Uint8Array(paddedLength);
      bytes.set(input);
    }
  }

  const bitLength = dataLen * 8;
  bytes[dataLen] = 0x80;
  // Longitud en bits como entero de 64 bits big-endian.
  const hi = Math.floor(bitLength / 0x100000000);
  const lo = bitLength >>> 0;
  bytes[paddedLength - 8] = (hi >>> 24) & 0xff;
  bytes[paddedLength - 7] = (hi >>> 16) & 0xff;
  bytes[paddedLength - 6] = (hi >>> 8) & 0xff;
  bytes[paddedLength - 5] = hi & 0xff;
  bytes[paddedLength - 4] = (lo >>> 24) & 0xff;
  bytes[paddedLength - 3] = (lo >>> 16) & 0xff;
  bytes[paddedLength - 2] = (lo >>> 8) & 0xff;
  bytes[paddedLength - 1] = lo & 0xff;

  // Enteros de 32 bits con signo y rotaciones en línea: verificar un libro son cientos de miles de resúmenes.
  let h0 = 0x6a09e667 | 0;
  let h1 = 0xbb67ae85 | 0;
  let h2 = 0x3c6ef372 | 0;
  let h3 = 0xa54ff53a | 0;
  let h4 = 0x510e527f | 0;
  let h5 = 0x9b05688c | 0;
  let h6 = 0x1f83d9ab | 0;
  let h7 = 0x5be0cd19 | 0;

  for (let p = 0; p < paddedLength; ) {
    for (let i = 0; i < 16; i++, p += 4) {
      W[i] = (bytes[p]! << 24) | (bytes[p + 1]! << 16) | (bytes[p + 2]! << 8) | bytes[p + 3]!;
    }
    for (let i = 16; i < 64; i++) {
      const x = W[i - 15]!;
      const y = W[i - 2]!;
      const s0 = ((x >>> 7) | (x << 25)) ^ ((x >>> 18) | (x << 14)) ^ (x >>> 3);
      const s1 = ((y >>> 17) | (y << 15)) ^ ((y >>> 19) | (y << 13)) ^ (y >>> 10);
      W[i] = (W[i - 16]! + s0 + W[i - 7]! + s1) | 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;
    for (let i = 0; i < 64; i++) {
      const s1 = ((e >>> 6) | (e << 26)) ^ ((e >>> 11) | (e << 21)) ^ ((e >>> 25) | (e << 7));
      const t1 = (h + s1 + ((e & f) ^ (~e & g)) + K[i]! + W[i]!) | 0;
      const s0 = ((a >>> 2) | (a << 30)) ^ ((a >>> 13) | (a << 19)) ^ ((a >>> 22) | (a << 10));
      const t2 = (s0 + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      h = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    h0 = (h0 + a) | 0;
    h1 = (h1 + b) | 0;
    h2 = (h2 + c) | 0;
    h3 = (h3 + d) | 0;
    h4 = (h4 + e) | 0;
    h5 = (h5 + f) | 0;
    h6 = (h6 + g) | 0;
    h7 = (h7 + h) | 0;
  }

  return (
    HEX[(h0 >>> 24) & 0xff]! + HEX[(h0 >>> 16) & 0xff]! + HEX[(h0 >>> 8) & 0xff]! + HEX[h0 & 0xff]! +
    HEX[(h1 >>> 24) & 0xff]! + HEX[(h1 >>> 16) & 0xff]! + HEX[(h1 >>> 8) & 0xff]! + HEX[h1 & 0xff]! +
    HEX[(h2 >>> 24) & 0xff]! + HEX[(h2 >>> 16) & 0xff]! + HEX[(h2 >>> 8) & 0xff]! + HEX[h2 & 0xff]! +
    HEX[(h3 >>> 24) & 0xff]! + HEX[(h3 >>> 16) & 0xff]! + HEX[(h3 >>> 8) & 0xff]! + HEX[h3 & 0xff]! +
    HEX[(h4 >>> 24) & 0xff]! + HEX[(h4 >>> 16) & 0xff]! + HEX[(h4 >>> 8) & 0xff]! + HEX[h4 & 0xff]! +
    HEX[(h5 >>> 24) & 0xff]! + HEX[(h5 >>> 16) & 0xff]! + HEX[(h5 >>> 8) & 0xff]! + HEX[h5 & 0xff]! +
    HEX[(h6 >>> 24) & 0xff]! + HEX[(h6 >>> 16) & 0xff]! + HEX[(h6 >>> 8) & 0xff]! + HEX[h6 & 0xff]! +
    HEX[(h7 >>> 24) & 0xff]! + HEX[(h7 >>> 16) & 0xff]! + HEX[(h7 >>> 8) & 0xff]! + HEX[h7 & 0xff]!
  );
}
