// En el teléfono, Atrás cierra Buscar y deja la página donde estaba. Al abrir se apunta una entrada igual que la que hay
// (misma dirección, mismo estado): para el router, volver de ella es no moverse.

/** Lo que tarda como mucho el navegador en volver una entrada; pasado, se sigue sin esperarlo. */
const PATIENCE_MS = 400;

/** Empieza a escuchar Atrás. Devuelve cómo soltarlo: quita la entrada y avisa cuando ya no está. */
export function backCloses(close: () => void): () => Promise<void> {
  window.history.pushState(window.history.state, '');
  let left: Promise<void> | null = null;
  let gone: () => void = () => {};
  const popped = new Promise<void>((resolve) => {
    gone = resolve;
  });
  const onPop = () => {
    window.removeEventListener('popstate', onPop);
    const byHand = left === null;
    left = popped;
    gone();
    if (byHand) close();
  };
  window.addEventListener('popstate', onPop);
  return () => {
    if (left === null) {
      left = popped;
      window.history.back();
      window.setTimeout(gone, PATIENCE_MS);
    }
    return left;
  };
}
