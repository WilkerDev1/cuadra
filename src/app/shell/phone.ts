// El marco del teléfono, sin pintar nada: qué hay en la barra, qué se lee bajo el título y cuándo se recoge. Lo usan igual
// las dos disposiciones («Al centro» y «Pastilla»). Probado en phone.test.ts.
import type { DestinationId } from '../registry/types';

/**
 * Los sitios de la barra. Siempre está el sitio donde se está: si no es de los elegidos, toma prestado el último mientras
 * dure la visita.
 */
export function barPlaces<T extends { id: DestinationId }>(tabs: readonly T[], rest: readonly T[], active: DestinationId | null): T[] {
  const guest = tabs.some((d) => d.id === active) ? undefined : rest.find((d) => d.id === active);
  return guest === undefined ? [...tabs] : [...tabs.slice(0, -1), guest];
}

/** Las pantallas hermanas, dichas: todas si son hasta tres; si no, dos y cuántas quedan. */
export function siblingNames(names: readonly string[], more: (n: number) => string): string {
  return names.length <= 3 ? names.join(' · ') : [...names.slice(0, 2), more(names.length - 2)].join(' · ');
}

const MIN_GAP = 14;
const PEEK_MIN = 14;
const STRETCH = 14;

/**
 * Separación entre pestañas. Si apretándolas un poco caben todas, caben; si no, se aprietan o se separan hasta que la que queda en el borde se corta a
 * media palabra, para que se vea que hay más.
 */
export function tabGap(widths: readonly number[], room: number, gap: number): number {
  const total = widths.reduce((n, w) => n + w, 0);
  const free = widths.length < 2 ? 0 : (room - total) / (widths.length - 1);
  if (free >= MIN_GAP) return Math.min(gap, free);
  const cuts = (g: number): boolean => {
    let start = 0;
    for (const w of widths) {
      const end = start + w;
      if (end > room) return room - start >= PEEK_MIN && end - room >= PEEK_MIN;
      start = end + g;
    }
    return false;
  };
  for (let g = gap; g >= MIN_GAP; g -= 1) if (cuts(g)) return g;
  for (let g = gap + 1; g <= gap + STRETCH; g += 1) if (cuts(g)) return g;
  return gap;
}

/** Lo que se encoge la ventana cuando sale el teclado; menos que eso es la barra del navegador. */
const KEYBOARD_MIN = 140;
/** ¿Está el teclado en pantalla? `tallest`, lo más alta que se ha visto la ventana con este ancho. */
export const keyboardOpen = (height: number, tallest: number, typing: boolean): boolean => typing && tallest - height > KEYBOARD_MIN;
