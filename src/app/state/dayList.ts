// Una lista por días, aplanada para pintar solo lo que se ve: cabeceras `day` y, debajo de cada una, sus filas.

export interface DayListItem {
  /** `day` es la cabecera; lo demás, filas. */
  type: string;
  key: string;
}

/** Qué sitio ocupa una fila en su grupo, para sus esquinas: la lista está virtualizada y el CSS no lo sabe. */
export function placeOf(items: readonly DayListItem[], i: number): 'first' | 'middle' | 'last' | 'only' {
  const first = i === 0 || items[i - 1]?.type === 'day';
  const last = i === items.length - 1 || items[i + 1]?.type === 'day';
  return first ? (last ? 'only' : 'first') : last ? 'last' : 'middle';
}

/** Índice de la cabecera de día que debe quedar pegada arriba cuando el primer elemento visible es `start`. */
export function activeDayIndex(items: readonly DayListItem[], dayIndexes: readonly number[], start: number): number | null {
  let found: number | null = null;
  for (const i of dayIndexes) {
    if (i > start) break;
    found = i;
  }
  return items.length === 0 ? null : found;
}
