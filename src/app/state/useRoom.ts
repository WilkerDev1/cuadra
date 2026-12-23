// ¿Cabe? Mide el propio sitio y no la ventana: con un panel abierto al lado, la ventana es ancha y la lista no.
import { useCallback, useState, type RefCallback } from 'react';

/** `minRem` en `rem`: con la letra al doble hace falta el doble de sitio. Se mide antes de pintar, sin salto. */
export function useRoom(minRem: number): [ref: RefCallback<HTMLElement>, fits: boolean] {
  const [fits, setFits] = useState(false);
  const ref = useCallback<RefCallback<HTMLElement>>(
    (el) => {
      if (el === null) return;
      const measure = () => setFits(el.clientWidth / Number.parseFloat(getComputedStyle(document.documentElement).fontSize) >= minRem);
      measure();
      const observer = new ResizeObserver(measure);
      observer.observe(el);
      return () => observer.disconnect();
    },
    [minRem],
  );
  return [ref, fits];
}
