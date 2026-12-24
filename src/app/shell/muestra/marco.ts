// Modo de muestra del marco del teléfono: `/?marco=a#/e/…`. Solo en desarrollo; no llega a la rama final.
// a: pastilla con «Anotar» al lado · b: «Anotar» en el centro de la barra · c: el renglón

export type Marco = 'a' | 'b' | 'c';

function read(): Marco | null {
  if (!import.meta.env.DEV || typeof window === 'undefined') return null;
  const asked = new URLSearchParams(window.location.search).get('marco');
  return asked === 'a' || asked === 'b' || asked === 'c' ? asked : null;
}

/** El marco que se está probando; `null` es el de siempre. No cambia mientras la página está abierta. */
export const marco: Marco | null = read();
