export interface TabBox {
  start: number;
  end: number;
}

/** Lo que se deja a la derecha para que asome la que sigue. */
const PEEK = 40;

/**
 * Hasta dónde se desplazan las pestañas para que la actual se lea entera y a la izquierda empiece siempre una, nunca media.
 * Manda enseñar la primera: solo se deja atrás lo que haga falta.
 */
export function tabScroll(tabs: readonly TabBox[], at: number, width: number, pad: number): number {
  const now = tabs[at];
  if (now === undefined) return 0;
  const room = width - (at === tabs.length - 1 ? pad : PEEK);
  const first = tabs.findIndex((tab, i) => i === at || now.end - tab.start + pad <= room);
  return first <= 0 ? 0 : tabs[first]!.start - pad;
}
