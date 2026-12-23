// Un archivo que pasa de una pantalla a otra: el que se compartió con Cuadra, o el que se eligió en Traer y resulta ser un
// respaldo. Solo en memoria, y lo coge una vez quien lo abre.
let waiting: File | null = null;

export function leaveFile(file: File): void {
  waiting = file;
}

export function takeFile(): File | null {
  const file = waiting;
  waiting = null;
  return file;
}
