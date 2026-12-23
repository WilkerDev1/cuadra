// Archivos por partes. Un respaldo con fotos puede pesar cientos de megas: se escribe y se lee a trozos, y lo que ya
// está hecho vive en un Blob, que el navegador guarda fuera del montón de JavaScript (y en disco si es grande).

/** Lectura por tramos: `read(from, to)` devuelve justo esos bytes. */
export interface ByteSource {
  readonly size: number;
  read(from: number, to: number): Promise<Uint8Array<ArrayBuffer>>;
}

export type ByteSink = (chunk: Uint8Array) => void | Promise<void>;

export function blobSource(blob: Blob): ByteSource {
  return {
    size: blob.size,
    async read(from, to) {
      if (from < 0 || to < from || to > blob.size) throw new RangeError('lectura fuera del archivo');
      const bytes = new Uint8Array(await blob.slice(from, to).arrayBuffer());
      if (bytes.length !== to - from) throw new RangeError('lectura incompleta');
      return bytes;
    },
  };
}

/** Lo pequeño se junta antes de pasarlo a un Blob: uno por cada cabecera de 30 bytes sería otro desperdicio. */
const PIECE_BYTES = 1024 * 1024;

/** Destino que acaba en un Blob. Cada trozo se copia al llegar: quien escribe puede reutilizar su memoria. */
export function blobSink(): { write(chunk: Uint8Array): void; size(): number; blob(type: string): Blob } {
  const pieces: Blob[] = [];
  const small = new Uint8Array(PIECE_BYTES);
  let filled = 0;
  let total = 0;
  const flush = () => {
    if (filled > 0) pieces.push(new Blob([small.subarray(0, filled)]));
    filled = 0;
  };
  return {
    write(chunk) {
      total += chunk.length;
      if (filled + chunk.length > PIECE_BYTES) flush();
      if (chunk.length > PIECE_BYTES) pieces.push(new Blob([chunk as Uint8Array<ArrayBuffer>]));
      else {
        small.set(chunk, filled);
        filled += chunk.length;
      }
    },
    size: () => total,
    blob(type) {
      flush();
      return new Blob(pieces, { type });
    },
  };
}
