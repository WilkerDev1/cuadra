/**
 * Milisegundos de procesador que lleva gastados este proceso. Es lo que miden las pruebas de rendimiento: el reloj de
 * pared cuenta también lo que esperan por las demás tareas de la máquina, y un tope medido así falla en un equipo
 * ocupado sin que el código sea más lento.
 */
export function cpuNow(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}

/**
 * El tope que se exige de verdad para uno medido en calma. Con la máquina llena, los núcleos comparten caché y bajan de
 * frecuencia, y el mismo trabajo cuesta hasta la mitad más. Lo que estas pruebas cazan (una consulta que se repite por
 * fila, un índice que se deja de usar) multiplica el tiempo por diez.
 */
export const underLoad = (calmMs: number): number => calmMs * 1.75;
