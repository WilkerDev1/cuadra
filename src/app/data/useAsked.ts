import { useCallback, useRef, useState } from 'react';

/**
 * Casillas e interruptores que guardan al tocarlos: enseñan lo pedido mientras se guarda y se vuelve a leer. Sin esto, un
 * control atado al dato vuelve solo a como estaba y salta otra vez cuando llega el dato nuevo. Si falla, se ve lo guardado
 * (el error ya lo dice el aviso de la mutación).
 */
export function useAsked<K, V>(save: (key: K, value: V) => Promise<unknown>, reread: () => Promise<unknown>) {
  const [asked, setAsked] = useState<ReadonlyMap<K, { value: V }>>(() => new Map());
  const io = useRef({ save, reread });
  io.current = { save, reread };
  const ask = useCallback(async (key: K, value: V) => {
    const mine = { value };
    setAsked((m) => new Map(m).set(key, mine));
    try {
      await io.current.save(key, value);
      await io.current.reread();
    } catch {
      // Ya avisado.
    }
    // Si entretanto se pidió otra cosa, manda la última.
    setAsked((m) => {
      if (m.get(key) !== mine) return m;
      const rest = new Map(m);
      rest.delete(key);
      return rest;
    });
  }, []);
  /** Lo pedido, o lo guardado si no hay nada en camino. */
  const shown = (key: K, saved: V): V => asked.get(key)?.value ?? saved;
  return { shown, ask };
}
