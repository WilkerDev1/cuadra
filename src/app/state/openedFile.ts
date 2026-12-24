// Un archivo que pasa de una pantalla a otra: el que se compartió con Cuadra, o el que se eligió en Traer y resulta ser un
// respaldo. Solo en memoria, y lo coge una vez quien lo abre.
let waiting: File | null = null;

export function leaveFile(file: File): void {
  waiting = file;
}

/** Mirarlo sin cogerlo, para quien se pinta dos veces antes de quedarse con él. Luego, `forgetFile`. */
export const peekFile = (): File | null => waiting;

export function forgetFile(file: File | null): void {
  if (waiting === file) waiting = null;
}

export function takeFile(): File | null {
  const file = waiting;
  waiting = null;
  return file;
}
