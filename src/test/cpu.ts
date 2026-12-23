/**
 * Milisegundos de procesador que lleva gastados este proceso. Es lo que miden las pruebas de rendimiento: el reloj de
 * pared cuenta también lo que esperan por las demás tareas de la máquina, y un tope medido así falla en un equipo
 * ocupado sin que el código sea más lento.
 */
export function cpuNow(): number {
  const { user, system } = process.cpuUsage();
  return (user + system) / 1000;
}
