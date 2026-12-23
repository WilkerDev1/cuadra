// Ordenar listas con el dedo, el teclado o el menú: la cuenta, sin pantalla.

/** La lista con `id` en el sitio `to`. */
export function moveTo<T>(list: readonly T[], from: number, to: number): T[] {
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item === undefined) return next;
  next.splice(Math.max(0, Math.min(to, next.length)), 0, item);
  return next;
}

/**
 * Dónde cae lo que se arrastra: `middles` son los centros de cada pieza tal como estaban y `at` el centro de la que se
 * mueve. Las `fixed` primeras no se mueven ni dejan pasar.
 */
export function dropIndex(middles: readonly number[], from: number, at: number, fixed = 0): number {
  let to = 0;
  middles.forEach((m, i) => {
    if (i !== from && at > m) to += 1;
  });
  return Math.max(fixed, to);
}

/**
 * Lo guardado con el orden nuevo de lo que se ve. Lo que no se ve (una tarjeta de un módulo apagado, un destino que esta
 * versión no tiene) no se pierde: se queda detrás de su vecino de antes.
 */
export function mergeOrder<T extends string>(stored: readonly T[], visible: readonly T[], next: readonly T[]): T[] {
  const out = [...next];
  let anchor: T | null = null;
  for (const id of stored) {
    if (out.includes(id)) anchor = id;
    if (visible.includes(id) || out.includes(id)) continue;
    const at: number = anchor === null ? 0 : out.indexOf(anchor) + 1;
    out.splice(at, 0, id);
    anchor = id;
  }
  return out;
}
